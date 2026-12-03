import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  computeBatchStatus,
  generateCorrelationId,
  generateId,
  getAvailableQty,
  hashPassword,
  store,
  verifyPassword,
  type SessionRecord,
} from './db';
import type {
  BatchStock,
  MedicineMaster,
  PoLine,
  PublicAvailabilityResult,
  PurchaseOrder,
  RestrictionPolicy,
  SaleLine,
  UserRecord,
  UserRole,
} from '../src/types';

interface AuthenticatedRequest extends Request {
  auth?: SessionRecord & { user: UserRecord };
}

// Simple sliding-window rate limiter for auth and upload endpoints (NFR-08)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'local'}:${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > maxRequests) {
      return res.status(429).json({
        error: 'Too many attempts. Please wait a moment and try again.',
        correlationId: generateCorrelationId(),
      });
    }
    return next();
  };
}

function sanitizeString(val: unknown, maxLen = 200): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function toSafeUser(u: UserRecord) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    role: u.role,
    tenantId: u.tenantId,
    isActive: u.isActive,
    rxAuthorized: u.rxAuthorized,
    registrationNumber: u.registrationNumber,
    notificationPrefs: u.notificationPrefs,
  };
}

function requireAuth(allowedRoles?: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const session = store.getSession(token);
    if (!session) {
      return res.status(401).json({ error: 'Session expired or revoked. Please sign in again.' });
    }
    const db = store.getSnapshot();
    const user = db.users.find((u) => u.id === session.userId && u.isActive);
    if (!user) {
      return res.status(401).json({ error: 'Account unavailable.' });
    }
    if (user.role === 'admin' && !session.mfaVerified) {
      return res.status(403).json({ error: 'Administrator MFA verification required.' });
    }
    if (allowedRoles && !allowedRoles.includes(user.role)) {
      return res.status(403).json({ error: 'Access denied for your role.' });
    }
    req.auth = { ...session, user };
    return next();
  };
}

function requireVerifiedOrg(req: AuthenticatedRequest, res: Response) {
  const tenantId = req.auth?.tenantId;
  if (!tenantId) {
    res.status(403).json({ error: 'No organization scope associated with this account.' });
    return null;
  }
  const org = store.getSnapshot().organizations.find((o) => o.id === tenantId);
  if (!org) {
    res.status(404).json({ error: 'Organization not found.' });
    return null;
  }
  if (org.status !== 'verified') {
    res.status(403).json({
      error: `Organization status is "${org.status}". Verified eligibility is required before transacting.`,
    });
    return null;
  }
  return org;
}

