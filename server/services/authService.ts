import crypto from 'node:crypto';
import type { Organization, UserRecord } from '../../src/types';
import { withDbTransaction } from '../config/database';
import { env } from '../config/env';
import {
  DEFAULT_HOLD_MINUTES,
  LAUNCH_CITY,
  STORE_LICENSE_DEFAULT_INR,
} from '../constants/domain';
import { validateAndScanPrivateDocument } from '../integrations/storage';
import {
  AlertNotificationModel,
  MfaChallengeModel,
  OrganizationModel,
  ResetTokenModel,
  SessionModel,
  UserModel,
} from '../models';
import { appendAuditEvent, enqueueOutboxJob, toSafeUser, type SafeUser } from '../repositories/base';
import { AppError, badRequest, conflict, unauthorized } from '../utils/AppError';
import { generateId, hashPassword, sha256, signSessionToken, verifyPassword } from '../utils/crypto';
import { sanitizeString } from '../utils/inventory';
import { expireStaleHolds } from './outboxService';

const MAX_MFA_ATTEMPTS = 5;

async function createSessionForUser(user: UserRecord, mfaVerified: boolean): Promise<string> {
  const token = signSessionToken(user.id);
  const tokenHash = sha256(token);
  const expiresAt = new Date(Date.now() + env.sessionTtlHours * 3_600_000);
  await SessionModel.create({
    tokenHash,
    userId: user.id,
    role: user.role,
    tenantId: user.tenantId,
    mfaVerified,
    expiresAt,
  });
  return token;
}

export async function login(
  input: { identifier: string; password: string },
  correlationId?: string
): Promise<
  | { mfaRequired: true; challengeId: string; deliveryHint: string; previewOtp: string }
  | { mfaRequired: false; token: string; user: SafeUser; organization: Organization | null }
> {
  const identifier = sanitizeString(input.identifier, 120).toLowerCase();
  const normalizedPhone = identifier.replace(/\s+/g, '');

  const candidates = await UserModel.find({
    $or: [{ email: identifier }, { phone: { $exists: true } }],
  }).lean<UserRecord[]>();

  const user = candidates.find(
    (u) =>
      u.email.toLowerCase() === identifier ||
      u.phone.replace(/\s+/g, '').toLowerCase() === normalizedPhone
  );

  if (!user || !user.isActive || !verifyPassword(input.password, user.passwordHash, user.passwordSalt)) {
    await appendAuditEvent({
      actorId: user?.id || 'UNKNOWN',
      actorName: identifier,
      actorRole: user?.role || 'patient',
      tenantId: user?.tenantId || null,
      family: 'identity_access',
      action: 'login_failed',
      entityType: 'user',
      entityId: user?.id || 'unknown',
      summary: `Failed sign-in attempt for ${identifier}`,
      outcome: 'failed',
      correlationId,
    });
    throw unauthorized('Invalid credentials. Please check your details and try again.');
  }

  if (user.role === 'admin') {
    const challengeId = `mfa_${crypto.randomBytes(6).toString('hex')}`;
    const code = String(crypto.randomInt(100000, 999999));
    await MfaChallengeModel.create({
      challengeId,
      userId: user.id,
      codeHash: sha256(code),
      attempts: 0,
      expiresAt: new Date(Date.now() + 5 * 60_000),
    });
    return {
      mfaRequired: true,
      challengeId,
      deliveryHint: 'Second-factor verification required for Platform Admin.',
      previewOtp: env.nodeEnv === 'production' ? '' : code,
    };
  }

  const token = await createSessionForUser(user, false);
  await appendAuditEvent({
    actorId: user.id,
    actorName: user.name,
    actorRole: user.role,
    tenantId: user.tenantId,
    family: 'identity_access',
    action: 'login_success',
    entityType: 'user',
    entityId: user.id,
    summary: `${user.name} signed in (${user.role})`,
    outcome: 'success',
    correlationId,
  });

  const organization = user.tenantId
    ? await OrganizationModel.findOne({ id: user.tenantId }).lean<Organization>()
    : null;

  return {
    mfaRequired: false,
    token,
    user: toSafeUser(user),
    organization,
  };
}

