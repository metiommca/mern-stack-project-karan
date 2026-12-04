import { withDbTransaction } from '../config/database';
import { logger } from '../config/logger';
import { BatchStockModel, OutboxJobModel, ReservationModel, StockMovementModel } from '../models';
import { appendAuditEvent } from '../repositories/base';
import { generateId } from '../utils/crypto';
import { computeBatchStatus } from '../utils/inventory';

/**
 * Atomically releases active holds on confirmed reservations whose pickup deadline passed.
 */
export async function expireStaleHolds(): Promise<number> {
  const nowIso = new Date().toISOString();
  const candidates = await ReservationModel.find({
    status: 'confirmed',
    holdExpiresAt: { $lte: nowIso },
  })
    .select('id')
    .lean();

  if (candidates.length === 0) return 0;

  let releasedCount = 0;
  for (const cand of candidates) {
    const didRelease = await withDbTransaction(async (session) => {
      // Conditional claim inside transaction prevents duplicate release under concurrency
      const rsv = await ReservationModel.findOneAndUpdate(
        { id: cand.id, status: 'confirmed', holdExpiresAt: { $lte: nowIso } },
        { $set: { status: 'expired', updatedAt: new Date().toISOString() } },
        { returnDocument: 'after', session }
      );
      if (!rsv) return false;

      for (const item of rsv.items) {
        if (!item.allocatedBatchId) continue;
        const batch = await BatchStockModel.findOne({
          id: item.allocatedBatchId,
          tenantId: rsv.tenantId,
        }).session(session);

        if (batch && batch.heldQty >= item.qty) {
          batch.heldQty -= item.qty;
          batch.status = computeBatchStatus(batch);
          batch.updatedAt = new Date().toISOString();
          await batch.save({ session });

          const movId = generateId('MOV');
          await StockMovementModel.create(
            [
              {
                _id: movId,
                id: movId,
                tenantId: rsv.tenantId,
                medicineId: item.medicineId,
                medicineName: item.medicineName,
                batchId: batch.id,
                lotNumber: batch.lotNumber,
                type: 'RESERVATION_RELEASE',
                delta: item.qty,
                physicalAfter: batch.physicalQty,
                referenceId: rsv.refCode,
                reason: 'Hold window expired automatically (2h limit)',
                actorId: 'SYSTEM',
                actorName: 'Expiry Worker',
                createdAt: new Date().toISOString(),
              },
            ],
            { session }
          );
        }
      }

      await appendAuditEvent(
        {
          actorId: 'SYSTEM',
          actorName: 'Expiry Worker',
          actorRole: 'system',
          tenantId: rsv.tenantId,
          family: 'reservation',
          action: 'reservation_expired',
          entityType: 'reservation',
          entityId: rsv.refCode,
          summary: `reservation_expired (${rsv.refCode} · hold released)`,
          outcome: 'success',
        },
        session
      );

      return true;
    });

    if (didRelease) releasedCount += 1;
  }

  return releasedCount;
}

/**
 * Claims and processes leased jobs from the durable MongoDB outbox_jobs collection.
 */
export async function processPendingOutboxJobs(workerId: string, limit = 10): Promise<number> {
  let processed = 0;
  for (let i = 0; i < limit; i++) {
    const now = new Date();
    const leaseUntil = new Date(now.getTime() + 60_000);

    const job = await OutboxJobModel.findOneAndUpdate(
      {
        $or: [
          { status: 'pending', nextRunAt: { $lte: now } },
          { status: 'leased', leaseExpiresAt: { $lte: now } },
        ],
      },
      {
        $set: {
          status: 'leased',
          leaseOwner: workerId,
          leaseExpiresAt: leaseUntil,
        },
        $inc: { attempts: 1 },
      },
      { sort: { nextRunAt: 1 }, returnDocument: 'after' }
    );

    if (!job) break;

    try {
      if (job.eventType === 'hold.expire_sweep') {
        await expireStaleHolds();
      } else {
        // Structured dispatch hook for async notifications / analytics events
        logger.debug('Processed outbox event', {
          jobId: job.id,
          eventType: job.eventType,
          tenantId: job.tenantId,
        });
      }
      job.status = 'completed';
      job.leaseExpiresAt = undefined;
      await job.save();
      processed += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      job.lastError = msg;
      job.leaseExpiresAt = undefined;
      if (job.attempts >= job.maxAttempts) {
        job.status = 'dead';
        logger.error('Outbox job moved to dead-letter state', {
          jobId: job.id,
          eventType: job.eventType,
          tenantId: job.tenantId,
          attempts: job.attempts,
          error: msg,
        });
      } else {
        const backoffMs = Math.min(300_000, 2 ** job.attempts * 1000);
        job.status = 'pending';
        job.nextRunAt = new Date(Date.now() + backoffMs);
      }
      await job.save();
    }
  }
  return processed;
}
