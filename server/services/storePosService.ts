import type {
  MedicineMaster,
  Organization,
  PrescriptionSubmission,
  Reservation,
  SaleInvoice,
  SaleLine,
  UserRecord,
} from '../../src/types';
import { withDbTransaction } from '../config/database';
import {
  AlertNotificationModel,
  BatchStockModel,
  MedicineMasterModel,
  PrescriptionModel,
  ReservationModel,
  SaleInvoiceModel,
  StockMovementModel,
} from '../models';
import { appendAuditEvent, enqueueOutboxJob, nextSequence } from '../repositories/base';
import { badRequest, conflict, forbidden, notFound } from '../utils/AppError';
import { generateId } from '../utils/crypto';
import { computeBatchStatus, getAvailableQty, getTodayIsoDate } from '../utils/inventory';

export async function commitPosSale(
  org: Organization,
  actor: UserRecord,
  input: {
    idempotencyKey: string;
    paymentMethod: 'UPI' | 'Cash' | 'Card';
    reservationId?: string;
    rxApprovedNote?: string;
    items: Array<{ medicineId: string; qty: number }>;
  },
  correlationId?: string
): Promise<SaleInvoice> {
  // Fast-path idempotency check before opening write transaction
  const preExisting = await SaleInvoiceModel.findOne({
    tenantId: org.id,
    idempotencyKey: input.idempotencyKey,
  }).lean<SaleInvoice>();
  if (preExisting) return preExisting;

  return withDbTransaction(async (session) => {
    const existing = await SaleInvoiceModel.findOne({
      tenantId: org.id,
      idempotencyKey: input.idempotencyKey,
    })
      .session(session)
      .lean<SaleInvoice>();
    if (existing) return existing;

    const todayStr = getTodayIsoDate();
    let reservation = input.reservationId
      ? await ReservationModel.findOne({
          tenantId: org.id,
          $or: [{ id: input.reservationId }, { refCode: input.reservationId }],
        }).session(session)
      : null;

    if (input.reservationId && !reservation) {
      throw notFound('Reservation not found.');
    }
    if (reservation && reservation.status !== 'confirmed') {
      throw conflict(`Reservation is not in confirmed state (${reservation.status}).`);
    }

    const rxVerification = reservation?.prescriptionId
      ? await PrescriptionModel.findOne({
          id: reservation.prescriptionId,
          tenantId: org.id,
        })
          .session(session)
          .lean<PrescriptionSubmission>()
      : null;

    const saleLines: SaleLine[] = [];
    const seq = await nextSequence('invoiceSeq', session);
    const invNum = `INV-${seq}`;

    for (const reqItem of input.items) {
      const med = await MedicineMasterModel.findOne({
        id: reqItem.medicineId,
        tenantId: org.id,
        isActive: true,
      })
        .session(session)
        .lean<MedicineMaster>();
      if (!med) throw notFound('Medicine not found in store catalogue.');

      if (med.restriction === 'UNDER_REVIEW') {
        throw forbidden(`${med.name} restriction status is under review and blocked from sale.`);
      }
      if (med.restriction === 'RX_REQUIRED') {
        if (reservation) {
          if (rxVerification && rxVerification.status !== 'approved') {
            throw forbidden('Linked prescription has not been approved by an authorized pharmacist.');
          }
          if (rxVerification?.permittedQty !== undefined && reqItem.qty > rxVerification.permittedQty) {
            throw badRequest('Cart quantity exceeds pharmacist-permitted prescription limit.');
          }
        } else if (!actor.rxAuthorized && !input.rxApprovedNote) {
          throw forbidden(
            `Pharmacist Rx verification required before dispensing ${med.name}. Select an authorized pharmacist approval or verified reservation.`
          );
        }
      }

      let remainingToAllocate = reqItem.qty;

      if (reservation) {
        const resItem = reservation.items.find(
          (ri: { medicineId: string }) => ri.medicineId === med.id
        );
        if (resItem?.allocatedBatchId) {
          const heldBatch = await BatchStockModel.findOne({
            id: resItem.allocatedBatchId,
            tenantId: org.id,
          }).session(session);

          if (heldBatch && heldBatch.expiryDate >= todayStr && heldBatch.status !== 'quarantined') {
            const takeFromHold = Math.min(remainingToAllocate, heldBatch.heldQty, resItem.qty);
            if (takeFromHold > 0) {
              heldBatch.heldQty -= takeFromHold;
              heldBatch.physicalQty -= takeFromHold;
              heldBatch.status = computeBatchStatus(heldBatch);
              heldBatch.updatedAt = new Date().toISOString();
              await heldBatch.save({ session });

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

              const movId = generateId('MOV');
              await StockMovementModel.create(
                [
                  {
                    _id: movId,
                    id: movId,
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
                  },
                ],
                { session }
              );
            }
          }
        }
      }

      if (remainingToAllocate > 0) {
        const candidateBatches = await BatchStockModel.find({
          tenantId: org.id,
          medicineId: med.id,
          physicalQty: { $gt: 0 },
        })
          .sort({ expiryDate: 1 }) // FEFO: earliest expiry first
          .session(session);

        const eligibleBatches = candidateBatches.filter((b) => getAvailableQty(b) > 0);
        const totalAvail = eligibleBatches.reduce((s, b) => s + getAvailableQty(b), 0);

        if (totalAvail < remainingToAllocate) {
          throw conflict(`Insufficient eligible FEFO stock for ${med.name} (${totalAvail} available).`);
        }

        for (const batch of eligibleBatches) {
          if (remainingToAllocate <= 0) break;
          const avail = getAvailableQty(batch);
          const take = Math.min(avail, remainingToAllocate);
          if (take <= 0) continue;

          batch.physicalQty -= take;
          batch.status = computeBatchStatus(batch);
          batch.updatedAt = new Date().toISOString();
          await batch.save({ session });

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

          const movId = generateId('MOV');
          await StockMovementModel.create(
            [
              {
                _id: movId,
                id: movId,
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
              },
            ],
            { session }
          );
        }
      }

      // Check low-stock alert threshold crossing (FR-INV-06)
      const postBatches = await BatchStockModel.find({
        tenantId: org.id,
        medicineId: med.id,
      }).session(session);
      const postAvailable = postBatches.reduce((s, b) => s + getAvailableQty(b), 0);

      if (postAvailable < med.minStockThreshold) {
        const hasActiveAlert = await AlertNotificationModel.exists({
          tenantId: org.id,
          category: 'low_stock',
          referenceId: med.id,
          read: false,
        }).session(session);
        if (!hasActiveAlert) {
          const alertId = generateId('ALT');
          await AlertNotificationModel.create(
            [
              {
                _id: alertId,
                id: alertId,
                tenantId: org.id,
                severity: 'error',
                category: 'low_stock',
                title: `Low stock · ${med.name}`,
                detail: `${postAvailable} strips left vs threshold ${med.minStockThreshold}.`,
                referenceId: med.id,
                read: false,
                createdAt: new Date().toISOString(),
              },
            ],
            { session }
          );
        }
      }
    }

    const totalInr = Number(saleLines.reduce((s, l) => s + l.lineTotalInr, 0).toFixed(2));
    const gstIncludedInr = Number((totalInr - totalInr / 1.12).toFixed(2));
    const invoiceId = generateId('SALE');
    const nowIso = new Date().toISOString();

    const createdInvoice: SaleInvoice = {
      id: invoiceId,
      invoiceNumber: invNum,
      tenantId: org.id,
      storeName: org.name,
      storeAddress: org.address,
      drugLicenseNumber: org.drugLicenseNumber,
      idempotencyKey: input.idempotencyKey,
      lines: saleLines,
      subtotalInr: totalInr,
      gstIncludedInr,
      totalInr,
      paymentMethod: input.paymentMethod,
      status: 'committed',
      reservationId: reservation?.id,
      rxVerificationId: rxVerification?.id,
      rxApprovedByName:
        rxVerification?.reviewerName ||
        (saleLines.some((l) => l.rxRequired)
          ? actor.rxAuthorized
            ? actor.name
            : input.rxApprovedNote
          : undefined),
      staffId: actor.id,
      staffName: actor.name,
      createdAt: nowIso,
    };

    await SaleInvoiceModel.create([{ _id: invoiceId, ...createdInvoice }], { session });

    if (reservation) {
      reservation.status = 'collected';
      reservation.invoiceId = createdInvoice.id;
      reservation.updatedAt = nowIso;
      await reservation.save({ session });

      await appendAuditEvent(
        {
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
          correlationId,
        },
        session
      );
    }

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        tenantId: org.id,
        family: 'sale_reversal',
        action: 'sale_committed',
        entityType: 'invoice',
        entityId: invNum,
        summary: `Sale ${invNum} committed (₹${totalInr.toFixed(2)} via ${input.paymentMethod})`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    await enqueueOutboxJob(
      {
        eventType: 'sale.committed',
        dedupeKey: `sale_committed:${org.id}:${invNum}`,
        tenantId: org.id,
        payload: { invoiceNumber: invNum, totalInr },
      },
      session
    );

    return createdInvoice;
  });
}