export async function verifyMfa(
  input: { challengeId: string; code: string },
  correlationId?: string
): Promise<{ token: string; user: SafeUser; organization: null }> {
  const challenge = await MfaChallengeModel.findOne({ challengeId: input.challengeId });
  if (!challenge || challenge.expiresAt.getTime() <= Date.now()) {
    if (challenge) await MfaChallengeModel.deleteOne({ challengeId: input.challengeId });
    throw unauthorized('Invalid or expired MFA code.');
  }

  if (challenge.attempts >= MAX_MFA_ATTEMPTS) {
    await MfaChallengeModel.deleteOne({ challengeId: input.challengeId });
    throw unauthorized('Maximum MFA attempts exceeded. Please sign in again.');
  }

  if (challenge.codeHash !== sha256(input.code.trim())) {
    challenge.attempts += 1;
    await challenge.save();
    throw unauthorized('Invalid or expired MFA code.');
  }

  await MfaChallengeModel.deleteOne({ challengeId: input.challengeId });
  const user = await UserModel.findOne({ id: challenge.userId, isActive: true }).lean<UserRecord>();
  if (!user) {
    throw unauthorized('Account unavailable.');
  }

  const token = await createSessionForUser(user, true);
  await appendAuditEvent({
    actorId: user.id,
    actorName: user.name,
    actorRole: user.role,
    tenantId: null,
    family: 'identity_access',
    action: 'admin_mfa_verified',
    entityType: 'user',
    entityId: user.id,
    summary: `Admin MFA verified for ${user.name}`,
    outcome: 'success',
    correlationId,
  });

  return { token, user: toSafeUser(user), organization: null };
}

