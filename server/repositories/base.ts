import type { ClientSession } from 'mongoose';
import type { AuditEvent, UserRecord } from '../../src/types';
import { AuditEventModel, CounterModel, OutboxJobModel } from '../models';
import { generateCorrelationId, generateId } from '../utils/crypto';

export type SafeUser = Omit<UserRecord, 'passwordHash' | 'passwordSalt' | 'createdAt'>;

export function toSafeUser(u: UserRecord): SafeUser {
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

export async function nextSequence(
  key: 'invoiceSeq' | 'poSeq' | 'rsvSeq' | 'tktSeq' | 'adjSeq',
  session?: ClientSession
): Promise<number> {
  const doc = await CounterModel.findOneAndUpdate(
    { key },
    { $inc: { seq: 1 } },
    { returnDocument: 'after', upsert: true, session }
  ).lean();
  return (doc?.seq ?? 1) - 1;
}

export async function appendAuditEvent(
  event: Omit<AuditEvent, 'id' | 'timestamp' | 'correlationId'> & { correlationId?: string },
  session?: ClientSession
): Promise<AuditEvent> {
  const id = generateId('AUD');
  const entry: AuditEvent = {
    id,
    correlationId: event.correlationId || generateCorrelationId(),
    timestamp: new Date().toISOString(),
    ...event,
  };
  await AuditEventModel.create([{ _id: id, ...entry }], session ? { session } : undefined);
  return entry;
}

export async function enqueueOutboxJob(
  params: {
    eventType: string;
    tenantId: string | null;
    payload: Record<string, unknown>;
    dedupeKey?: string;
    nextRunAt?: Date;
  },
  session?: ClientSession
): Promise<void> {
  const id = generateId('JOB');
  if (params.dedupeKey) {
    const existing = await OutboxJobModel.findOne({ dedupeKey: params.dedupeKey }).session(session || null).lean();
    if (existing) return;
  }
  await OutboxJobModel.create(
    [
      {
        id,
        eventType: params.eventType,
        dedupeKey: params.dedupeKey,
        tenantId: params.tenantId,
        payload: params.payload,
        status: 'pending',
        attempts: 0,
        maxAttempts: 5,
        nextRunAt: params.nextRunAt || new Date(),
      },
    ],
    session ? { session } : undefined
  );
}
