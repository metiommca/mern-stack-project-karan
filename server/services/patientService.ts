import type {
  MedicineMaster,
  Organization,
  PrescriptionSubmission,
  Reservation,
  UserRecord,
} from '../../src/types';
import { withDbTransaction } from '../config/database';
import { validateAndScanPrivateDocument } from '../integrations/storage';
import {
  AlertNotificationModel,
  BatchStockModel,
  MedicineMasterModel,
  OrganizationModel,
  PrescriptionModel,
  ReservationModel,
  StockMovementModel,
} from '../models';
import { appendAuditEvent, nextSequence } from '../repositories/base';
import { badRequest, conflict, notFound } from '../utils/AppError';
import { generateId } from '../utils/crypto';
import { computeBatchStatus, getAvailableQty, sanitizeString } from '../utils/inventory';
import { expireStaleHolds } from './outboxService';

export async function listPatientReservations(patientId: string) {
  await expireStaleHolds();

  const reservations = await ReservationModel.find({ patientId })
    .sort({ createdAt: -1 })
    .lean<Reservation[]>();

  const rxIds = reservations
    .map((r) => r.prescriptionId)
    .filter((id): id is string => Boolean(id));
  const rxDocs =
    rxIds.length > 0
      ? await PrescriptionModel.find({ id: { $in: rxIds }, patientId }).lean<
          PrescriptionSubmission[]
        >()
      : [];
  const rxMap = new Map(rxDocs.map((p) => [p.id, p]));

  return reservations.map((r) => ({
    ...r,
    prescription: r.prescriptionId ? rxMap.get(r.prescriptionId) || null : null,
  }));
}

