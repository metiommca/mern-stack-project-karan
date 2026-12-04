import type {
  Organization,
  PrescriptionSubmission,
  Reservation,
  UserRecord,
} from '../../src/types';
import { withDbTransaction } from '../config/database';
import {
  AlertNotificationModel,
  BatchStockModel,
  PrescriptionModel,
  ReservationModel,
  StockMovementModel,
} from '../models';
import { appendAuditEvent } from '../repositories/base';
import { badRequest, conflict, notFound } from '../utils/AppError';
import { generateId } from '../utils/crypto';
import { computeBatchStatus, getAvailableQty } from '../utils/inventory';

export async function getStoreRxQueue(tenantId: string, actor: UserRecord, correlationId?: string) {
  const rsvs = await ReservationModel.find({ tenantId, rxRequired: true })
    .sort({ createdAt: -1 })
    .lean<Reservation[]>();

  const rxIds = rsvs.map((r) => r.prescriptionId).filter((id): id is string => Boolean(id));
  const rxDocs =
    rxIds.length > 0
      ? await PrescriptionModel.find({ id: { $in: rxIds }, tenantId }).lean<PrescriptionSubmission[]>()
      : [];
  const rxMap = new Map(rxDocs.map((p) => [p.id, p]));

  const queue = rsvs.map((r) => ({
    reservation: r,
    prescription: r.prescriptionId ? rxMap.get(r.prescriptionId) || null : null,
  }));

  await appendAuditEvent({
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    tenantId,
    family: 'prescription',
    action: 'rx_queue_accessed',
    entityType: 'prescription',
    entityId: tenantId,
    summary: `Authorized pharmacist ${actor.name} accessed store Rx queue (${queue.length} entries)`,
    outcome: 'success',
    correlationId,
  });

  return queue;
}

export async function decideRxSubmission(
  org: Organization,
  actor: UserRecord,
  rxId: string,
  input: { decision: 'approve' | 'reject' | 'clarify'; permittedQty?: number; reason?: string },
  correlationId?: string
): Promise<{ reservation: Reservation; prescription: PrescriptionSubmission }> {
  return withDbTransaction(async (session) => {
    const rx = await PrescriptionModel.findOne({ id: rxId, tenantId: org.id }).session(session);
    if (!rx) throw notFound('Prescription submission not found.');

    const rsv = await ReservationModel.findOne({
      id: rx.reservationId,
      tenantId: org.id,
    }).session(session);
    if (!rsv) throw notFound('Linked reservation not found.');

    const nowIso = new Date().toISOString();

    if (input.decision === 'approve') {
      if (rx.scanStatus !== 'clean') {
        throw badRequest('File has not passed malware screening.');
      }
      const primaryItem = rsv.items[0];
      const qtyToHold =
        input.permittedQty && Number.isInteger(input.permittedQty) && input.permittedQty > 0
          ? Math.min(input.permittedQty, primaryItem.qty)
          : primaryItem.qty;

      const candidateBatches = await BatchStockModel.find({
        tenantId: org.id,
        medicineId: primaryItem.medicineId,
        physicalQty: { $gt: 0 },
      })
        .sort({ expiryDate: 1 })
        .session(session);

      const chosenBatch = candidateBatches.find((b) => getAvailableQty(b) >= qtyToHold);
      if (!chosenBatch) {
        throw conflict('Insufficient eligible stock to create hold for this reservation.');
      }

      chosenBatch.heldQty += qtyToHold;
      chosenBatch.status = computeBatchStatus(chosenBatch);
      chosenBatch.updatedAt = nowIso;
      await chosenBatch.save({ session });

      primaryItem.qty = qtyToHold;
      primaryItem.allocatedBatchId = chosenBatch.id;
      primaryItem.allocatedLot = chosenBatch.lotNumber;

      rx.status = 'approved';
      rx.permittedQty = qtyToHold;
      rx.decisionReason = input.reason || 'Valid Rx verified';
      rx.reviewerId = actor.id;
      rx.reviewerName = actor.name;
      rx.reviewerRegNo = actor.registrationNumber;
      rx.reviewedAt = nowIso;
      await rx.save({ session });

      rsv.status = 'confirmed';
      rsv.holdExpiresAt = new Date(
        Date.now() + org.reservationHoldMinutes * 60_000
      ).toISOString();
      rsv.updatedAt = nowIso;
      await rsv.save({ session });

      const movId = generateId('MOV');
      await StockMovementModel.create(
        [
          {
            _id: movId,
            id: movId,
            tenantId: org.id,
            medicineId: primaryItem.medicineId,
            medicineName: primaryItem.medicineName,
            batchId: chosenBatch.id,
            lotNumber: chosenBatch.lotNumber,
            type: 'RESERVATION_HOLD',
            delta: -qtyToHold,
            physicalAfter: chosenBatch.physicalQty,
            referenceId: rsv.refCode,
            reason: `Rx approved by ${actor.name}; 2h pickup hold created`,
            actorId: actor.id,
            actorName: actor.name,
            createdAt: nowIso,
          },
        ],
        { session }
      );

      const alertId = generateId('ALT');
      await AlertNotificationModel.create(
        [
          {
            _id: alertId,
            id: alertId,
            tenantId: null,
            userId: rsv.patientId,
            severity: 'info',
            category: 'reservation',
            title: `Hold confirmed · ${rsv.refCode}`,
            detail: `${org.name} confirmed ${qtyToHold} strip(s) of ${primaryItem.medicineName}. Pick up within 2 hours.`,
            referenceId: rsv.refCode,
            read: false,
            createdAt: nowIso,
          },
        ],
        { session }
      );

      await appendAuditEvent(
        {
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          tenantId: org.id,
          family: 'prescription',
          action: 'rx_approved',
          entityType: 'reservation',
          entityId: rsv.refCode,
          summary: `rx_approved (${rsv.refCode} · limit ${qtyToHold} · file masked)`,
          outcome: 'success',
          reason: rx.decisionReason,
          correlationId,
        },
        session
      );
    } else {
      rx.status = input.decision === 'reject' ? 'rejected' : 'clarification_requested';
      rx.decisionReason = input.reason;
      rx.reviewerId = actor.id;
      rx.reviewerName = actor.name;
      rx.reviewedAt = nowIso;
      await rx.save({ session });

      rsv.status = input.decision === 'reject' ? 'rejected' : 'awaiting_rx';
      rsv.rejectionReason = input.reason;
      rsv.updatedAt = nowIso;
      await rsv.save({ session });

      await appendAuditEvent(
        {
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          tenantId: org.id,
          family: 'prescription',
          action: input.decision === 'reject' ? 'rx_rejected' : 'rx_clarification_requested',
          entityType: 'reservation',
          entityId: rsv.refCode,
          summary: `rx_${input.decision} (${rsv.refCode} · file masked)`,
          outcome: 'success',
          reason: input.reason,
          correlationId,
        },
        session
      );
    }

    return {
      reservation: rsv.toObject() as Reservation,
      prescription: rx.toObject() as PrescriptionSubmission,
    };
  });
}