export async function listStoreInvoices(tenantId: string) {
  return SaleInvoiceModel.find({ tenantId }).sort({ createdAt: -1 }).lean<SaleInvoice[]>();
}

export async function getStoreInvoiceByIdOrKey(
  tenantId: string,
  opts: { id?: string; idempotencyKey?: string }
): Promise<SaleInvoice> {
  const filter = opts.idempotencyKey
    ? { tenantId, idempotencyKey: opts.idempotencyKey }
    : { tenantId, $or: [{ id: opts.id }, { invoiceNumber: opts.id }] };

  const inv = await SaleInvoiceModel.findOne(filter).lean<SaleInvoice>();
  if (!inv) throw notFound('Invoice not found.');
  return inv;
}

export async function reverseStoreInvoice(
  org: Organization,
  actor: UserRecord,
  invoiceId: string,
  reason: string,
  correlationId?: string
): Promise<SaleInvoice> {
  return withDbTransaction(async (session) => {
    const inv = await SaleInvoiceModel.findOne({
      tenantId: org.id,
      $or: [{ id: invoiceId }, { invoiceNumber: invoiceId }],
    }).session(session);
    if (!inv) throw notFound('Invoice not found.');
    if (inv.status === 'reversed') throw conflict('Invoice has already been reversed.');

    const nowIso = new Date().toISOString();
    inv.status = 'reversed';
    inv.reversalReason = reason;
    inv.reversedAt = nowIso;
    inv.reversedByName = actor.name;
    await inv.save({ session });

    for (const line of inv.lines) {
      const batch = await BatchStockModel.findOne({
        id: line.batchId,
        tenantId: org.id,
      }).session(session);

      if (batch) {
        batch.physicalQty += line.qty;
        batch.quarantinedQty += line.qty;
        batch.quarantineReason = `Returned from ${inv.invoiceNumber}: ${reason}`;
        batch.status = 'quarantined';
        batch.updatedAt = nowIso;
        await batch.save({ session });
      }

      const movId = generateId('MOV');
      await StockMovementModel.create(
        [
          {
            _id: movId,
            id: movId,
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
            actorId: actor.id,
            actorName: actor.name,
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
        actorRole: actor.role,
        tenantId: org.id,
        family: 'sale_reversal',
        action: 'sale_reversed',
        entityType: 'invoice',
        entityId: inv.invoiceNumber,
        summary: `Compensating reversal recorded for ${inv.invoiceNumber} (₹${inv.totalInr.toFixed(2)}; stock quarantined)`,
        outcome: 'success',
        reason,
        correlationId,
      },
      session
    );

    return inv.toObject() as SaleInvoice;
  });
}
