import type { AlertNotification, SupportTicket, UserRecord } from '../../src/types';
import { withDbTransaction } from '../config/database';
import { AlertNotificationModel, SupportTicketModel } from '../models';
import { appendAuditEvent, nextSequence } from '../repositories/base';

export async function listUserAlertsAndTickets(user: UserRecord) {
  const alertsQuery = {
    $or: [
      ...(user.tenantId ? [{ tenantId: user.tenantId }] : []),
      { userId: user.id },
    ],
  };

  const ticketsQuery =
    user.role === 'admin'
      ? {}
      : user.role === 'patient'
      ? { creatorId: user.id }
      : {
          $or: [
            ...(user.tenantId ? [{ tenantId: user.tenantId }] : []),
            { creatorId: user.id },
          ],
        };

  const [alerts, tickets] = await Promise.all([
    AlertNotificationModel.find(alertsQuery).sort({ createdAt: -1 }).lean<AlertNotification[]>(),
    SupportTicketModel.find(ticketsQuery).sort({ createdAt: -1 }).lean<SupportTicket[]>(),
  ]);

  return { alerts, tickets };
}

export async function markAlertRead(user: UserRecord, alertId: string): Promise<void> {
  await AlertNotificationModel.updateOne(
    {
      id: alertId,
      $or: [
        ...(user.tenantId ? [{ tenantId: user.tenantId }] : []),
        { userId: user.id },
      ],
    },
    { $set: { read: true } }
  );
}

export async function createSupportTicket(
  user: UserRecord,
  input: { category: string; referenceId?: string; summary: string },
  correlationId?: string
): Promise<SupportTicket> {
  return withDbTransaction(async (session) => {
    const seq = await nextSequence('tktSeq', session);
    const code = `TKT-${seq}`;
    const nowIso = new Date().toISOString();

    const created: SupportTicket = {
      id: code,
      ticketCode: code,
      creatorId: user.id,
      creatorName: user.name,
      creatorRole: user.role,
      tenantId: user.tenantId,
      category: input.category,
      referenceId: input.referenceId || 'GENERAL',
      summary: input.summary,
      status: 'open',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await SupportTicketModel.create([{ _id: code, ...created }], { session });

    await appendAuditEvent(
      {
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        tenantId: user.tenantId,
        family: 'data_config',
        action: 'support_ticket_created',
        entityType: 'support_ticket',
        entityId: code,
        summary: `Support ticket ${code} opened (${input.category})`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    return created;
  });
}