export function createApiRouter() {
  const router = express.Router();

  // Health endpoint
  router.get('/health', (_req, res) => {
    res.json({ ok: true, serverTime: new Date().toISOString() });
  });

  // =========================================================================
  // 1. PUBLIC DISCOVERY PROJECTION (FR-PAT-01, FR-PAT-02)
  // =========================================================================
  router.get('/public/availability', async (req, res) => {
    await store.expireStaleHolds();
    const q = sanitizeString(req.query.q, 100).toLowerCase();
    const area = sanitizeString(req.query.area, 100);
    const db = store.getSnapshot();

    const verifiedStores = db.organizations.filter(
      (o) => o.type === 'store' && o.status === 'verified' && (!area || area === 'All Pune' || o.area === area)
    );
    const storeMap = new Map(verifiedStores.map((s) => [s.id, s]));

    const results: PublicAvailabilityResult[] = [];
    const nowMs = Date.now();

    for (const med of db.medicines) {
      if (!med.isActive) continue;
      const org = storeMap.get(med.tenantId);
      if (!org) continue;

      if (q) {
        const hay = `${med.name} ${med.genericName} ${med.strength} ${med.form}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      const medBatches = db.batches.filter((b) => b.tenantId === org.id && b.medicineId === med.id);
      const totalAvailable = medBatches.reduce((sum, b) => sum + getAvailableQty(b), 0);

      let availabilityBand: PublicAvailabilityResult['availabilityBand'] = 'Unavailable';
      if (totalAvailable >= 15) availabilityBand = 'Available';
      else if (totalAvailable > 0) availabilityBand = 'Limited';

      const lastUpdatedMs = Math.max(
        new Date(org.updatedAt).getTime(),
        ...medBatches.map((b) => new Date(b.updatedAt).getTime()),
        0
      );
      const stale = nowMs - lastUpdatedMs > 60 * 60 * 1000;

      // Allowlisted public projection: NO unit cost, NO exact batch qty, NO patient identity
      results.push({
        storeId: org.id,
        storeName: org.name,
        area: org.area,
        address: org.address,
        medicineId: med.id,
        medicineName: med.name,
        genericName: med.genericName,
        strength: med.strength,
        form: med.form,
        packSize: med.packSize,
        mrpInr: med.mrpInr,
        rxRequired: med.restriction !== 'OTC',
        availabilityBand,
        updatedAt: new Date(lastUpdatedMs || Date.now()).toISOString(),
        stale,
      });
    }

    // Sort Available -> Limited -> Unavailable
    const rank = { Available: 0, Limited: 1, Unavailable: 2 };
    results.sort((a, b) => rank[a.availabilityBand] - rank[b.availabilityBand]);

    res.json({
      city: 'Pune',
      areas: ['All Pune', 'Pune · Kothrud', 'Pune · Shivajinagar', 'Pune · Baner'],
      verifiedStoreCount: verifiedStores.length,
      verifiedWholesalerCount: db.organizations.filter((o) => o.type === 'wholesaler' && o.status === 'verified').length,
      results,
    });
  });

  // =========================================================================
  // 2. AUTHENTICATION, REGISTRATION, MFA & ONBOARDING (FR-AUTH-01..07)
  // =========================================================================
  router.post('/auth/login', rateLimit(30, 60_000), async (req, res) => {
    const identifier = sanitizeString(req.body?.identifier, 120).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Email/phone and password are required.' });
    }

    const db = store.getSnapshot();
    const user = db.users.find(
      (u) => u.email.toLowerCase() === identifier || u.phone.replace(/\s+/g, '').toLowerCase() === identifier.replace(/\s+/g, '')
    );

    if (!user || !user.isActive || !verifyPassword(password, user.passwordHash, user.passwordSalt)) {
      await store.withTransaction((tx) => {
        store.appendAudit(tx, {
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
        });
      });
      return res.status(401).json({ error: 'Invalid credentials. Please check your details and try again.' });
    }

    // Admin requires second factor (FR-AUTH-06)
    if (user.role === 'admin') {
      const challenge = store.createMfaChallenge(user.id);
      return res.json({
        mfaRequired: true,
        challengeId: challenge.challengeId,
        deliveryHint: 'Second-factor verification required for Platform Admin.',
        previewOtp: challenge.code, // Provided for pilot demonstration UI verification
      });
    }

    const session = store.createSession(user, false);
    await store.withTransaction((tx) => {
      store.appendAudit(tx, {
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
      });
    });

    const org = user.tenantId ? db.organizations.find((o) => o.id === user.tenantId) || null : null;
    res.json({
      mfaRequired: false,
      token: session.token,
      user: toSafeUser(user),
      organization: org,
    });
  });

  router.post('/auth/mfa', rateLimit(20, 60_000), async (req, res) => {
    const challengeId = sanitizeString(req.body?.challengeId, 80);
    const code = sanitizeString(req.body?.code, 12);
    if (!challengeId || !code) {
      return res.status(400).json({ error: 'Verification challenge and 6-digit code are required.' });
    }
    const user = store.verifyMfaChallenge(challengeId, code);
    if (!user) {
      return res.status(401).json({ error: 'Invalid or expired MFA code.' });
    }
    const session = store.createSession(user, true);
    await store.withTransaction((tx) => {
      store.appendAudit(tx, {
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
      });
    });
    res.json({
      token: session.token,
      user: toSafeUser(user),
      organization: null,
    });
  });

  router.post('/auth/register', rateLimit(15, 60_000), async (req, res) => {
    const name = sanitizeString(req.body?.name, 80);
    const email = sanitizeString(req.body?.email, 120).toLowerCase();
    const phone = sanitizeString(req.body?.phone, 24);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const accountType = sanitizeString(req.body?.accountType, 20) as 'patient' | 'store_owner' | 'wholesaler';

    if (!name || !email || !phone || password.length < 6) {
      return res.status(400).json({ error: 'Name, valid email, phone, and password (6+ chars) are required.' });
    }
    if (!['patient', 'store_owner', 'wholesaler'].includes(accountType)) {
      return res.status(400).json({ error: 'Invalid registration role.' });
    }

    try {
      const result = await store.withTransaction((db) => {
        const dup = db.users.find((u) => u.email.toLowerCase() === email || u.phone === phone);
        if (dup) {
          throw new Error('DUPLICATE_IDENTIFIER');
        }

        let tenantId: string | null = null;
        let org = null;

        if (accountType === 'store_owner' || accountType === 'wholesaler') {
          const orgName = sanitizeString(req.body?.orgName, 100);
          const area = sanitizeString(req.body?.area, 60) || 'Pune · Kothrud';
          const address = sanitizeString(req.body?.address, 180) || `${area}, Pune`;
          const drugLicenseNumber = sanitizeString(req.body?.drugLicenseNumber, 40);
          if (!orgName || !drugLicenseNumber) {
            throw new Error('MISSING_ORG_FIELDS');
          }
          tenantId = generateId(accountType === 'store_owner' ? 'TN' : 'WH');
          org = {
            id: tenantId,
            type: accountType === 'store_owner' ? ('store' as const) : ('wholesaler' as const),
            name: orgName,
            city: 'Pune',
            area,
            address,
            drugLicenseNumber,
            status: 'pending' as const,
            documentName: sanitizeString(req.body?.documentName, 120) || 'Pending_Upload.pdf',
            documentVerified: false,
            licenseStatus: accountType === 'store_owner' ? ('unpaid' as const) : ('waived' as const),
            licenseAmountInr: accountType === 'store_owner' ? 4500 : 0,
            lowStockThresholdDefault: 25,
            nearExpiryDaysDefault: 30,
            reservationHoldMinutes: 120,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          db.organizations.push(org);
        }

        const { hash, salt } = hashPassword(password);
        const user: UserRecord = {
          id: generateId('USR'),
          name,
          email,
          phone,
          role: accountType,
          tenantId,
          passwordHash: hash,
          passwordSalt: salt,
          isActive: true,
          rxAuthorized: false,
          notificationPrefs: { lowStock: true, nearExpiry: true, reservations: true, procurement: true },
          createdAt: new Date().toISOString(),
        };
        db.users.push(user);

        store.appendAudit(db, {
          actorId: user.id,
          actorName: user.name,
          actorRole: user.role,
          tenantId,
          family: 'identity_access',
          action: 'user_registered',
          entityType: 'user',
          entityId: user.id,
          summary: `Registered ${accountType}: ${user.name}`,
          outcome: 'success',
        });

        return { user, org };
      });

      const session = store.createSession(result.user, false);
      return res.status(201).json({
        token: session.token,
        user: toSafeUser(result.user),
        organization: result.org,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'DUPLICATE_IDENTIFIER') {
        return res.status(409).json({ error: 'An account with this email or phone already exists.' });
      }
      if (err instanceof Error && err.message === 'MISSING_ORG_FIELDS') {
        return res.status(400).json({ error: 'Organization name and drug license number are required.' });
      }
      return res.status(500).json({ error: 'Registration failed.' });
    }
  });

  router.post('/auth/logout', requireAuth(), async (req: AuthenticatedRequest, res) => {
    if (req.auth) {
      store.revokeSession(req.auth.token);
    }
    res.json({ ok: true });
  });

  router.post('/auth/recover', rateLimit(10, 60_000), (req, res) => {
    const identifier = sanitizeString(req.body?.identifier, 120).toLowerCase();
    if (!identifier) {
      return res.status(400).json({ error: 'Please provide your email or phone number.' });
    }
    const db = store.getSnapshot();
    const user = db.users.find((u) => u.email.toLowerCase() === identifier);
    if (user) {
      store.createResetToken(user.id);
    }
    // Acceptance boundary: Account recovery must NEVER reveal whether an identifier exists.
    res.json({
      message: 'If a matching verified account exists, single-use credential reset instructions have been issued.',
    });
  });

  router.post('/auth/reset', rateLimit(10, 60_000), async (req, res) => {
    const token = sanitizeString(req.body?.token, 100);
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (!token || newPassword.length < 6) {
      return res.status(400).json({ error: 'Valid reset token and new password (6+ chars) are required.' });
    }
    const user = store.consumeResetToken(token);
    if (!user) {
      return res.status(400).json({ error: 'Reset token is invalid or expired.' });
    }
    await store.withTransaction((db) => {
      const target = db.users.find((u) => u.id === user.id);
      if (target) {
        const { hash, salt } = hashPassword(newPassword);
        target.passwordHash = hash;
        target.passwordSalt = salt;
        store.revokeUserSessions(target.id);
        store.appendAudit(db, {
          actorId: target.id,
          actorName: target.name,
          actorRole: target.role,
          tenantId: target.tenantId,
          family: 'identity_access',
          action: 'password_reset',
          entityType: 'user',
          entityId: target.id,
          summary: `Credential reset completed for ${target.name}`,
          outcome: 'success',
        });
      }
    });
    res.json({ ok: true, message: 'Password updated. Please sign in.' });
  });

  router.get('/auth/me', requireAuth(), async (req: AuthenticatedRequest, res) => {
    await store.expireStaleHolds();
    const db = store.getSnapshot();
    const user = req.auth!.user;
    const org = user.tenantId ? db.organizations.find((o) => o.id === user.tenantId) || null : null;
    const unreadAlerts = db.alerts.filter((a) => !a.read && (a.tenantId === user.tenantId || a.userId === user.id)).length;
    res.json({ user: toSafeUser(user), organization: org, unreadAlerts });
  });

  router.patch('/auth/profile', requireAuth(), async (req: AuthenticatedRequest, res) => {
    const name = sanitizeString(req.body?.name, 80);
    const phone = sanitizeString(req.body?.phone, 24);
    const prefs = req.body?.notificationPrefs;
    const user = req.auth!.user;

    const updated = await store.withTransaction((db) => {
      const target = db.users.find((u) => u.id === user.id);
      if (!target) throw new Error('NOT_FOUND');
      if (name) target.name = name;
      if (phone) target.phone = phone;
      if (prefs && typeof prefs === 'object') {
        target.notificationPrefs = {
          lowStock: Boolean(prefs.lowStock),
          nearExpiry: Boolean(prefs.nearExpiry),
          reservations: Boolean(prefs.reservations),
          procurement: Boolean(prefs.procurement),
        };
      }
      store.appendAudit(db, {
        actorId: target.id,
        actorName: target.name,
        actorRole: target.role,
        tenantId: target.tenantId,
        family: 'identity_access',
        action: 'profile_updated',
        entityType: 'user',
        entityId: target.id,
        summary: `Profile & notification preferences updated`,
        outcome: 'success',
      });
      return target;
    });
    res.json({ user: toSafeUser(updated) });
  });

  // Partner onboarding submission / resubmission (FR-AUTH-03)
  router.post('/onboarding/submit', requireAuth(['store_owner', 'wholesaler']), async (req: AuthenticatedRequest, res) => {
    const user = req.auth!.user;
    const orgName = sanitizeString(req.body?.name, 100);
    const area = sanitizeString(req.body?.area, 60);
    const address = sanitizeString(req.body?.address, 180);
    const drugLicenseNumber = sanitizeString(req.body?.drugLicenseNumber, 40);
    const documentName = sanitizeString(req.body?.documentName, 120);
    const fileSizeBytes = Number(req.body?.fileSizeBytes || 0);

    if (!orgName || !area || !drugLicenseNumber || !documentName) {
      return res.status(400).json({ error: 'All organization and license fields are required.' });
    }
    if (!/\.(pdf|png|jpg|jpeg)$/i.test(documentName)) {
      return res.status(400).json({ error: 'Only PDF, PNG, or JPG license documents are allowed.' });
    }
    if (fileSizeBytes > 10 * 1024 * 1024) {
      return res.status(400).json({ error: 'File exceeds 10 MB maximum limit.' });
    }

    const updatedOrg = await store.withTransaction((db) => {
      let org = user.tenantId ? db.organizations.find((o) => o.id === user.tenantId) : undefined;
      if (!org) {
        const newId = generateId(user.role === 'store_owner' ? 'TN' : 'WH');
        org = {
          id: newId,
          type: user.role === 'store_owner' ? 'store' : 'wholesaler',
          name: orgName,
          city: 'Pune',
          area,
          address: address || `${area}, Pune`,
          drugLicenseNumber,
          status: 'pending',
          documentName,
          documentVerified: false,
          licenseStatus: user.role === 'store_owner' ? 'unpaid' : 'waived',
          licenseAmountInr: user.role === 'store_owner' ? 4500 : 0,
          lowStockThresholdDefault: 25,
          nearExpiryDaysDefault: 30,
          reservationHoldMinutes: 120,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        db.organizations.push(org);
        const u = db.users.find((x) => x.id === user.id);
        if (u) u.tenantId = newId;
      } else {
        org.name = orgName;
        org.area = area;
        if (address) org.address = address;
        org.drugLicenseNumber = drugLicenseNumber;
        org.documentName = documentName;
        org.status = 'pending';
        org.rejectionReason = undefined;
        org.updatedAt = new Date().toISOString();
      }

      store.appendAudit(db, {
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        tenantId: org.id,
        family: 'partner_eligibility',
        action: 'eligibility_submitted',
        entityType: 'organization',
        entityId: org.id,
        summary: `Partner eligibility submitted (${org.name} · DL ${org.drugLicenseNumber})`,
        outcome: 'success',
      });
      return org;
    });

    res.json({ organization: updatedOrg });
  });

  // =========================================================================
  // 3. STORE PORTAL (Owner, Pharmacist, Counter Staff)
  // =========================================================================
  router.get('/store/dashboard', requireAuth(['store_owner', 'pharmacist', 'counter_staff']), async (req: AuthenticatedRequest, res) => {
    await store.expireStaleHolds();
    const tenantId = req.auth!.tenantId;
    if (!tenantId) return res.status(403).json({ error: 'No store scope.' });

    const db = store.getSnapshot();
    const org = db.organizations.find((o) => o.id === tenantId);
    const storeBatches = db.batches.filter((b) => b.tenantId === tenantId);
    const storeMeds = db.medicines.filter((m) => m.tenantId === tenantId);
    const storeInvoices = db.invoices.filter((i) => i.tenantId === tenantId);
    const storeReservations = db.reservations.filter((r) => r.tenantId === tenantId);
    const storePOs = db.purchaseOrders.filter((p) => p.buyerTenantId === tenantId);
    const storeAlerts = db.alerts.filter((a) => a.tenantId === tenantId);

    const committedToday = storeInvoices.filter((i) => i.status === 'committed');
    const dailySalesInr = committedToday.reduce((s, i) => s + i.totalInr, 0);
    const nearExpiryBatches = storeBatches.filter((b) => computeBatchStatus(b) === 'near_expiry');
    const activeHolds = storeReservations.filter((r) => r.status === 'confirmed' || r.status === 'awaiting_rx');
    const awaitingRxCount = storeReservations.filter((r) => r.status === 'awaiting_rx').length;
    const pendingPOs = storePOs.filter((p) => !['received', 'rejected', 'cancelled'].includes(p.status));
    const dispatchedPOs = storePOs.filter((p) => p.status === 'dispatched' || p.status === 'partially_received');

    // Reorder suggestions (FR-REC-01)
    const reorderSuggestions = storeMeds
      .map((med) => {
        const available = storeBatches
          .filter((b) => b.medicineId === med.id)
          .reduce((sum, b) => sum + getAvailableQty(b), 0);
        const pendingPoQty = pendingPOs.reduce(
          (sum, po) =>
            sum +
            po.lines
              .filter((l) => l.medicineId === med.id || l.medicineName === med.name)
              .reduce((ls, l) => ls + Math.max(0, l.orderedQty - l.receivedQty), 0),
          0
        );
        const effectiveStock = available + pendingPoQty;
        if (effectiveStock >= med.minStockThreshold) return null;
        const suggestedQty = Math.max(20, med.minStockThreshold * 2 - effectiveStock);
        const bestOffer = db.offers
          .filter((o) => o.status === 'active' && o.medicineName === med.name)
          .sort((a, b) => a.unitPriceInr - b.unitPriceInr)[0];
        return {
          medicineId: med.id,
          medicineName: med.name,
          packSize: med.packSize,
          availableStock: available,
          minThreshold: med.minStockThreshold,
          pendingPoQty,
          suggestedQty,
          bestOffer: bestOffer || null,
        };
      })
      .filter(Boolean);

    res.json({
      organization: org,
      kpis: {
        dailySalesInr,
        invoiceCount: committedToday.length,
        nearExpiryCount: nearExpiryBatches.length,
        activeHoldsCount: activeHolds.length,
        awaitingRxCount,
        pendingPoCount: pendingPOs.length,
        dispatchedPoCount: dispatchedPOs.length,
      },
      alerts: storeAlerts,
      reservations: storeReservations.slice(0, 12),
      reorderSuggestions,
      dispatchedPOs,
    });
  });

  // Medicine Master (FR-INV-01)
  router.get('/store/medicines', requireAuth(['store_owner', 'pharmacist', 'counter_staff']), (req: AuthenticatedRequest, res) => {
    const tenantId = req.auth!.tenantId!;
    const meds = store.getSnapshot().medicines.filter((m) => m.tenantId === tenantId);
    res.json({ medicines: meds });
  });

  router.post('/store/medicines', requireAuth(['store_owner']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;

    const name = sanitizeString(req.body?.name, 120);
    const genericName = sanitizeString(req.body?.genericName, 120) || name;
    const strength = sanitizeString(req.body?.strength, 40);
    const form = sanitizeString(req.body?.form, 30) as MedicineMaster['form'];
    const packSize = sanitizeString(req.body?.packSize, 50);
    const sku = sanitizeString(req.body?.sku, 40).toUpperCase();
    const barcode = sanitizeString(req.body?.barcode, 40);
    const mrpInr = Number(req.body?.mrpInr);
    const minStockThreshold = Number(req.body?.minStockThreshold ?? 25);
    const restriction = sanitizeString(req.body?.restriction, 20) as RestrictionPolicy;

    if (!name || !strength || !packSize || !sku || Number.isNaN(mrpInr) || mrpInr <= 0) {
      return res.status(400).json({ error: 'Name, strength, pack size, SKU, and positive MRP are required.' });
    }
    if (!['OTC', 'RX_REQUIRED', 'UNDER_REVIEW'].includes(restriction)) {
      return res.status(400).json({ error: 'Invalid prescription restriction policy.' });
    }

    try {
      const med = await store.withTransaction((db) => {
        const dup = db.medicines.find(
          (m) => m.tenantId === org.id && (m.sku === sku || (barcode && m.barcode === barcode))
        );
        if (dup) throw new Error('DUPLICATE_IDENTITY');
        const created: MedicineMaster = {
          id: generateId('MED'),
          tenantId: org.id,
          sku,
          barcode: barcode || `890${Math.floor(100000000 + Math.random() * 899999999)}`,
          name,
          genericName,
          strength,
          form: form || 'Tablet',
          packSize,
          baseUnit: 'strip',
          mrpInr,
          gstPercent: 12,
          restriction,
          minStockThreshold: Math.max(1, minStockThreshold),
          isActive: true,
          updatedAt: new Date().toISOString(),
        };
        db.medicines.push(created);
        store.appendAudit(db, {
          actorId: req.auth!.user.id,
          actorName: req.auth!.user.name,
          actorRole: req.auth!.user.role,
          tenantId: org.id,
          family: 'data_config',
          action: 'medicine_master_created',
          entityType: 'medicine',
          entityId: created.id,
          summary: `Added medicine master ${created.name} (${created.sku})`,
          outcome: 'success',
        });
        return created;
      });
      res.status(201).json({ medicine: med });
    } catch (err) {
      if (err instanceof Error && err.message === 'DUPLICATE_IDENTITY') {
        return res.status(409).json({ error: 'Duplicate SKU or barcode already exists in store catalogue.' });
      }
      res.status(500).json({ error: 'Failed to save medicine master.' });
    }
  });

  router.patch('/store/medicines/:id', requireAuth(['store_owner']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;
    const medId = req.params.id;

    const updated = await store.withTransaction((db) => {
      const med = db.medicines.find((m) => m.id === medId && m.tenantId === org.id);
      if (!med) return null;
      if (req.body?.name) med.name = sanitizeString(req.body.name, 120);
      if (req.body?.form) med.form = sanitizeString(req.body.form, 30) as MedicineMaster['form'];
      if (req.body?.packSize) med.packSize = sanitizeString(req.body.packSize, 50);
      if (req.body?.mrpInr && Number(req.body.mrpInr) > 0) med.mrpInr = Number(req.body.mrpInr);
      if (req.body?.minStockThreshold !== undefined) {
        med.minStockThreshold = Math.max(1, Number(req.body.minStockThreshold));
      }
      if (req.body?.restriction && ['OTC', 'RX_REQUIRED', 'UNDER_REVIEW'].includes(req.body.restriction)) {
        med.restriction = req.body.restriction;
      }
      med.updatedAt = new Date().toISOString();

      store.appendAudit(db, {
        actorId: req.auth!.user.id,
        actorName: req.auth!.user.name,
        actorRole: req.auth!.user.role,
        tenantId: org.id,
        family: 'data_config',
        action: 'medicine_master_updated',
        entityType: 'medicine',
        entityId: med.id,
        summary: `Updated medicine master ${med.name} (${med.restriction})`,
        outcome: 'success',
      });
      return med;
    });

    if (!updated) return res.status(404).json({ error: 'Medicine not found in store catalogue.' });
    res.json({ medicine: updated });
  });

  // Batch Inventory & Movements (FR-INV-02..08)
  router.get('/store/batches', requireAuth(['store_owner', 'pharmacist', 'counter_staff']), (req: AuthenticatedRequest, res) => {
    const tenantId = req.auth!.tenantId!;
    const db = store.getSnapshot();
    const medMap = new Map(db.medicines.filter((m) => m.tenantId === tenantId).map((m) => [m.id, m]));
    const batches = db.batches
      .filter((b) => b.tenantId === tenantId)
      .map((b) => {
        const med = medMap.get(b.medicineId);
        return {
          ...b,
          status: computeBatchStatus(b),
          availableQty: getAvailableQty(b),
          medicineName: med?.name || 'Unknown medicine',
          packSize: med?.packSize || 'strip',
          sku: med?.sku || '',
          barcode: med?.barcode || '',
          mrpInr: med?.mrpInr || 0,
          restriction: med?.restriction || 'UNDER_REVIEW',
        };
      })
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)); // FEFO order

    const movements = db.movements.filter((m) => m.tenantId === tenantId).slice(0, 80);
    res.json({ batches, movements });
  });

  // Import Preview & Validation (FR-INV-02)
  router.post('/store/batches/import-preview', requireAuth(['store_owner']), (req: AuthenticatedRequest, res) => {
    const tenantId = req.auth!.tenantId!;
    const rows: Array<Record<string, unknown>> = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const db = store.getSnapshot();
    const meds = db.medicines.filter((m) => m.tenantId === tenantId);
    const todayStr = new Date().toISOString().slice(0, 10);

    const seenLots = new Set<string>();
    const evaluated = rows.slice(0, 100).map((row: Record<string, unknown>, idx: number) => {
      const sku = sanitizeString(row.sku, 40).toUpperCase();
      const lotNumber = sanitizeString(row.lotNumber, 40).toUpperCase();
      const expiryDate = sanitizeString(row.expiryDate, 20);
      const qty = Number(row.qty);
      const unitCostInr = Number(row.unitCostInr);

      const med = meds.find((m) => m.sku === sku || m.name.toLowerCase() === sanitizeString(row.medicineName, 120).toLowerCase());
      const errors: string[] = [];

      if (!med) errors.push('Medicine SKU not found in store master');
      if (!lotNumber) errors.push('Missing lot number');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
        errors.push('Invalid expiry format (expected YYYY-MM-DD)');
      } else if (expiryDate <= todayStr) {
        errors.push('Rejected: batch already expired');
      }
      if (!Number.isInteger(qty) || qty <= 0) errors.push('Quantity must be a positive integer');
      if (Number.isNaN(unitCostInr) || unitCostInr <= 0) errors.push('Unit cost must be positive');

      const lotKey = `${med?.id || sku}:${lotNumber}`;
      if (seenLots.has(lotKey)) errors.push('Duplicate batch in import file');
      seenLots.add(lotKey);

      const existingBatch = med
        ? db.batches.find((b) => b.tenantId === tenantId && b.medicineId === med.id && b.lotNumber === lotNumber)
        : undefined;
      if (existingBatch) errors.push('Duplicate batch lot already exists in inventory');

      return {
        rowNumber: idx + 1,
        sku: med?.sku || sku,
        medicineId: med?.id || null,
        medicineName: med?.name || sanitizeString(row.medicineName, 120) || sku,
        lotNumber,
        expiryDate,
        qty: Number.isFinite(qty) ? qty : 0,
        unitCostInr: Number.isFinite(unitCostInr) ? unitCostInr : 0,
        valid: errors.length === 0,
        errors,
      };
    });

    res.json({
      validCount: evaluated.filter((r) => r.valid).length,
      rejectedCount: evaluated.filter((r) => !r.valid).length,
      rows: evaluated,
    });
  });

  router.post('/store/batches/import-commit', requireAuth(['store_owner']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const todayStr = new Date().toISOString().slice(0, 10);

    const committed = await store.withTransaction((db) => {
      const meds = db.medicines.filter((m) => m.tenantId === org.id);
      let addedCount = 0;
      for (const r of rows) {
        if (!r?.valid) continue;
        const med = meds.find((m) => m.id === r.medicineId || m.sku === r.sku);
        const lotNumber = sanitizeString(r.lotNumber, 40).toUpperCase();
        const expiryDate = sanitizeString(r.expiryDate, 20);
        const qty = Number(r.qty);
        const unitCostInr = Number(r.unitCostInr);
        if (!med || !lotNumber || expiryDate <= todayStr || !Number.isInteger(qty) || qty <= 0) continue;
        const dup = db.batches.find((b) => b.tenantId === org.id && b.medicineId === med.id && b.lotNumber === lotNumber);
        if (dup) continue;

        const batch: BatchStock = {
          id: generateId('BAT'),
          tenantId: org.id,
          medicineId: med.id,
          lotNumber,
          expiryDate,
          physicalQty: qty,
          heldQty: 0,
          quarantinedQty: 0,
          unitCostInr,
          status: 'eligible',
          receivedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        batch.status = computeBatchStatus(batch);
        db.batches.push(batch);
        db.movements.unshift({
          id: generateId('MOV'),
          tenantId: org.id,
          medicineId: med.id,
          medicineName: med.name,
          batchId: batch.id,
          lotNumber: batch.lotNumber,
          type: 'OPENING',
          delta: qty,
          physicalAfter: qty,
          referenceId: `IMP-${new Date().toISOString().slice(0, 10)}`,
          reason: 'Opening / bulk CSV batch import committed',
          actorId: req.auth!.user.id,
          actorName: req.auth!.user.name,
          createdAt: new Date().toISOString(),
        });
        addedCount++;
      }

      store.appendAudit(db, {
        actorId: req.auth!.user.id,
        actorName: req.auth!.user.name,
        actorRole: req.auth!.user.role,
        tenantId: org.id,
        family: 'stock_movement',
        action: 'stock_import_committed',
        entityType: 'batch',
        entityId: org.id,
        summary: `Imported ${addedCount} validated batch stock lines`,
        outcome: 'success',
      });
      return addedCount;
    });

    res.status(201).json({ committedCount: committed });
  });

  // Physical count correction & Quarantine / Release (FR-INV-07)
  router.post('/store/batches/:id/adjust', requireAuth(['store_owner']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;

    const batchId = req.params.id;
    const action = sanitizeString(req.body?.action, 20) as 'quarantine' | 'release' | 'count_adjust';
    const reason = sanitizeString(req.body?.reason, 200);
    const newPhysicalQty = req.body?.physicalQty !== undefined ? Number(req.body.physicalQty) : undefined;

    if (!reason) {
      return res.status(400).json({ error: 'Audit reason is required for batch adjustments.' });
    }

    try {
      const updated = await store.withTransaction((db) => {
        const batch = db.batches.find((b) => b.id === batchId && b.tenantId === org.id);
        if (!batch) throw new Error('NOT_FOUND');
        const med = db.medicines.find((m) => m.id === batch.medicineId);
        const todayStr = new Date().toISOString().slice(0, 10);
        const refId = `ADJ-${String(db.counters.adjSeq++).padStart(4, '0')}`;
        let delta = 0;

        if (action === 'quarantine') {
          const available = Math.max(0, batch.physicalQty - batch.heldQty - batch.quarantinedQty);
          if (available <= 0) throw new Error('NO_AVAILABLE_TO_QUARANTINE');
          batch.quarantinedQty += available;
          batch.quarantineReason = reason;
          batch.status = 'quarantined';
          delta = -available;
        } else if (action === 'release') {
          if (batch.expiryDate < todayStr) {
            throw new Error('CANNOT_RELEASE_EXPIRED');
          }
          delta = batch.quarantinedQty;
          batch.quarantinedQty = 0;
          batch.quarantineReason = undefined;
          batch.status = 'eligible';
          batch.status = computeBatchStatus(batch);
        } else if (action === 'count_adjust') {
          if (newPhysicalQty === undefined || !Number.isInteger(newPhysicalQty) || newPhysicalQty < 0) {
            throw new Error('INVALID_QUANTITY');
          }
          if (newPhysicalQty < batch.heldQty + batch.quarantinedQty) {
            throw new Error('CONFLICTS_WITH_HOLDS');
          }
          delta = newPhysicalQty - batch.physicalQty;
          batch.physicalQty = newPhysicalQty;
          batch.status = computeBatchStatus(batch);
        } else {
          throw new Error('INVALID_ACTION');
        }

        batch.updatedAt = new Date().toISOString();
        db.movements.unshift({
          id: generateId('MOV'),
          tenantId: org.id,
          medicineId: batch.medicineId,
          medicineName: med?.name || batch.medicineId,
          batchId: batch.id,
          lotNumber: batch.lotNumber,
          type: action === 'quarantine' ? 'QUARANTINE' : action === 'release' ? 'RELEASE' : 'ADJUSTMENT',
          delta,
          physicalAfter: batch.physicalQty,
          referenceId: refId,
          reason,
          actorId: req.auth!.user.id,
          actorName: req.auth!.user.name,
          createdAt: new Date().toISOString(),
        });

        store.appendAudit(db, {
          actorId: req.auth!.user.id,
          actorName: req.auth!.user.name,
          actorRole: req.auth!.user.role,
          tenantId: org.id,
          family: 'stock_movement',
          action: `batch_${action}`,
          entityType: 'batch',
          entityId: batch.lotNumber,
          summary: `batch_${action} (${batch.lotNumber} · delta ${delta})`,
          outcome: 'success',
          reason,
        });
        return batch;
      });
      res.json({ batch: updated });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'NOT_FOUND') return res.status(404).json({ error: 'Batch not found.' });
      if (code === 'CANNOT_RELEASE_EXPIRED') {
        return res.status(400).json({ error: 'Expired batch cannot be released for sale (safety guardrail).' });
      }
      if (code === 'CONFLICTS_WITH_HOLDS') {
        return res.status(400).json({ error: 'Physical quantity cannot be less than active holds + quarantined stock.' });
      }
      if (code === 'NO_AVAILABLE_TO_QUARANTINE') {
        return res.status(400).json({ error: 'No unheld available units to quarantine in this batch.' });
      }
      return res.status(400).json({ error: 'Invalid adjustment request.' });
    }
  });

  // POS Billing & Idempotent Atomic Commit (FR-SALE-01..06, FR-RX-03)
  router.post('/store/pos/commit', requireAuth(['store_owner', 'pharmacist', 'counter_staff']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;

    const idempotencyKey = sanitizeString(req.body?.idempotencyKey, 64);
    const paymentMethod = sanitizeString(req.body?.paymentMethod, 16) as 'UPI' | 'Cash' | 'Card';
    const reservationId = sanitizeString(req.body?.reservationId, 64) || undefined;
    const rxApprovedNote = sanitizeString(req.body?.rxApprovedNote, 160);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];

    if (!idempotencyKey) {
      return res.status(400).json({ error: 'Idempotency key is required for safe counter commit.' });
    }
    if (!['UPI', 'Cash', 'Card'].includes(paymentMethod)) {
      return res.status(400).json({ error: 'Valid counter payment method (UPI, Cash, or Card) required.' });
    }
    if (items.length === 0) {
      return res.status(400).json({ error: 'Cannot complete an empty POS cart.' });
    }

    try {
      const invoice = await store.withTransaction((db) => {
        // Idempotency deduplication check (FR-SALE-03)
        const existing = db.invoices.find(
          (inv) => inv.tenantId === org.id && inv.idempotencyKey === idempotencyKey
        );
        if (existing) {
          return existing;
        }

        const todayStr = new Date().toISOString().slice(0, 10);
        const actor = req.auth!.user;
        let reservation = reservationId
          ? db.reservations.find((r) => (r.id === reservationId || r.refCode === reservationId) && r.tenantId === org.id)
          : undefined;

        if (reservationId && !reservation) {
          throw new Error('RESERVATION_NOT_FOUND');
        }
        if (reservation && reservation.status !== 'confirmed') {
          throw new Error(`RESERVATION_NOT_CONFIRMED:${reservation.status}`);
        }

        let rxVerification = reservation?.prescriptionId
          ? db.prescriptions.find((p) => p.id === reservation!.prescriptionId)
          : undefined;

        const saleLines: SaleLine[] = [];
        const invNum = `INV-${db.counters.invoiceSeq++}`;

        for (const reqItem of items) {
          const medicineId = sanitizeString(reqItem.medicineId, 64);
          const qty = Number(reqItem.qty);
          if (!medicineId || !Number.isInteger(qty) || qty <= 0) {
            throw new Error('INVALID_QUANTITY');
          }
          const med = db.medicines.find((m) => m.id === medicineId && m.tenantId === org.id && m.isActive);
          if (!med) throw new Error('MEDICINE_NOT_FOUND');

          // Restriction & Rx Verification Gate (FR-SALE-02, FR-RX-03)
          if (med.restriction === 'UNDER_REVIEW') {
            throw new Error(`RESTRICTED_UNDER_REVIEW:${med.name}`);
          }
          if (med.restriction === 'RX_REQUIRED') {
            if (reservation) {
              if (rxVerification && rxVerification.status !== 'approved') {
                throw new Error(`RX_NOT_APPROVED:${med.name}`);
              }
              if (rxVerification?.permittedQty !== undefined && qty > rxVerification.permittedQty) {
                throw new Error(`RX_QTY_EXCEEDED:${med.name}`);
              }
            } else {
              // Walk-in counter Rx sale: must be authorized pharmacist OR explicitly verified by pharmacist
              if (!actor.rxAuthorized && !rxApprovedNote) {
                throw new Error(`RX_VERIFICATION_REQUIRED:${med.name}`);
              }
            }
          }

          // Allocate stock using FEFO (or consume hold if linked to confirmed reservation)
          let remainingToAllocate = qty;
          if (reservation) {
            const resItem = reservation.items.find((ri) => ri.medicineId === med.id);
            if (resItem && resItem.allocatedBatchId) {
              const heldBatch = db.batches.find(
                (b) => b.id === resItem.allocatedBatchId && b.tenantId === org.id
              );
              if (heldBatch && heldBatch.expiryDate >= todayStr && heldBatch.status !== 'quarantined') {
                const takeFromHold = Math.min(remainingToAllocate, heldBatch.heldQty, resItem.qty);
                if (takeFromHold > 0) {
                  heldBatch.heldQty -= takeFromHold;
                  heldBatch.physicalQty -= takeFromHold;
                  heldBatch.status = computeBatchStatus(heldBatch);
                  heldBatch.updatedAt = new Date().toISOString();
                  remainingToAllocate -= takeFromHold;
                  saleLines.push({
                    medicineId: med.id,
                    medicineName: med.name,
                    batchId: heldBatch.id,
                    lotNumber: heldBatch.lotNumber,
                    expiryDate: heldBatch.expiryDate,
                    qty: takeFromHold,
                    unitPriceInr: med.mrpInr,
                    unitCostInr: heldBatch.unitCostInr,
                    gstPercent: med.gstPercent,
                    lineTotalInr: Number((takeFromHold * med.mrpInr).toFixed(2)),
                    rxRequired: med.restriction !== 'OTC',
                  });
                  db.movements.unshift({
                    id: generateId('MOV'),
                    tenantId: org.id,
                    medicineId: med.id,
                    medicineName: med.name,
                    batchId: heldBatch.id,
                    lotNumber: heldBatch.lotNumber,
                    type: 'SALE',
                    delta: -takeFromHold,
                    physicalAfter: heldBatch.physicalQty,
                    referenceId: invNum,
                    reason: `Reservation ${reservation.refCode} collected at counter`,
                    actorId: actor.id,
                    actorName: actor.name,
                    createdAt: new Date().toISOString(),
                  });
                }
              }
            }
          }

          if (remainingToAllocate > 0) {
            const eligibleBatches = db.batches
              .filter((b) => b.tenantId === org.id && b.medicineId === med.id && getAvailableQty(b) > 0)
              .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)); // FEFO: earliest expiry first

            const totalAvail = eligibleBatches.reduce((s, b) => s + getAvailableQty(b), 0);
            if (totalAvail < remainingToAllocate) {
              throw new Error(`INSUFFICIENT_STOCK:${med.name}:${totalAvail}`);
            }

            for (const batch of eligibleBatches) {
              if (remainingToAllocate <= 0) break;
              const avail = getAvailableQty(batch);
              const take = Math.min(avail, remainingToAllocate);
              if (take <= 0) continue;
              batch.physicalQty -= take;
              batch.status = computeBatchStatus(batch);
              batch.updatedAt = new Date().toISOString();
              remainingToAllocate -= take;

              saleLines.push({
                medicineId: med.id,
                medicineName: med.name,
                batchId: batch.id,
                lotNumber: batch.lotNumber,
                expiryDate: batch.expiryDate,
                qty: take,
                unitPriceInr: med.mrpInr,
                unitCostInr: batch.unitCostInr,
                gstPercent: med.gstPercent,
                lineTotalInr: Number((take * med.mrpInr).toFixed(2)),
                rxRequired: med.restriction !== 'OTC',
              });

              db.movements.unshift({
                id: generateId('MOV'),
                tenantId: org.id,
                medicineId: med.id,
                medicineName: med.name,
                batchId: batch.id,
                lotNumber: batch.lotNumber,
                type: 'SALE',
                delta: -take,
                physicalAfter: batch.physicalQty,
                referenceId: invNum,
                reason: `Counter sale (FEFO batch ${batch.lotNumber})`,
                actorId: actor.id,
                actorName: actor.name,
                createdAt: new Date().toISOString(),
              });
            }
          }

          // Check low-stock alert threshold crossing (FR-INV-06)
          const postAvailable = db.batches
            .filter((b) => b.tenantId === org.id && b.medicineId === med.id)
            .reduce((s, b) => s + getAvailableQty(b), 0);
          if (postAvailable < med.minStockThreshold) {
            const hasActiveAlert = db.alerts.some(
              (a) => a.tenantId === org.id && a.category === 'low_stock' && a.referenceId === med.id && !a.read
            );
            if (!hasActiveAlert) {
              db.alerts.unshift({
                id: generateId('ALT'),
                tenantId: org.id,
                severity: 'error',
                category: 'low_stock',
                title: `Low stock · ${med.name}`,
                detail: `${postAvailable} strips left vs threshold ${med.minStockThreshold}.`,
                referenceId: med.id,
                read: false,
                createdAt: new Date().toISOString(),
              });
            }
          }
        }

        const totalInr = Number(saleLines.reduce((s, l) => s + l.lineTotalInr, 0).toFixed(2));
        const gstIncludedInr = Number((totalInr - totalInr / 1.12).toFixed(2));

        const createdInvoice = {
          id: generateId('SALE'),
          invoiceNumber: invNum,
          tenantId: org.id,
          storeName: org.name,
          storeAddress: org.address,
          drugLicenseNumber: org.drugLicenseNumber,
          idempotencyKey,
          lines: saleLines,
          subtotalInr: totalInr,
          gstIncludedInr,
          totalInr,
          paymentMethod,
          status: 'committed' as const,
          reservationId: reservation?.id,
          rxVerificationId: rxVerification?.id,
          rxApprovedByName:
            rxVerification?.reviewerName ||
            (saleLines.some((l) => l.rxRequired)
              ? actor.rxAuthorized
                ? actor.name
                : rxApprovedNote
              : undefined),
          staffId: actor.id,
          staffName: actor.name,
          createdAt: new Date().toISOString(),
        };

        db.invoices.unshift(createdInvoice);

        if (reservation) {
          reservation.status = 'collected';
          reservation.invoiceId = createdInvoice.id;
          reservation.updatedAt = new Date().toISOString();
          store.appendAudit(db, {
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            tenantId: org.id,
            family: 'reservation',
            action: 'reservation_collected',
            entityType: 'reservation',
            entityId: reservation.refCode,
            summary: `Reservation ${reservation.refCode} billed on ${invNum}`,
            outcome: 'success',
          });
        }

        store.appendAudit(db, {
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          tenantId: org.id,
          family: 'sale_reversal',
          action: 'sale_committed',
          entityType: 'invoice',
          entityId: invNum,
          summary: `Sale ${invNum} committed (₹${totalInr.toFixed(2)} via ${paymentMethod})`,
          outcome: 'success',
        });

        return createdInvoice;
      });

      res.status(201).json({ invoice });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.startsWith('INSUFFICIENT_STOCK:')) {
        const [, medName, avail] = msg.split(':');
        return res.status(409).json({ error: `Insufficient eligible FEFO stock for ${medName} (${avail} available).` });
      }
      if (msg.startsWith('RX_VERIFICATION_REQUIRED:')) {
        const [, medName] = msg.split(':');
        return res.status(403).json({
          error: `Pharmacist Rx verification required before dispensing ${medName}. Select an authorized pharmacist approval or verified reservation.`,
        });
      }
      if (msg.startsWith('RESTRICTED_UNDER_REVIEW:')) {
        const [, medName] = msg.split(':');
        return res.status(403).json({ error: `${medName} restriction status is under review and blocked from sale.` });
      }
      if (msg.startsWith('RX_NOT_APPROVED:')) {
        return res.status(403).json({ error: 'Linked prescription has not been approved by an authorized pharmacist.' });
      }
      if (msg.startsWith('RX_QTY_EXCEEDED:')) {
        return res.status(400).json({ error: 'Cart quantity exceeds pharmacist-permitted prescription limit.' });
      }
      if (msg.startsWith('RESERVATION_NOT_CONFIRMED:')) {
        return res.status(409).json({ error: 'Reservation is not in confirmed state.' });
      }
      return res.status(400).json({ error: 'Failed to commit sale.' });
    }
  });

  // Invoices & Compensating Reversals (FR-SALE-04..06)
  router.get('/store/invoices', requireAuth(['store_owner', 'pharmacist', 'counter_staff']), (req: AuthenticatedRequest, res) => {
    const tenantId = req.auth!.tenantId!;
    const invoices = store.getSnapshot().invoices.filter((i) => i.tenantId === tenantId);
    res.json({ invoices });
  });

  router.post('/store/invoices/:id/reverse', requireAuth(['store_owner']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;

    const invoiceId = req.params.id;
    const reason = sanitizeString(req.body?.reason, 200);
    if (!reason) {
      return res.status(400).json({ error: 'Audit reason is required to record a compensating reversal.' });
    }

    try {
      const reversed = await store.withTransaction((db) => {
        const inv = db.invoices.find((i) => (i.id === invoiceId || i.invoiceNumber === invoiceId) && i.tenantId === org.id);
        if (!inv) throw new Error('NOT_FOUND');
        if (inv.status === 'reversed') throw new Error('ALREADY_REVERSED');

        inv.status = 'reversed';
        inv.reversalReason = reason;
        inv.reversedAt = new Date().toISOString();
        inv.reversedByName = req.auth!.user.name;

        // Compensating stock ledger entries: returned stock is QUARANTINED by default (FR-SALE-06/07)
        for (const line of inv.lines) {
          const batch = db.batches.find((b) => b.id === line.batchId && b.tenantId === org.id);
          if (batch) {
            batch.physicalQty += line.qty;
            batch.quarantinedQty += line.qty;
            batch.quarantineReason = `Returned from ${inv.invoiceNumber}: ${reason}`;
            batch.status = 'quarantined';
            batch.updatedAt = new Date().toISOString();
          }
          db.movements.unshift({
            id: generateId('MOV'),
            tenantId: org.id,
            medicineId: line.medicineId,
            medicineName: line.medicineName,
            batchId: line.batchId,
            lotNumber: line.lotNumber,
            type: 'REVERSAL_QUARANTINE',
            delta: line.qty,
            physicalAfter: batch ? batch.physicalQty : line.qty,
            referenceId: inv.invoiceNumber,
            reason: `Reversal quarantined pending inspection: ${reason}`,
            actorId: req.auth!.user.id,
            actorName: req.auth!.user.name,
            createdAt: new Date().toISOString(),
          });
        }

        store.appendAudit(db, {
          actorId: req.auth!.user.id,
          actorName: req.auth!.user.name,
          actorRole: req.auth!.user.role,
          tenantId: org.id,
          family: 'sale_reversal',
          action: 'sale_reversed',
          entityType: 'invoice',
          entityId: inv.invoiceNumber,
          summary: `Compensating reversal recorded for ${inv.invoiceNumber} (₹${inv.totalInr.toFixed(2)}; stock quarantined)`,
          outcome: 'success',
          reason,
        });
        return inv;
      });
      res.json({ invoice: reversed });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'NOT_FOUND') return res.status(404).json({ error: 'Invoice not found.' });
      if (code === 'ALREADY_REVERSED') return res.status(409).json({ error: 'Invoice has already been reversed.' });
      return res.status(400).json({ error: 'Reversal failed.' });
    }
  });

  // Pharmacist Rx Verification Queue (FR-RX-01..03)
  router.get('/store/rx-queue', requireAuth(['store_owner', 'pharmacist', 'counter_staff']), async (req: AuthenticatedRequest, res) => {
    const user = req.auth!.user;
    const tenantId = req.auth!.tenantId!;
    const db = store.getSnapshot();

    // Enforce authorization boundary: only rxAuthorized pharmacists can inspect Rx document content!
    if (!user.rxAuthorized) {
      return res.status(403).json({
        error: 'Only verified, owner-authorized registered pharmacists may inspect or verify prescription submissions.',
      });
    }

    const rsvs = db.reservations.filter((r) => r.tenantId === tenantId && r.rxRequired);
    const items = rsvs.map((r) => {
      const rx = db.prescriptions.find((p) => p.id === r.prescriptionId);
      return { reservation: r, prescription: rx || null };
    });

    await store.withTransaction((tx) => {
      store.appendAudit(tx, {
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        tenantId,
        family: 'prescription',
        action: 'rx_queue_accessed',
        entityType: 'prescription',
        entityId: tenantId,
        summary: `Authorized pharmacist ${user.name} accessed store Rx queue (${items.length} entries)`,
        outcome: 'success',
      });
    });

    res.json({ queue: items });
  });

  router.post('/store/rx-queue/:rxId/decide', requireAuth(['store_owner', 'pharmacist']), async (req: AuthenticatedRequest, res) => {
    const user = req.auth!.user;
    if (!user.rxAuthorized) {
      return res.status(403).json({
        error: 'Owner status alone does not permit prescription verification. Only an authorized pharmacist may decide Rx reviews.',
      });
    }
    const org = requireVerifiedOrg(req, res);
    if (!org) return;

    const rxId = req.params.rxId;
    const decision = sanitizeString(req.body?.decision, 20) as 'approve' | 'reject' | 'clarify';
    const permittedQty = Number(req.body?.permittedQty);
    const reason = sanitizeString(req.body?.reason, 200);

    if (!['approve', 'reject', 'clarify'].includes(decision)) {
      return res.status(400).json({ error: 'Invalid decision.' });
    }
    if ((decision === 'reject' || decision === 'clarify') && !reason) {
      return res.status(400).json({ error: 'Reason is required when rejecting or requesting clarification.' });
    }

    try {
      const result = await store.withTransaction((db) => {
        const rx = db.prescriptions.find((p) => p.id === rxId && p.tenantId === org.id);
        if (!rx) throw new Error('RX_NOT_FOUND');
        const rsv = db.reservations.find((r) => r.id === rx.reservationId && r.tenantId === org.id);
        if (!rsv) throw new Error('RSV_NOT_FOUND');

        if (decision === 'approve') {
          if (rx.scanStatus !== 'clean') throw new Error('UNSAFE_FILE');
          const primaryItem = rsv.items[0];
          const qtyToHold = Number.isInteger(permittedQty) && permittedQty > 0 ? Math.min(permittedQty, primaryItem.qty) : primaryItem.qty;

          // Atomically create FEFO hold now (FR-PAT-03)
          const eligible = db.batches
            .filter((b) => b.tenantId === org.id && b.medicineId === primaryItem.medicineId && getAvailableQty(b) >= qtyToHold)
            .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
          const chosenBatch = eligible[0];
          if (!chosenBatch) throw new Error('INSUFFICIENT_STOCK');

          chosenBatch.heldQty += qtyToHold;
          chosenBatch.status = computeBatchStatus(chosenBatch);
          chosenBatch.updatedAt = new Date().toISOString();

          primaryItem.qty = qtyToHold;
          primaryItem.allocatedBatchId = chosenBatch.id;
          primaryItem.allocatedLot = chosenBatch.lotNumber;

          rx.status = 'approved';
          rx.permittedQty = qtyToHold;
          rx.decisionReason = reason || 'Valid Rx verified';
          rx.reviewerId = user.id;
          rx.reviewerName = user.name;
          rx.reviewerRegNo = user.registrationNumber;
          rx.reviewedAt = new Date().toISOString();

          rsv.status = 'confirmed';
          rsv.holdExpiresAt = new Date(Date.now() + org.reservationHoldMinutes * 60_000).toISOString();
          rsv.updatedAt = new Date().toISOString();

          db.movements.unshift({
            id: generateId('MOV'),
            tenantId: org.id,
            medicineId: primaryItem.medicineId,
            medicineName: primaryItem.medicineName,
            batchId: chosenBatch.id,
            lotNumber: chosenBatch.lotNumber,
            type: 'RESERVATION_HOLD',
            delta: -qtyToHold,
            physicalAfter: chosenBatch.physicalQty,
            referenceId: rsv.refCode,
            reason: `Rx approved by ${user.name}; 2h pickup hold created`,
            actorId: user.id,
            actorName: user.name,
            createdAt: new Date().toISOString(),
          });

          db.alerts.unshift({
            id: generateId('ALT'),
            tenantId: null,
            userId: rsv.patientId,
            severity: 'info',
            category: 'reservation',
            title: `Hold confirmed · ${rsv.refCode}`,
            detail: `${org.name} confirmed ${qtyToHold} strip(s) of ${primaryItem.medicineName}. Pick up within 2 hours.`,
            referenceId: rsv.refCode,
            read: false,
            createdAt: new Date().toISOString(),
          });

          store.appendAudit(db, {
            actorId: user.id,
            actorName: user.name,
            actorRole: user.role,
            tenantId: org.id,
            family: 'prescription',
            action: 'rx_approved',
            entityType: 'reservation',
            entityId: rsv.refCode,
            summary: `rx_approved (${rsv.refCode} · limit ${qtyToHold} · file masked)`,
            outcome: 'success',
            reason: rx.decisionReason,
          });
        } else {
          rx.status = decision === 'reject' ? 'rejected' : 'clarification_requested';
          rx.decisionReason = reason;
          rx.reviewerId = user.id;
          rx.reviewerName = user.name;
          rx.reviewedAt = new Date().toISOString();
          rsv.status = decision === 'reject' ? 'rejected' : 'awaiting_rx';
          rsv.rejectionReason = reason;
          rsv.updatedAt = new Date().toISOString();

          store.appendAudit(db, {
            actorId: user.id,
            actorName: user.name,
            actorRole: user.role,
            tenantId: org.id,
            family: 'prescription',
            action: decision === 'reject' ? 'rx_rejected' : 'rx_clarification_requested',
            entityType: 'reservation',
            entityId: rsv.refCode,
            summary: `rx_${decision} (${rsv.refCode} · file masked)`,
            outcome: 'success',
            reason,
          });
        }
        return { reservation: rsv, prescription: rx };
      });
      res.json(result);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'INSUFFICIENT_STOCK') {
        return res.status(409).json({ error: 'Insufficient eligible stock to create hold for this reservation.' });
      }
      if (code === 'UNSAFE_FILE') {
        return res.status(400).json({ error: 'File has not passed malware screening.' });
      }
      return res.status(404).json({ error: 'Prescription submission not found.' });
    }
  });

  // Procurement, Offers & Verified Receipt (FR-PO-01..07)
  router.get('/store/procurement', requireAuth(['store_owner', 'pharmacist']), (req: AuthenticatedRequest, res) => {
    const tenantId = req.auth!.tenantId!;
    const db = store.getSnapshot();
    const verifiedWholesalerIds = new Set(
      db.organizations.filter((o) => o.type === 'wholesaler' && o.status === 'verified').map((o) => o.id)
    );
    const todayStr = new Date().toISOString().slice(0, 10);
    const offers = db.offers
      .filter((o) => verifiedWholesalerIds.has(o.wholesalerId))
      .map((o) => ({
        ...o,
        isExpired: o.status === 'expired' || o.validUntil < todayStr,
      }));
    const purchaseOrders = db.purchaseOrders.filter((p) => p.buyerTenantId === tenantId);
    res.json({ offers, purchaseOrders });
  });

  router.post('/store/procurement/orders', requireAuth(['store_owner']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;
    const supplierTenantId = sanitizeString(req.body?.supplierTenantId, 64);
    const submitNow = Boolean(req.body?.submitNow);
    const linesInput = Array.isArray(req.body?.lines) ? req.body.lines : [];

    if (!supplierTenantId || linesInput.length === 0) {
      return res.status(400).json({ error: 'Verified supplier and at least one order line are required.' });
    }

    try {
      const po = await store.withTransaction((db) => {
        const supplier = db.organizations.find(
          (o) => o.id === supplierTenantId && o.type === 'wholesaler' && o.status === 'verified'
        );
        if (!supplier) throw new Error('SUPPLIER_UNVERIFIED');

        const lines: PoLine[] = linesInput.map((l: Record<string, unknown>) => {
          const orderedQty = Number(l.orderedQty);
          const quotedUnitPriceInr = Number(l.quotedUnitPriceInr);
          const medicineName = sanitizeString(l.medicineName, 120);
          if (!medicineName || !Number.isInteger(orderedQty) || orderedQty <= 0 || quotedUnitPriceInr <= 0) {
            throw new Error('INVALID_LINE');
          }
          const matchedMed = db.medicines.find(
            (m) => m.tenantId === org.id && (m.id === l.medicineId || m.name === medicineName)
          );
          return {
            id: generateId('POL'),
            offerId: sanitizeString(l.offerId, 64) || undefined,
            medicineId: matchedMed?.id,
            medicineName,
            packSize: sanitizeString(l.packSize, 50) || matchedMed?.packSize || 'strip',
            orderedQty,
            quotedUnitPriceInr,
            dispatchedQty: 0,
            receivedQty: 0,
            rejectedQty: 0,
          };
        });

        const quotedTotalInr = Number(lines.reduce((s, l) => s + l.orderedQty * l.quotedUnitPriceInr, 0).toFixed(2));
        const poNumber = `PO-2026-${String(db.counters.poSeq++).padStart(4, '0')}`;
        const created: PurchaseOrder = {
          id: generateId('PO'),
          poNumber,
          buyerTenantId: org.id,
          buyerName: org.name,
          buyerArea: org.area.replace('Pune · ', ''),
          supplierTenantId: supplier.id,
          supplierName: supplier.name,
          status: submitNow ? 'submitted' : 'draft',
          lines,
          quotedTotalInr,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        db.purchaseOrders.unshift(created);
        store.appendAudit(db, {
          actorId: req.auth!.user.id,
          actorName: req.auth!.user.name,
          actorRole: req.auth!.user.role,
          tenantId: org.id,
          family: 'procurement',
          action: submitNow ? 'po_submitted' : 'po_drafted',
          entityType: 'purchase_order',
          entityId: created.poNumber,
          summary: `${created.poNumber} ${submitNow ? 'approved & submitted' : 'drafted'} to ${supplier.name} (₹${quotedTotalInr.toFixed(2)})`,
          outcome: 'success',
        });
        return created;
      });
      res.status(201).json({ purchaseOrder: po });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'SUPPLIER_UNVERIFIED') return res.status(400).json({ error: 'Selected supplier is not verified.' });
      return res.status(400).json({ error: 'Invalid purchase order lines.' });
    }
  });

  router.post('/store/procurement/orders/:id/submit', requireAuth(['store_owner']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;
    const po = await store.withTransaction((db) => {
      const target = db.purchaseOrders.find((p) => p.id === req.params.id && p.buyerTenantId === org.id);
      if (!target || target.status !== 'draft') return null;
      target.status = 'submitted';
      target.updatedAt = new Date().toISOString();
      store.appendAudit(db, {
        actorId: req.auth!.user.id,
        actorName: req.auth!.user.name,
        actorRole: req.auth!.user.role,
        tenantId: org.id,
        family: 'procurement',
        action: 'po_submitted',
        entityType: 'purchase_order',
        entityId: target.poNumber,
        summary: `Owner approved & submitted ${target.poNumber}`,
        outcome: 'success',
      });
      return target;
    });
    if (!po) return res.status(404).json({ error: 'Draft PO not found.' });
    res.json({ purchaseOrder: po });
  });

  router.post('/store/procurement/orders/:id/accept-change', requireAuth(['store_owner']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;
    const po = await store.withTransaction((db) => {
      const target = db.purchaseOrders.find((p) => p.id === req.params.id && p.buyerTenantId === org.id);
      if (!target || target.status !== 'change_proposed') return null;
      for (const line of target.lines) {
        if (line.proposedQty !== undefined) {
          line.orderedQty = line.proposedQty;
          line.proposedQty = undefined;
        }
        if (line.proposedUnitPriceInr !== undefined) {
          line.quotedUnitPriceInr = line.proposedUnitPriceInr;
          line.proposedUnitPriceInr = undefined;
        }
      }
      target.quotedTotalInr = Number(
        target.lines.reduce((s, l) => s + l.orderedQty * l.quotedUnitPriceInr, 0).toFixed(2)
      );
      target.status = 'acknowledged';
      target.updatedAt = new Date().toISOString();
      store.appendAudit(db, {
        actorId: req.auth!.user.id,
        actorName: req.auth!.user.name,
        actorRole: req.auth!.user.role,
        tenantId: org.id,
        family: 'procurement',
        action: 'po_change_accepted',
        entityType: 'purchase_order',
        entityId: target.poNumber,
        summary: `Owner accepted revised terms on ${target.poNumber}`,
        outcome: 'success',
      });
      return target;
    });
    if (!po) return res.status(404).json({ error: 'PO change proposal not found.' });
    res.json({ purchaseOrder: po });
  });

  // Verified Receipt (ONLY this adds stock to store inventory! FR-PO-05, FR-PO-06)
  router.post('/store/procurement/orders/:id/receive', requireAuth(['store_owner']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;
    const receivedLines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    const todayStr = new Date().toISOString().slice(0, 10);

    try {
      const po = await store.withTransaction((db) => {
        const target = db.purchaseOrders.find((p) => p.id === req.params.id && p.buyerTenantId === org.id);
        if (!target) throw new Error('PO_NOT_FOUND');
        if (!['dispatched', 'partially_received'].includes(target.status)) {
          throw new Error('PO_NOT_DISPATCHED');
        }

        for (const rl of receivedLines) {
          const line = target.lines.find((l) => l.id === rl.lineId);
          if (!line) continue;
          const acceptQty = Number(rl.acceptedQty || 0);
          const rejectQty = Number(rl.rejectedQty || 0);
          const lotNumber = sanitizeString(rl.lotNumber, 40).toUpperCase() || line.dispatchedLot || `LOT-${Date.now().toString().slice(-4)}`;
          const expiryDate = sanitizeString(rl.expiryDate, 20) || line.dispatchedExpiry || '';
          const unitCostInr = Number(rl.unitCostInr || line.quotedUnitPriceInr);

          if (acceptQty < 0 || rejectQty < 0) throw new Error('NEGATIVE_QTY');
          if (line.receivedQty + acceptQty > line.orderedQty) {
            throw new Error(`EXCESS_QTY:${line.medicineName}`);
          }
          if (acceptQty > 0) {
            if (!expiryDate || expiryDate <= todayStr) {
              throw new Error(`EXPIRED_LINE:${line.medicineName}`);
            }
            // Match or create medicine master
            let med = db.medicines.find(
              (m) => m.tenantId === org.id && (m.id === line.medicineId || m.name === line.medicineName)
            );
            if (!med) {
              med = {
                id: generateId('MED'),
                tenantId: org.id,
                sku: `SKU-${line.medicineName.slice(0, 3).toUpperCase()}-${Math.floor(100 + Math.random() * 899)}`,
                barcode: `890${Math.floor(100000000 + Math.random() * 899999999)}`,
                name: line.medicineName,
                genericName: line.medicineName,
                strength: '',
                form: 'Tablet',
                packSize: line.packSize,
                baseUnit: 'strip',
                mrpInr: Number((unitCostInr * 1.28).toFixed(2)),
                gstPercent: 12,
                restriction: 'RX_REQUIRED',
                minStockThreshold: 25,
                isActive: true,
                updatedAt: new Date().toISOString(),
              };
              db.medicines.push(med);
            }

            let batch = db.batches.find(
              (b) => b.tenantId === org.id && b.medicineId === med!.id && b.lotNumber === lotNumber
            );
            if (batch) {
              batch.physicalQty += acceptQty;
              batch.unitCostInr = unitCostInr;
              batch.status = computeBatchStatus(batch);
              batch.updatedAt = new Date().toISOString();
            } else {
              batch = {
                id: generateId('BAT'),
                tenantId: org.id,
                medicineId: med.id,
                lotNumber,
                expiryDate,
                physicalQty: acceptQty,
                heldQty: 0,
                quarantinedQty: 0,
                unitCostInr,
                status: 'eligible',
                receivedAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              };
              batch.status = computeBatchStatus(batch);
              db.batches.push(batch);
            }

            db.movements.unshift({
              id: generateId('MOV'),
              tenantId: org.id,
              medicineId: med.id,
              medicineName: med.name,
              batchId: batch.id,
              lotNumber: batch.lotNumber,
              type: 'RECEIPT',
              delta: acceptQty,
              physicalAfter: batch.physicalQty,
              referenceId: target.poNumber,
              reason: `Verified receipt against ${target.poNumber} (${target.supplierName})`,
              actorId: req.auth!.user.id,
              actorName: req.auth!.user.name,
              createdAt: new Date().toISOString(),
            });

            // Clear matching low-stock alert if above threshold now
            const totalAvail = db.batches
              .filter((b) => b.tenantId === org.id && b.medicineId === med!.id)
              .reduce((s, b) => s + getAvailableQty(b), 0);
            if (totalAvail >= med.minStockThreshold) {
              for (const al of db.alerts) {
                if (al.tenantId === org.id && al.category === 'low_stock' && al.referenceId === med.id) {
                  al.read = true;
                }
              }
            }
          }

          line.receivedQty += acceptQty;
          line.rejectedQty += rejectQty;
        }

        const allFulfilled = target.lines.every((l) => l.receivedQty >= l.orderedQty);
        target.status = allFulfilled ? 'received' : 'partially_received';
        target.updatedAt = new Date().toISOString();

        store.appendAudit(db, {
          actorId: req.auth!.user.id,
          actorName: req.auth!.user.name,
          actorRole: req.auth!.user.role,
          tenantId: org.id,
          family: 'procurement',
          action: 'receipt_posted',
          entityType: 'purchase_order',
          entityId: target.poNumber,
          summary: `Verified receipt posted on ${target.poNumber} (status: ${target.status})`,
          outcome: 'success',
        });

        return target;
      });
      res.json({ purchaseOrder: po });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code.startsWith('EXCESS_QTY:')) {
        return res.status(400).json({ error: `Accepted quantity cannot exceed ordered PO quantity for ${code.split(':')[1]}.` });
      }
      if (code.startsWith('EXPIRED_LINE:')) {
        return res.status(400).json({ error: `Cannot accept expired batch for ${code.split(':')[1]}.` });
      }
      return res.status(400).json({ error: 'Could not post verified receipt.' });
    }
  });

  // Reports, Expenses & Staff Delegation (FR-RPT-01..03, FR-SALE-08, FR-AUTH-04)
  router.get('/store/reports', requireAuth(['store_owner', 'pharmacist']), (req: AuthenticatedRequest, res) => {
    const tenantId = req.auth!.tenantId!;
    const db = store.getSnapshot();
    const invoices = db.invoices.filter((i) => i.tenantId === tenantId);
    const committed = invoices.filter((i) => i.status === 'committed');
    const reversedCount = invoices.filter((i) => i.status === 'reversed').length;

    const totalRevenueInr = Number(committed.reduce((s, i) => s + i.totalInr, 0).toFixed(2));
    const totalBatchCostInr = Number(
      committed.reduce((s, i) => s + i.lines.reduce((ls, l) => ls + l.qty * l.unitCostInr, 0), 0).toFixed(2)
    );
    const grossMarginInr = Number((totalRevenueInr - totalBatchCostInr).toFixed(2));
    const marginPercent = totalRevenueInr > 0 ? Number(((grossMarginInr / totalRevenueInr) * 100).toFixed(1)) : 0;

    const expenses = db.expenses.filter((e) => e.tenantId === tenantId);
    const activeExpensesInr = Number(
      expenses.filter((e) => e.status === 'recorded').reduce((s, e) => s + e.amountInr, 0).toFixed(2)
    );
    const netOperatingEstimateInr = Number((grossMarginInr - activeExpensesInr).toFixed(2));

    const staff = db.users
      .filter((u) => u.tenantId === tenantId)
      .map(toSafeUser);

    res.json({
      summary: {
        committedCount: committed.length,
        reversedCount,
        totalRevenueInr,
        totalBatchCostInr,
        grossMarginInr,
        marginPercent,
        activeExpensesInr,
        netOperatingEstimateInr,
      },
      expenses,
      staff,
    });
  });

  router.post('/store/expenses', requireAuth(['store_owner']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;
    const category = sanitizeString(req.body?.category, 60);
    const description = sanitizeString(req.body?.description, 160);
    const amountInr = Number(req.body?.amountInr);
    const date = sanitizeString(req.body?.date, 20) || new Date().toISOString().slice(0, 10);

    if (!category || !description || Number.isNaN(amountInr) || amountInr <= 0) {
      return res.status(400).json({ error: 'Category, description, and positive amount are required.' });
    }

    const exp = await store.withTransaction((db) => {
      const created = {
        id: generateId('EXP'),
        tenantId: org.id,
        category,
        description,
        amountInr,
        date,
        status: 'recorded' as const,
        actorName: req.auth!.user.name,
        createdAt: new Date().toISOString(),
      };
      db.expenses.unshift(created);
      store.appendAudit(db, {
        actorId: req.auth!.user.id,
        actorName: req.auth!.user.name,
        actorRole: req.auth!.user.role,
        tenantId: org.id,
        family: 'license_finance',
        action: 'expense_recorded',
        entityType: 'expense',
        entityId: created.id,
        summary: `Recorded operating expense ₹${amountInr.toFixed(2)} (${category})`,
        outcome: 'success',
      });
      return created;
    });
    res.status(201).json({ expense: exp });
  });

  router.post('/store/staff/invite', requireAuth(['store_owner']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;
    const name = sanitizeString(req.body?.name, 80);
    const email = sanitizeString(req.body?.email, 120).toLowerCase();
    const phone = sanitizeString(req.body?.phone, 24) || '+91 98230 00000';
    const role = sanitizeString(req.body?.role, 20) as 'pharmacist' | 'counter_staff';
    const registrationNumber = sanitizeString(req.body?.registrationNumber, 40);

    if (!name || !email || !['pharmacist', 'counter_staff'].includes(role)) {
      return res.status(400).json({ error: 'Name, email, and valid staff role are required.' });
    }
    if (role === 'pharmacist' && !registrationNumber) {
      return res.status(400).json({ error: 'Pharmacist state registration number is required for Rx verification authority.' });
    }

    try {
      const created = await store.withTransaction((db) => {
        if (db.users.some((u) => u.email.toLowerCase() === email)) {
          throw new Error('DUPLICATE_EMAIL');
        }
        const { hash, salt } = hashPassword('medistock-demo');
        const user: UserRecord = {
          id: generateId('USR'),
          name,
          email,
          phone,
          role,
          tenantId: org.id,
          passwordHash: hash,
          passwordSalt: salt,
          isActive: true,
          rxAuthorized: role === 'pharmacist',
          registrationNumber: role === 'pharmacist' ? registrationNumber : undefined,
          notificationPrefs: { lowStock: false, nearExpiry: true, reservations: true, procurement: false },
          createdAt: new Date().toISOString(),
        };
        db.users.push(user);
        store.appendAudit(db, {
          actorId: req.auth!.user.id,
          actorName: req.auth!.user.name,
          actorRole: req.auth!.user.role,
          tenantId: org.id,
          family: 'identity_access',
          action: 'staff_invited',
          entityType: 'user',
          entityId: user.id,
          summary: `Invited ${user.name} as ${role}${user.rxAuthorized ? ` (Reg ${registrationNumber})` : ''}`,
          outcome: 'success',
        });
        return user;
      });
      res.status(201).json({ staffMember: toSafeUser(created) });
    } catch (err) {
      if (err instanceof Error && err.message === 'DUPLICATE_EMAIL') {
        return res.status(409).json({ error: 'Email already registered on platform.' });
      }
      res.status(400).json({ error: 'Could not invite staff member.' });
    }
  });

  router.patch('/store/staff/:id', requireAuth(['store_owner']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;
    const staffId = req.params.id;
    if (staffId === req.auth!.user.id) {
      return res.status(400).json({ error: 'Cannot revoke your own owner account.' });
    }
    const updated = await store.withTransaction((db) => {
      const target = db.users.find((u) => u.id === staffId && u.tenantId === org.id);
      if (!target) return null;
      if (req.body?.isActive !== undefined) {
        target.isActive = Boolean(req.body.isActive);
        if (!target.isActive) store.revokeUserSessions(target.id);
      }
      if (req.body?.rxAuthorized !== undefined && target.role === 'pharmacist') {
        target.rxAuthorized = Boolean(req.body.rxAuthorized);
      }
      store.appendAudit(db, {
        actorId: req.auth!.user.id,
        actorName: req.auth!.user.name,
        actorRole: req.auth!.user.role,
        tenantId: org.id,
        family: 'identity_access',
        action: target.isActive ? 'staff_updated' : 'staff_revoked',
        entityType: 'user',
        entityId: target.id,
        summary: `${target.isActive ? 'Updated' : 'Revoked'} staff access for ${target.name}`,
        outcome: 'success',
      });
      return target;
    });
    if (!updated) return res.status(404).json({ error: 'Staff member not found.' });
    res.json({ staffMember: toSafeUser(updated) });
  });

  // =========================================================================
  // 4. PATIENT PORTAL (FR-PAT-01..05, FR-RX-01)
  // =========================================================================
  router.get('/patient/reservations', requireAuth(['patient']), async (req: AuthenticatedRequest, res) => {
    await store.expireStaleHolds();
    const db = store.getSnapshot();
    const myReservations = db.reservations
      .filter((r) => r.patientId === req.auth!.user.id)
      .map((r) => ({
        ...r,
        prescription: r.prescriptionId ? db.prescriptions.find((p) => p.id === r.prescriptionId) || null : null,
      }));
    res.json({ reservations: myReservations });
  });

  router.post('/patient/reservations', rateLimit(20, 60_000), requireAuth(['patient']), async (req: AuthenticatedRequest, res) => {
    const storeId = sanitizeString(req.body?.storeId, 64);
    const medicineId = sanitizeString(req.body?.medicineId, 64);
    const qty = Number(req.body?.qty);
    const rxFile = req.body?.prescription as
      | { fileName?: string; mimeType?: string; fileSizeBytes?: number; doctorSummary?: string; fileContentPreview?: string }
      | undefined;

    if (!storeId || !medicineId || !Number.isInteger(qty) || qty <= 0 || qty > 20) {
      return res.status(400).json({ error: 'Valid store, medicine, and quantity (1–20) are required.' });
    }

    try {
      const result = await store.withTransaction((db) => {
        const org = db.organizations.find((o) => o.id === storeId && o.type === 'store' && o.status === 'verified');
        if (!org) throw new Error('STORE_UNVERIFIED');
        const med = db.medicines.find((m) => m.id === medicineId && m.tenantId === org.id && m.isActive);
        if (!med) throw new Error('MED_NOT_FOUND');

        const eligibleBatches = db.batches
          .filter((b) => b.tenantId === org.id && b.medicineId === med.id && getAvailableQty(b) >= qty)
          .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
        const chosen = eligibleBatches[0];
        if (!chosen) throw new Error('INSUFFICIENT_STOCK');

        const rxRequired = med.restriction !== 'OTC';
        if (rxRequired) {
          if (!rxFile?.fileName) throw new Error('RX_FILE_REQUIRED');
          if (!/\.(pdf|png|jpg|jpeg)$/i.test(rxFile.fileName)) throw new Error('INVALID_FILE_TYPE');
          if (Number(rxFile.fileSizeBytes || 0) > 10 * 1024 * 1024) throw new Error('FILE_TOO_LARGE');
        }

        const refCode = `RSV-${db.counters.rsvSeq++}`;
        const rsvId = refCode;
        let prescriptionId: string | undefined;

        if (rxRequired && rxFile) {
          prescriptionId = `RX-${refCode.split('-')[1]}`;
          db.prescriptions.unshift({
            id: prescriptionId,
            reservationId: rsvId,
            tenantId: org.id,
            patientId: req.auth!.user.id,
            patientName: req.auth!.user.name,
            fileName: sanitizeString(rxFile.fileName, 120),
            mimeType: sanitizeString(rxFile.mimeType, 60) || 'application/pdf',
            fileSizeBytes: Number(rxFile.fileSizeBytes || 140000),
            scanStatus: 'clean',
            doctorSummary: sanitizeString(rxFile.doctorSummary, 160) || 'Uploaded patient prescription',
            fileContentPreview:
              sanitizeString(rxFile.fileContentPreview, 500) ||
              `Rx submitted for ${med.name} (${qty} strips). Patient: ${req.auth!.user.name}.`,
            status: 'pending',
            uploadedAt: new Date().toISOString(),
          });
        } else {
          // OTC: atomically create hold immediately!
          chosen.heldQty += qty;
          chosen.status = computeBatchStatus(chosen);
          chosen.updatedAt = new Date().toISOString();
          db.movements.unshift({
            id: generateId('MOV'),
            tenantId: org.id,
            medicineId: med.id,
            medicineName: med.name,
            batchId: chosen.id,
            lotNumber: chosen.lotNumber,
            type: 'RESERVATION_HOLD',
            delta: -qty,
            physicalAfter: chosen.physicalQty,
            referenceId: refCode,
            reason: 'OTC reservation hold confirmed automatically',
            actorId: req.auth!.user.id,
            actorName: req.auth!.user.name,
            createdAt: new Date().toISOString(),
          });
        }

        const reservation = {
          id: rsvId,
          refCode,
          tenantId: org.id,
          storeName: org.name,
          storeArea: org.area,
          storeAddress: org.address,
          patientId: req.auth!.user.id,
          patientName: req.auth!.user.name,
          items: [
            {
              medicineId: med.id,
              medicineName: med.name,
              strength: med.strength,
              packSize: med.packSize,
              qty,
              rxRequired,
              allocatedBatchId: rxRequired ? undefined : chosen.id,
              allocatedLot: rxRequired ? undefined : chosen.lotNumber,
              unitPriceInr: med.mrpInr,
            },
          ],
          status: rxRequired ? ('awaiting_rx' as const) : ('confirmed' as const),
          rxRequired,
          prescriptionId,
          holdExpiresAt: rxRequired ? undefined : new Date(Date.now() + org.reservationHoldMinutes * 60_000).toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        db.reservations.unshift(reservation);

        if (rxRequired) {
          db.alerts.unshift({
            id: generateId('ALT'),
            tenantId: org.id,
            severity: 'warning',
            category: 'rx_pending',
            title: `New Rx verification · ${refCode}`,
            detail: `${req.auth!.user.name} requested ${qty} strip(s) of ${med.name}.`,
            referenceId: refCode,
            read: false,
            createdAt: new Date().toISOString(),
          });
        }

        store.appendAudit(db, {
          actorId: req.auth!.user.id,
          actorName: req.auth!.user.name,
          actorRole: 'patient',
          tenantId: org.id,
          family: 'reservation',
          action: rxRequired ? 'reservation_requested_rx' : 'reservation_confirmed_otc',
          entityType: 'reservation',
          entityId: refCode,
          summary: `${refCode} created at ${org.name} (${med.name} × ${qty})`,
          outcome: 'success',
        });

        return reservation;
      });
      res.status(201).json({ reservation: result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'INSUFFICIENT_STOCK') {
        return res.status(409).json({ error: 'Selected store no longer has enough eligible stock for this quantity.' });
      }
      if (code === 'RX_FILE_REQUIRED') {
        return res.status(400).json({ error: 'A valid prescription upload (.pdf, .png, .jpg) is required for this medicine.' });
      }
      if (code === 'INVALID_FILE_TYPE') {
        return res.status(400).json({ error: 'Only PDF, PNG, or JPG prescription files are permitted.' });
      }
      if (code === 'FILE_TOO_LARGE') {
        return res.status(400).json({ error: 'Prescription file must be 10 MB or smaller.' });
      }
      return res.status(400).json({ error: 'Could not place reservation.' });
    }
  });

  router.post('/patient/reservations/:id/cancel', requireAuth(['patient']), async (req: AuthenticatedRequest, res) => {
    try {
      const updated = await store.withTransaction((db) => {
        const rsv = db.reservations.find((r) => r.id === req.params.id && r.patientId === req.auth!.user.id);
        if (!rsv) throw new Error('NOT_FOUND');
        if (rsv.status === 'collected') throw new Error('ALREADY_COLLECTED');
        if (['cancelled', 'expired', 'rejected'].includes(rsv.status)) throw new Error('ALREADY_CLOSED');

        if (rsv.status === 'confirmed') {
          for (const item of rsv.items) {
            if (item.allocatedBatchId) {
              const batch = db.batches.find((b) => b.id === item.allocatedBatchId && b.tenantId === rsv.tenantId);
              if (batch && batch.heldQty >= item.qty) {
                batch.heldQty -= item.qty;
                batch.status = computeBatchStatus(batch);
                batch.updatedAt = new Date().toISOString();
                db.movements.unshift({
                  id: generateId('MOV'),
                  tenantId: rsv.tenantId,
                  medicineId: item.medicineId,
                  medicineName: item.medicineName,
                  batchId: batch.id,
                  lotNumber: batch.lotNumber,
                  type: 'RESERVATION_RELEASE',
                  delta: item.qty,
                  physicalAfter: batch.physicalQty,
                  referenceId: rsv.refCode,
                  reason: 'Patient cancelled pickup reservation',
                  actorId: req.auth!.user.id,
                  actorName: req.auth!.user.name,
                  createdAt: new Date().toISOString(),
                });
              }
            }
          }
        }

        rsv.status = 'cancelled';
        rsv.updatedAt = new Date().toISOString();
        store.appendAudit(db, {
          actorId: req.auth!.user.id,
          actorName: req.auth!.user.name,
          actorRole: 'patient',
          tenantId: rsv.tenantId,
          family: 'reservation',
          action: 'reservation_cancelled',
          entityType: 'reservation',
          entityId: rsv.refCode,
          summary: `${rsv.refCode} cancelled by patient; hold released`,
          outcome: 'success',
        });
        return rsv;
      });
      res.json({ reservation: updated });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'ALREADY_COLLECTED') return res.status(409).json({ error: 'Collected reservations cannot be cancelled.' });
      return res.status(400).json({ error: 'Could not cancel reservation.' });
    }
  });

  // =========================================================================
  // 5. WHOLESALER PORTAL (FR-WHO-01..04)
  // =========================================================================
  router.get('/wholesaler/dashboard', requireAuth(['wholesaler']), (req: AuthenticatedRequest, res) => {
    const wholesalerId = req.auth!.tenantId!;
    const db = store.getSnapshot();
    const org = db.organizations.find((o) => o.id === wholesalerId);
    const orders = db.purchaseOrders.filter((p) => p.supplierTenantId === wholesalerId);
    const offers = db.offers.filter((o) => o.wholesalerId === wholesalerId);
    res.json({ organization: org, orders, offers });
  });

  router.post('/wholesaler/offers', requireAuth(['wholesaler']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;

    const medicineName = sanitizeString(req.body?.medicineName, 120);
    const strength = sanitizeString(req.body?.strength, 40);
    const packSize = sanitizeString(req.body?.packSize, 50);
    const unitPriceInr = Number(req.body?.unitPriceInr);
    const availableQty = Number(req.body?.availableQty);
    const validUntil = sanitizeString(req.body?.validUntil, 20);

    if (!medicineName || !packSize || Number.isNaN(unitPriceInr) || unitPriceInr <= 0 || !Number.isInteger(availableQty) || availableQty < 0 || !validUntil) {
      return res.status(400).json({ error: 'Medicine, pack size, positive price, valid quantity, and validity date required.' });
    }

    const offer = await store.withTransaction((db) => {
      const created = {
        id: generateId('OFR'),
        wholesalerId: org.id,
        wholesalerName: org.name,
        medicineName,
        genericName: medicineName,
        strength,
        packSize,
        unitPriceInr,
        availableQty,
        validUntil,
        status: 'active' as const,
        updatedAt: new Date().toISOString(),
      };
      db.offers.unshift(created);
      store.appendAudit(db, {
        actorId: req.auth!.user.id,
        actorName: req.auth!.user.name,
        actorRole: 'wholesaler',
        tenantId: org.id,
        family: 'procurement',
        action: 'offer_published',
        entityType: 'wholesale_offer',
        entityId: created.id,
        summary: `${org.name} published ${created.medicineName} at ₹${unitPriceInr.toFixed(2)}`,
        outcome: 'success',
      });
      return created;
    });
    res.status(201).json({ offer });
  });

  router.post('/wholesaler/orders/:id/respond', requireAuth(['wholesaler']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;

    const action = sanitizeString(req.body?.action, 20) as 'acknowledge' | 'reject' | 'propose_change';
    const reason = sanitizeString(req.body?.reason, 200);
    const lineChanges = Array.isArray(req.body?.lines) ? req.body.lines : [];

    if (!['acknowledge', 'reject', 'propose_change'].includes(action)) {
      return res.status(400).json({ error: 'Invalid response action.' });
    }
    if (action === 'reject' && !reason) {
      return res.status(400).json({ error: 'Rejection reason is required.' });
    }

    const updated = await store.withTransaction((db) => {
      const po = db.purchaseOrders.find((p) => p.id === req.params.id && p.supplierTenantId === org.id);
      if (!po || !['submitted', 'acknowledged'].includes(po.status)) return null;

      if (action === 'acknowledge') {
        po.status = 'acknowledged';
      } else if (action === 'reject') {
        po.status = 'rejected';
        po.rejectionReason = reason;
      } else {
        po.status = 'change_proposed';
        po.changeNote = reason || 'Price / quantity adjustment proposed by wholesaler';
        for (const ch of lineChanges) {
          const line = po.lines.find((l) => l.id === ch.lineId);
          if (line) {
            if (Number(ch.proposedQty) > 0) line.proposedQty = Number(ch.proposedQty);
            if (Number(ch.proposedUnitPriceInr) > 0) line.proposedUnitPriceInr = Number(ch.proposedUnitPriceInr);
          }
        }
      }
      po.updatedAt = new Date().toISOString();
      store.appendAudit(db, {
        actorId: req.auth!.user.id,
        actorName: req.auth!.user.name,
        actorRole: 'wholesaler',
        tenantId: org.id,
        family: 'procurement',
        action: `po_${action}`,
        entityType: 'purchase_order',
        entityId: po.poNumber,
        summary: `${org.name} ${action} on ${po.poNumber}`,
        outcome: 'success',
        reason: reason || undefined,
      });
      return po;
    });

    if (!updated) return res.status(404).json({ error: 'Submitted PO not found.' });
    res.json({ purchaseOrder: updated });
  });

  // Wholesaler Dispatch (FR-WHO-03: NEVER increases store stock!)
  router.post('/wholesaler/orders/:id/dispatch', requireAuth(['wholesaler']), async (req: AuthenticatedRequest, res) => {
    const org = requireVerifiedOrg(req, res);
    if (!org) return;
    const dispatchLines = Array.isArray(req.body?.lines) ? req.body.lines : [];

    try {
      const po = await store.withTransaction((db) => {
        const target = db.purchaseOrders.find((p) => p.id === req.params.id && p.supplierTenantId === org.id);
        if (!target) throw new Error('NOT_FOUND');
        if (!['acknowledged', 'submitted'].includes(target.status)) throw new Error('INVALID_STATUS');

        for (const dl of dispatchLines) {
          const line = target.lines.find((l) => l.id === dl.lineId);
          if (!line) continue;
          const dQty = Number(dl.dispatchedQty);
          const lot = sanitizeString(dl.dispatchedLot, 40).toUpperCase();
          const exp = sanitizeString(dl.dispatchedExpiry, 20);
          if (!Number.isInteger(dQty) || dQty < 0 || dQty > line.orderedQty - line.receivedQty) {
            throw new Error(`EXCESS_DISPATCH:${line.medicineName}`);
          }
          if (dQty > 0 && (!lot || !exp)) {
            throw new Error(`MISSING_BATCH:${line.medicineName}`);
          }
          line.dispatchedQty = dQty;
          line.dispatchedLot = lot;
          line.dispatchedExpiry = exp;
        }
        target.status = 'dispatched';
        target.updatedAt = new Date().toISOString();

        db.alerts.unshift({
          id: generateId('ALT'),
          tenantId: target.buyerTenantId,
          severity: 'info',
          category: 'po_dispatch',
          title: `${org.name} dispatched · ${target.poNumber}`,
          detail: `${target.lines.length} line items awaiting verified batch & expiry check before stock credit.`,
          referenceId: target.id,
          read: false,
          createdAt: new Date().toISOString(),
        });

        store.appendAudit(db, {
          actorId: req.auth!.user.id,
          actorName: req.auth!.user.name,
          actorRole: 'wholesaler',
          tenantId: org.id,
          family: 'procurement',
          action: 'po_dispatched',
          entityType: 'purchase_order',
          entityId: target.poNumber,
          summary: `${org.name} dispatched ${target.poNumber} (store stock unchanged until verified receipt)`,
          outcome: 'success',
        });
        return target;
      });
      res.json({ purchaseOrder: po });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code.startsWith('EXCESS_DISPATCH:')) {
        return res.status(400).json({ error: `Dispatch quantity cannot exceed approved outstanding quantity for ${code.split(':')[1]}.` });
      }
      if (code.startsWith('MISSING_BATCH:')) {
        return res.status(400).json({ error: `Lot number and expiry date are required for ${code.split(':')[1]}.` });
      }
      return res.status(400).json({ error: 'Dispatch failed.' });
    }
  });

  // =========================================================================
  // 6. PLATFORM ADMIN PORTAL (FR-ADM-01..04, FR-AUTH-07)
  // =========================================================================
  router.get('/admin/overview', requireAuth(['admin']), (req: AuthenticatedRequest, res) => {
    const db = store.getSnapshot();
    const familyFilter = sanitizeString(req.query.family, 40);
    const logs = familyFilter
      ? db.auditLogs.filter((l) => l.family === familyFilter)
      : db.auditLogs;

    res.json({
      stats: {
        verifiedStores: db.organizations.filter((o) => o.type === 'store' && o.status === 'verified').length,
        verifiedWholesalers: db.organizations.filter((o) => o.type === 'wholesaler' && o.status === 'verified').length,
        pendingPartners: db.organizations.filter((o) => o.status === 'pending').length,
        openTickets: db.tickets.filter((t) => t.status !== 'resolved').length,
      },
      organizations: db.organizations,
      tickets: db.tickets,
      auditLogs: logs.slice(0, 120),
    });
  });

  router.post('/admin/partners/:id/decide', requireAuth(['admin']), async (req: AuthenticatedRequest, res) => {
    const orgId = req.params.id;
    const decision = sanitizeString(req.body?.decision, 20) as 'verified' | 'rejected' | 'suspended';
    const reason = sanitizeString(req.body?.reason, 200);

    if (!['verified', 'rejected', 'suspended'].includes(decision)) {
      return res.status(400).json({ error: 'Invalid partner decision.' });
    }
    if ((decision === 'rejected' || decision === 'suspended') && !reason) {
      return res.status(400).json({ error: 'Reason is required when rejecting or suspending a partner.' });
    }

    const updated = await store.withTransaction((db) => {
      const org = db.organizations.find((o) => o.id === orgId);
      if (!org) return null;
      org.status = decision;
      org.documentVerified = decision === 'verified';
      org.rejectionReason = decision === 'verified' ? undefined : reason;
      org.updatedAt = new Date().toISOString();

      store.appendAudit(db, {
        actorId: req.auth!.user.id,
        actorName: req.auth!.user.name,
        actorRole: 'admin',
        tenantId: org.id,
        family: 'partner_eligibility',
        action: `partner_${decision}`,
        entityType: 'organization',
        entityId: org.id,
        summary: `Partner ${org.name} (${org.drugLicenseNumber}) marked ${decision}`,
        outcome: 'success',
        reason: reason || 'License & eligibility evidence verified',
      });
      return org;
    });

    if (!updated) return res.status(404).json({ error: 'Organization not found.' });
    res.json({ organization: updated });
  });

  router.post('/admin/licenses/record', requireAuth(['admin']), async (req: AuthenticatedRequest, res) => {
    const orgId = sanitizeString(req.body?.organizationId, 64);
    const paymentRef = sanitizeString(req.body?.paymentReference, 64).toUpperCase();
    const amountInr = Number(req.body?.amountInr || 4500);

    if (!orgId || !paymentRef || amountInr <= 0) {
      return res.status(400).json({ error: 'Store, unique payment reference, and positive amount are required.' });
    }

    try {
      const org = await store.withTransaction((db) => {
        const dupRef = db.organizations.find((o) => o.licensePaymentRef === paymentRef);
        if (dupRef) throw new Error('DUPLICATE_REF');
        const target = db.organizations.find((o) => o.id === orgId && o.type === 'store');
        if (!target) throw new Error('NOT_FOUND');

        target.licenseStatus = 'paid';
        target.licenseAmountInr = amountInr;
        target.licensePaymentRef = paymentRef;
        target.updatedAt = new Date().toISOString();

        store.appendAudit(db, {
          actorId: req.auth!.user.id,
          actorName: req.auth!.user.name,
          actorRole: 'admin',
          tenantId: target.id,
          family: 'license_finance',
          action: 'license_recorded',
          entityType: 'license',
          entityId: paymentRef,
          summary: `Recorded one-time store license ₹${amountInr} for ${target.name} (Ref ${paymentRef})`,
          outcome: 'success',
        });
        return target;
      });
      res.json({ organization: org });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'DUPLICATE_REF') return res.status(409).json({ error: 'Duplicate payment reference rejected.' });
      return res.status(404).json({ error: 'Store not found.' });
    }
  });

  router.patch('/admin/tickets/:id', requireAuth(['admin']), async (req: AuthenticatedRequest, res) => {
    const status = sanitizeString(req.body?.status, 20) as 'assigned' | 'resolved' | 'escalated';
    const resolutionNote = sanitizeString(req.body?.resolutionNote, 200);
    if (!['assigned', 'resolved', 'escalated'].includes(status)) {
      return res.status(400).json({ error: 'Invalid ticket status.' });
    }

    const updated = await store.withTransaction((db) => {
      const tkt = db.tickets.find((t) => t.id === req.params.id);
      if (!tkt) return null;
      tkt.status = status;
      tkt.assignedTo = req.auth!.user.name;
      if (resolutionNote) tkt.resolutionNote = resolutionNote;
      tkt.updatedAt = new Date().toISOString();

      store.appendAudit(db, {
        actorId: req.auth!.user.id,
        actorName: req.auth!.user.name,
        actorRole: 'admin',
        tenantId: tkt.tenantId,
        family: 'data_config',
        action: `ticket_${status}`,
        entityType: 'support_ticket',
        entityId: tkt.ticketCode,
        summary: `Ticket ${tkt.ticketCode} marked ${status}`,
        outcome: 'success',
        reason: resolutionNote || undefined,
      });
      return tkt;
    });
    if (!updated) return res.status(404).json({ error: 'Ticket not found.' });
    res.json({ ticket: updated });
  });

  // =========================================================================
  // 7. ALERTS & SUPPORT TICKETS (All Authenticated Roles)
  // =========================================================================
  router.get('/alerts', requireAuth(), (req: AuthenticatedRequest, res) => {
    const user = req.auth!.user;
    const db = store.getSnapshot();
    const alerts = db.alerts.filter((a) => a.tenantId === user.tenantId || a.userId === user.id);
    const tickets =
      user.role === 'admin'
        ? db.tickets
        : user.role === 'patient'
        ? db.tickets.filter((t) => t.creatorId === user.id)
        : db.tickets.filter((t) => t.tenantId === user.tenantId || t.creatorId === user.id);
    res.json({ alerts, tickets });
  });

  router.post('/alerts/:id/read', requireAuth(), async (req: AuthenticatedRequest, res) => {
    const user = req.auth!.user;
    await store.withTransaction((db) => {
      const alert = db.alerts.find(
        (a) => a.id === req.params.id && (a.tenantId === user.tenantId || a.userId === user.id)
      );
      if (alert) alert.read = true;
    });
    res.json({ ok: true });
  });

  router.post('/tickets', requireAuth(), async (req: AuthenticatedRequest, res) => {
    const user = req.auth!.user;
    const category = sanitizeString(req.body?.category, 80);
    const referenceId = sanitizeString(req.body?.referenceId, 64) || 'GENERAL';
    const summary = sanitizeString(req.body?.summary, 240);

    if (!category || !summary) {
      return res.status(400).json({ error: 'Category and issue summary are required.' });
    }

    const ticket = await store.withTransaction((db) => {
      const code = `TKT-${db.counters.tktSeq++}`;
      const created = {
        id: code,
        ticketCode: code,
        creatorId: user.id,
        creatorName: user.name,
        creatorRole: user.role,
        tenantId: user.tenantId,
        category,
        referenceId,
        summary,
        status: 'open' as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      db.tickets.unshift(created);
      store.appendAudit(db, {
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        tenantId: user.tenantId,
        family: 'data_config',
        action: 'support_ticket_created',
        entityType: 'support_ticket',
        entityId: code,
        summary: `Support ticket ${code} opened (${category})`,
        outcome: 'success',
      });
      return created;
    });
    res.status(201).json({ ticket });
  });

  return router;
}