export async function createPatientReservation(
  actor: UserRecord,
  input: {
    storeId: string;
    medicineId: string;
    qty: number;
    prescription?: {
      fileName?: string;
      mimeType?: string;
      fileSizeBytes?: number;
      doctorSummary?: string;
      fileContentPreview?: string;
    };
  },
  correlationId?: string
): Promise<Reservation> {
  return withDbTransaction(async (session) => {
    const org = await OrganizationModel.findOne({
      id: input.storeId,
      type: 'store',
      status: 'verified',
    })
      .session(session)
      .lean<Organization>();
    if (!org) throw badRequest('Selected store is not verified.');

    const med = await MedicineMasterModel.findOne({
      id: input.medicineId,
      tenantId: org.id,
      isActive: true,
    })
      .session(session)
      .lean<MedicineMaster>();
    if (!med) throw notFound('Medicine not found at selected store.');

    const candidateBatches = await BatchStockModel.find({
      tenantId: org.id,
      medicineId: med.id,
      physicalQty: { $gt: 0 },
    })
      .sort({ expiryDate: 1 })
      .session(session);

    const chosen = candidateBatches.find((b) => getAvailableQty(b) >= input.qty);
    if (!chosen) {
      throw conflict('Selected store no longer has enough eligible stock for this quantity.');
    }

    const rxRequired = med.restriction !== 'OTC';
    let docMeta: ReturnType<typeof validateAndScanPrivateDocument> | null = null;
    if (rxRequired) {
      if (!input.prescription?.fileName) {
        throw badRequest(
          'A valid prescription upload (.pdf, .png, .jpg) is required for this medicine.'
        );
      }
      docMeta = validateAndScanPrivateDocument({
        fileName: input.prescription.fileName,
        mimeType: input.prescription.mimeType,
        fileSizeBytes: input.prescription.fileSizeBytes,
      });
    }

    const seq = await nextSequence('rsvSeq', session);
    const refCode = `RSV-${seq}`;
    const rsvId = refCode;
    const nowIso = new Date().toISOString();
    let prescriptionId: string | undefined;

    if (rxRequired && docMeta && input.prescription) {
      prescriptionId = `RX-${refCode.split('-')[1]}`;
      const rxDoc: PrescriptionSubmission = {
        id: prescriptionId,
        reservationId: rsvId,
        tenantId: org.id,
        patientId: actor.id,
        patientName: actor.name,
        fileName: docMeta.fileName,
        mimeType: docMeta.mimeType,
        fileSizeBytes: docMeta.fileSizeBytes,
        scanStatus: docMeta.scanStatus,
        doctorSummary:
          sanitizeString(input.prescription.doctorSummary, 160) || 'Uploaded patient prescription',
        fileContentPreview:
          sanitizeString(input.prescription.fileContentPreview, 500) ||
          `Rx submitted for ${med.name} (${input.qty} strips). Patient: ${actor.name}.`,
        status: 'pending',
        uploadedAt: nowIso,
      };
      await PrescriptionModel.create([{ _id: prescriptionId, ...rxDoc }], { session });
    } else {
      chosen.heldQty += input.qty;
      chosen.status = computeBatchStatus(chosen);
      chosen.updatedAt = nowIso;
      await chosen.save({ session });

      const movId = generateId('MOV');
      await StockMovementModel.create(
        [
          {
            _id: movId,
            id: movId,
            tenantId: org.id,
            medicineId: med.id,
            medicineName: med.name,
            batchId: chosen.id,
            lotNumber: chosen.lotNumber,
            type: 'RESERVATION_HOLD',
            delta: -input.qty,
            physicalAfter: chosen.physicalQty,
            referenceId: refCode,
            reason: 'OTC reservation hold confirmed automatically',
            actorId: actor.id,
            actorName: actor.name,
            createdAt: nowIso,
          },
        ],
        { session }
      );
    }

    const reservation: Reservation = {
      id: rsvId,
      refCode,
      tenantId: org.id,
      storeName: org.name,
      storeArea: org.area,
      storeAddress: org.address,
      patientId: actor.id,
      patientName: actor.name,
      items: [
        {
          medicineId: med.id,
          medicineName: med.name,
          strength: med.strength,
          packSize: med.packSize,
          qty: input.qty,
          rxRequired,
          allocatedBatchId: rxRequired ? undefined : chosen.id,
          allocatedLot: rxRequired ? undefined : chosen.lotNumber,
          unitPriceInr: med.mrpInr,
        },
      ],
      status: rxRequired ? 'awaiting_rx' : 'confirmed',
      rxRequired,
      prescriptionId,
      holdExpiresAt: rxRequired
        ? undefined
        : new Date(Date.now() + org.reservationHoldMinutes * 60_000).toISOString(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await ReservationModel.create([{ _id: rsvId, ...reservation }], { session });

    if (rxRequired) {
      const alertId = generateId('ALT');
      await AlertNotificationModel.create(
        [
          {
            _id: alertId,
            id: alertId,
            tenantId: org.id,
            severity: 'warning',
            category: 'rx_pending',
            title: `New Rx verification · ${refCode}`,
            detail: `${actor.name} requested ${input.qty} strip(s) of ${med.name}.`,
            referenceId: refCode,
            read: false,
            createdAt: nowIso,
          },
        ],
        { session }
      );
    }

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: 'patient',
        tenantId: org.id,
        family: 'reservation',
        action: rxRequired ? 'reservation_requested_rx' : 'reservation_confirmed_otc',
        entityType: 'reservation',
        entityId: refCode,
        summary: `${refCode} created at ${org.name} (${med.name} × ${input.qty})`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    return reservation;
  });
}

export async function cancelPatientReservation(
  actor: UserRecord,
  reservationId: string,
  correlationId?: string
): Promise<Reservation> {
  return withDbTransaction(async (session) => {
    const rsv = await ReservationModel.findOne({
      id: reservationId,
      patientId: actor.id,
    }).session(session);
    if (!rsv) throw notFound('Reservation not found.');
    if (rsv.status === 'collected') {
      throw conflict('Collected reservations cannot be cancelled.');
    }
    if (['cancelled', 'expired', 'rejected'].includes(rsv.status)) {
      throw conflict('Reservation is already closed.');
    }

    const nowIso = new Date().toISOString();

    if (rsv.status === 'confirmed') {
      for (const item of rsv.items) {
        if (!item.allocatedBatchId) continue;
        const batch = await BatchStockModel.findOne({
          id: item.allocatedBatchId,
          tenantId: rsv.tenantId,
        }).session(session);
        if (batch && batch.heldQty >= item.qty) {
          batch.heldQty -= item.qty;
          batch.status = computeBatchStatus(batch);
          batch.updatedAt = nowIso;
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
                reason: 'Patient cancelled pickup reservation',
                actorId: actor.id,
                actorName: actor.name,
                createdAt: nowIso,
              },
            ],
            { session }
          );
        }
      }
    }

    rsv.status = 'cancelled';
    rsv.updatedAt = nowIso;
    await rsv.save({ session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: 'patient',
        tenantId: rsv.tenantId,
        family: 'reservation',
        action: 'reservation_cancelled',
        entityType: 'reservation',
        entityId: rsv.refCode,
        summary: `${rsv.refCode} cancelled by patient; hold released`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    return rsv.toObject() as Reservation;
  });
}
