import type {
  AuditEvent,
  Organization,
  SupportTicket,
  UserRecord,
  UserRole,
} from '../../src/types';
import { withDbTransaction } from '../config/database';
import {
  AuditEventModel,
  OrganizationModel,
  SessionModel,
  SupportTicketModel,
  UserModel,
} from '../models';
import { appendAuditEvent, toSafeUser } from '../repositories/base';
import { badRequest, conflict, notFound } from '../utils/AppError';
import { sanitizeString } from '../utils/inventory';

export async function getAdminOverview(familyFilter?: string) {
  const family = sanitizeString(familyFilter, 40);
  const auditQuery = family ? { family } : {};

  const [organizations, tickets, auditLogs] = await Promise.all([
    OrganizationModel.find({}).lean<Organization[]>(),
    SupportTicketModel.find({}).sort({ createdAt: -1 }).lean<SupportTicket[]>(),
    AuditEventModel.find(auditQuery).sort({ timestamp: -1 }).limit(120).lean<AuditEvent[]>(),
  ]);

  return {
    stats: {
      verifiedStores: organizations.filter((o) => o.type === 'store' && o.status === 'verified').length,
      verifiedWholesalers: organizations.filter(
        (o) => o.type === 'wholesaler' && o.status === 'verified'
      ).length,
      pendingPartners: organizations.filter((o) => o.status === 'pending').length,
      openTickets: tickets.filter((t) => t.status !== 'resolved').length,
    },
    organizations,
    tickets,
    auditLogs,
  };
}

export async function decidePartnerStatus(
  actor: UserRecord,
  orgId: string,
  input: { decision: 'verified' | 'rejected' | 'suspended'; reason?: string },
  correlationId?: string
): Promise<Organization> {
  return withDbTransaction(async (session) => {
    const org = await OrganizationModel.findOne({ id: orgId }).session(session);
    if (!org) throw notFound('Organization not found.');

    org.status = input.decision;
    org.documentVerified = input.decision === 'verified';
    org.rejectionReason = input.decision === 'verified' ? undefined : input.reason;
    org.updatedAt = new Date().toISOString();
    await org.save({ session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: 'admin',
        tenantId: org.id,
        family: 'partner_eligibility',
        action: `partner_${input.decision}`,
        entityType: 'organization',
        entityId: org.id,
        summary: `Partner ${org.name} (${org.drugLicenseNumber}) marked ${input.decision}`,
        outcome: 'success',
        reason: input.reason || 'License & eligibility evidence verified',
        correlationId,
      },
      session
    );

    return org.toObject() as Organization;
  });
}

export async function recordStoreLicensePayment(
  actor: UserRecord,
  input: { organizationId: string; paymentReference: string; amountInr: number },
  correlationId?: string
): Promise<Organization> {
  const paymentRef = input.paymentReference.trim().toUpperCase();

  return withDbTransaction(async (session) => {
    const dupRef = await OrganizationModel.findOne({ licensePaymentRef: paymentRef })
      .session(session)
      .lean();
    if (dupRef) throw conflict('Duplicate payment reference rejected.');

    const target = await OrganizationModel.findOne({
      id: input.organizationId,
      type: 'store',
    }).session(session);
    if (!target) throw notFound('Store not found.');

    target.licenseStatus = 'paid';
    target.licenseAmountInr = input.amountInr;
    target.licensePaymentRef = paymentRef;
    target.updatedAt = new Date().toISOString();
    await target.save({ session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: 'admin',
        tenantId: target.id,
        family: 'license_finance',
        action: 'license_recorded',
        entityType: 'license',
        entityId: paymentRef,
        summary: `Recorded one-time store license ₹${input.amountInr} for ${target.name} (Ref ${paymentRef})`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    return target.toObject() as Organization;
  });
}

export async function updateSupportTicket(
  actor: UserRecord,
  ticketId: string,
  input: { status: 'assigned' | 'resolved' | 'escalated'; resolutionNote?: string },
  correlationId?: string
): Promise<SupportTicket> {
  return withDbTransaction(async (session) => {
    const tkt = await SupportTicketModel.findOne({ id: ticketId }).session(session);
    if (!tkt) throw notFound('Ticket not found.');

    tkt.status = input.status;
    tkt.assignedTo = actor.name;
    if (input.resolutionNote) tkt.resolutionNote = input.resolutionNote;
    tkt.updatedAt = new Date().toISOString();
    await tkt.save({ session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: 'admin',
        tenantId: tkt.tenantId,
        family: 'data_config',
        action: `ticket_${input.status}`,
        entityType: 'support_ticket',
        entityId: tkt.ticketCode,
        summary: `Ticket ${tkt.ticketCode} marked ${input.status}`,
        outcome: 'success',
        reason: input.resolutionNote || undefined,
        correlationId,
      },
      session
    );

    return tkt.toObject() as SupportTicket;
  });
}

export async function adminUpdateUser(
  actor: UserRecord,
  targetUserId: string,
  input: {
    isActive?: boolean;
    role?: Exclude<UserRole, 'admin'>;
    rxAuthorized?: boolean;
    reason: string;
  },
  correlationId?: string
) {
  if (targetUserId === actor.id) {
    throw badRequest('Administrators cannot modify their own privileges or active status.');
  }

  return withDbTransaction(async (session) => {
    const target = await UserModel.findOne({ id: targetUserId }).session(session);
    if (!target) throw notFound('User not found.');
    if (target.role === 'admin') {
      throw badRequest('Cannot alter another administrator account via this endpoint.');
    }

    if (input.isActive !== undefined) {
      target.isActive = input.isActive;
      if (!target.isActive) {
        await SessionModel.deleteMany({ userId: target.id }, { session });
      }
    }
    if (input.role !== undefined) {
      target.role = input.role;
      await SessionModel.deleteMany({ userId: target.id }, { session });
    }
    if (input.rxAuthorized !== undefined) {
      target.rxAuthorized = input.rxAuthorized;
    }
    await target.save({ session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: 'admin',
        tenantId: target.tenantId,
        family: 'identity_access',
        action: 'admin_user_updated',
        entityType: 'user',
        entityId: target.id,
        summary: `Admin updated user ${target.name} (active=${target.isActive}, role=${target.role})`,
        outcome: 'success',
        reason: input.reason,
        correlationId,
      },
      session
    );

    return toSafeUser(target.toObject() as UserRecord);
  });
}