export async function registerUser(
  input: {
    name: string;
    email: string;
    phone: string;
    password: string;
    accountType: 'patient' | 'store_owner' | 'wholesaler';
    orgName?: string;
    area?: string;
    address?: string;
    drugLicenseNumber?: string;
    documentName?: string;
  },
  correlationId?: string
): Promise<{ token: string; user: SafeUser; organization: Organization | null }> {
  const email = input.email.trim().toLowerCase();
  const phone = input.phone.trim();
  const normalizedPhone = phone.replace(/\s+/g, '');

  const { user, org } = await withDbTransaction(async (session) => {
    const existingUsers = await UserModel.find({
      $or: [{ email }, { phone }],
    })
      .session(session)
      .lean<UserRecord[]>();

    if (
      existingUsers.some(
        (u) => u.email.toLowerCase() === email || u.phone.replace(/\s+/g, '') === normalizedPhone
      )
    ) {
      throw conflict('An account with this email or phone already exists.');
    }

    let tenantId: string | null = null;
    let createdOrg: Organization | null = null;

    if (input.accountType === 'store_owner' || input.accountType === 'wholesaler') {
      const orgName = sanitizeString(input.orgName, 100);
      const drugLicenseNumber = sanitizeString(input.drugLicenseNumber, 40);
      if (!orgName || !drugLicenseNumber) {
        throw badRequest('Organization name and drug license number are required.');
      }
      const area = sanitizeString(input.area, 60) || 'Pune · Kothrud';
      const address = sanitizeString(input.address, 180) || `${area}, ${LAUNCH_CITY}`;
      tenantId = generateId(input.accountType === 'store_owner' ? 'TN' : 'WH');
      const nowIso = new Date().toISOString();

      createdOrg = {
        id: tenantId,
        type: input.accountType === 'store_owner' ? 'store' : 'wholesaler',
        name: orgName,
        city: LAUNCH_CITY,
        area,
        address,
        drugLicenseNumber,
        status: 'pending',
        documentName: sanitizeString(input.documentName, 120) || 'Pending_Upload.pdf',
        documentVerified: false,
        licenseStatus: input.accountType === 'store_owner' ? 'unpaid' : 'waived',
        licenseAmountInr: input.accountType === 'store_owner' ? STORE_LICENSE_DEFAULT_INR : 0,
        lowStockThresholdDefault: 25,
        nearExpiryDaysDefault: 30,
        reservationHoldMinutes: DEFAULT_HOLD_MINUTES,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await OrganizationModel.create([{ _id: tenantId, ...createdOrg }], { session });
    }

    const { hash, salt } = hashPassword(input.password);
    const userId = generateId('USR');
    const createdUser: UserRecord = {
      id: userId,
      name: sanitizeString(input.name, 80),
      email,
      phone,
      role: input.accountType,
      tenantId,
      passwordHash: hash,
      passwordSalt: salt,
      isActive: true,
      rxAuthorized: false,
      notificationPrefs: { lowStock: true, nearExpiry: true, reservations: true, procurement: true },
      createdAt: new Date().toISOString(),
    };
    await UserModel.create([{ _id: userId, ...createdUser }], { session });

    await appendAuditEvent(
      {
        actorId: createdUser.id,
        actorName: createdUser.name,
        actorRole: createdUser.role,
        tenantId,
        family: 'identity_access',
        action: 'user_registered',
        entityType: 'user',
        entityId: createdUser.id,
        summary: `Registered ${input.accountType}: ${createdUser.name}`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    return { user: createdUser, org: createdOrg };
  });

  const token = await createSessionForUser(user, false);
  return { token, user: toSafeUser(user), organization: org };
}

export async function logout(tokenHash: string): Promise<void> {
  await SessionModel.deleteOne({ tokenHash });
}

export async function recoverCredentials(
  identifierInput: string,
  correlationId?: string
): Promise<{ message: string }> {
  const identifier = sanitizeString(identifierInput, 120).toLowerCase();
  const normalizedPhone = identifier.replace(/\s+/g, '');

  const candidates = await UserModel.find({
    $or: [{ email: identifier }, { phone: { $exists: true } }],
    isActive: true,
  }).lean<UserRecord[]>();

  const user = candidates.find(
    (u) =>
      u.email.toLowerCase() === identifier ||
      u.phone.replace(/\s+/g, '').toLowerCase() === normalizedPhone
  );

  if (user) {
    const rawToken = `rst_${crypto.randomBytes(16).toString('hex')}`;
    await ResetTokenModel.create({
      tokenHash: sha256(rawToken),
      userId: user.id,
      used: false,
      expiresAt: new Date(Date.now() + 15 * 60_000),
    });

    await enqueueOutboxJob({
      eventType: 'auth.password_reset_requested',
      tenantId: user.tenantId,
      payload: { userId: user.id, correlationId },
    });
  }

  // Never reveal whether an identifier exists (FR-AUTH-02 acceptance boundary)
  return {
    message:
      'If a matching verified account exists, single-use credential reset instructions have been issued.',
  };
}

export async function resetPassword(
  input: { token: string; newPassword: string },
  correlationId?: string
): Promise<{ ok: true; message: string }> {
  const tokenHash = sha256(input.token.trim());
  const now = new Date();

  await withDbTransaction(async (session) => {
    const rec = await ResetTokenModel.findOneAndUpdate(
      { tokenHash, used: false, expiresAt: { $gt: now } },
      { $set: { used: true } },
      { returnDocument: 'after', session }
    );
    if (!rec) {
      throw badRequest('Reset token is invalid or expired.');
    }

    const user = await UserModel.findOne({ id: rec.userId, isActive: true }).session(session);
    if (!user) {
      throw badRequest('Reset token is invalid or expired.');
    }

    const { hash, salt } = hashPassword(input.newPassword);
    user.passwordHash = hash;
    user.passwordSalt = salt;
    await user.save({ session });

    await SessionModel.deleteMany({ userId: user.id }, { session });

    await appendAuditEvent(
      {
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        tenantId: user.tenantId,
        family: 'identity_access',
        action: 'password_reset',
        entityType: 'user',
        entityId: user.id,
        summary: `Credential reset completed for ${user.name}`,
        outcome: 'success',
        correlationId,
      },
      session
    );
  });

  return { ok: true, message: 'Password updated. Please sign in.' };
}

export async function getCurrentSessionInfo(user: UserRecord): Promise<{
  user: SafeUser;
  organization: Organization | null;
  unreadAlerts: number;
}> {
  await expireStaleHolds();
  const [organization, unreadAlerts] = await Promise.all([
    user.tenantId
      ? OrganizationModel.findOne({ id: user.tenantId }).lean<Organization>()
      : Promise.resolve(null),
    AlertNotificationModel.countDocuments({
      read: false,
      $or: [{ tenantId: user.tenantId }, { userId: user.id }],
    }),
  ]);

  return {
    user: toSafeUser(user),
    organization,
    unreadAlerts,
  };
}

export async function updateProfile(
  userId: string,
  patch: {
    name?: string;
    phone?: string;
    notificationPrefs?: {
      lowStock?: boolean;
      nearExpiry?: boolean;
      reservations?: boolean;
      procurement?: boolean;
    };
  },
  correlationId?: string
): Promise<{ user: SafeUser }> {
  const updated = await withDbTransaction(async (session) => {
    const target = await UserModel.findOne({ id: userId, isActive: true }).session(session);
    if (!target) throw new AppError(404, 'User not found.', 'NOT_FOUND');

    if (patch.name) target.name = patch.name;
    if (patch.phone) target.phone = patch.phone;
    if (patch.notificationPrefs) {
      target.notificationPrefs = {
        lowStock: Boolean(patch.notificationPrefs.lowStock ?? target.notificationPrefs.lowStock),
        nearExpiry: Boolean(
          patch.notificationPrefs.nearExpiry ?? target.notificationPrefs.nearExpiry
        ),
        reservations: Boolean(
          patch.notificationPrefs.reservations ?? target.notificationPrefs.reservations
        ),
        procurement: Boolean(
          patch.notificationPrefs.procurement ?? target.notificationPrefs.procurement
        ),
      };
    }
    await target.save({ session });

    await appendAuditEvent(
      {
        actorId: target.id,
        actorName: target.name,
        actorRole: target.role,
        tenantId: target.tenantId,
        family: 'identity_access',
        action: 'profile_updated',
        entityType: 'user',
        entityId: target.id,
        summary: 'Profile & notification preferences updated',
        outcome: 'success',
        correlationId,
      },
      session
    );
    return target.toObject() as UserRecord;
  });

  return { user: toSafeUser(updated) };
}

export async function submitPartnerOnboarding(
  user: UserRecord,
  input: {
    name: string;
    area: string;
    address?: string;
    drugLicenseNumber: string;
    documentName: string;
    fileSizeBytes?: number;
  },
  correlationId?: string
): Promise<{ organization: Organization }> {
  const docMeta = validateAndScanPrivateDocument({
    fileName: input.documentName,
    fileSizeBytes: input.fileSizeBytes,
  });

  const org = await withDbTransaction(async (session) => {
    const nowIso = new Date().toISOString();
    let existing = user.tenantId
      ? await OrganizationModel.findOne({ id: user.tenantId }).session(session)
      : null;

    if (!existing) {
      const newId = generateId(user.role === 'store_owner' ? 'TN' : 'WH');
      const created: Organization = {
        id: newId,
        type: user.role === 'store_owner' ? 'store' : 'wholesaler',
        name: input.name,
        city: LAUNCH_CITY,
        area: input.area,
        address: input.address || `${input.area}, ${LAUNCH_CITY}`,
        drugLicenseNumber: input.drugLicenseNumber,
        status: 'pending',
        documentName: docMeta.fileName,
        documentVerified: false,
        licenseStatus: user.role === 'store_owner' ? 'unpaid' : 'waived',
        licenseAmountInr: user.role === 'store_owner' ? STORE_LICENSE_DEFAULT_INR : 0,
        lowStockThresholdDefault: 25,
        nearExpiryDaysDefault: 30,
        reservationHoldMinutes: DEFAULT_HOLD_MINUTES,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await OrganizationModel.create([{ _id: newId, ...created }], { session });
      await UserModel.updateOne({ id: user.id }, { $set: { tenantId: newId } }, { session });
      existing = await OrganizationModel.findOne({ id: newId }).session(session);
    } else {
      existing.name = input.name;
      existing.area = input.area;
      if (input.address) existing.address = input.address;
      existing.drugLicenseNumber = input.drugLicenseNumber;
      existing.documentName = docMeta.fileName;
      existing.documentVerified = false;
      existing.status = 'pending';
      existing.rejectionReason = undefined;
      existing.updatedAt = nowIso;
      await existing.save({ session });
    }

    const orgObj = existing!.toObject() as Organization;
    await appendAuditEvent(
      {
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        tenantId: orgObj.id,
        family: 'partner_eligibility',
        action: 'eligibility_submitted',
        entityType: 'organization',
        entityId: orgObj.id,
        summary: `Partner eligibility submitted (${orgObj.name} · DL ${orgObj.drugLicenseNumber})`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    return orgObj;
  });

  return { organization: org };
}
