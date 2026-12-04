import type {
  BatchStock,
  MedicineMaster,
  Organization,
  PoLine,
  PurchaseOrder,
  UserRecord,
  WholesaleOffer,
} from '../../src/types';
import { withDbTransaction } from '../config/database';
import {
  AlertNotificationModel,
  BatchStockModel,
  MedicineMasterModel,
  OrganizationModel,
  PurchaseOrderModel,
  StockMovementModel,
  WholesaleOfferModel,
} from '../models';
import { appendAuditEvent, enqueueOutboxJob, nextSequence } from '../repositories/base';
import { badRequest, conflict, notFound } from '../utils/AppError';
import { generateId } from '../utils/crypto';
import { computeBatchStatus, getAvailableQty, getTodayIsoDate, sanitizeString } from '../utils/inventory';

export async function getStoreProcurement(tenantId: string) {
  const [verifiedWholesalers, allOffers, purchaseOrders] = await Promise.all([
    OrganizationModel.find({ type: 'wholesaler', status: 'verified' }).select('id').lean(),
    WholesaleOfferModel.find({}).lean<WholesaleOffer[]>(),
    PurchaseOrderModel.find({ buyerTenantId: tenantId }).sort({ createdAt: -1 }).lean<PurchaseOrder[]>(),
  ]);

  const verifiedIds = new Set(verifiedWholesalers.map((w) => w.id));
  const todayStr = getTodayIsoDate();

  const offers = allOffers
    .filter((o) => verifiedIds.has(o.wholesalerId))
    .map((o) => ({
      ...o,
      isExpired: o.status === 'expired' || o.validUntil < todayStr,
    }));

  return { offers, purchaseOrders };
}

export async function createPurchaseOrder(
  org: Organization,
  actor: UserRecord,
  input: {
    supplierTenantId: string;
    submitNow?: boolean;
    lines: Array<{
      offerId?: string;
      medicineId?: string;
      medicineName: string;
      packSize?: string;
      orderedQty: number;
      quotedUnitPriceInr: number;
    }>;
  },
  correlationId?: string
): Promise<PurchaseOrder> {
  return withDbTransaction(async (session) => {
    const supplier = await OrganizationModel.findOne({
      id: input.supplierTenantId,
      type: 'wholesaler',
      status: 'verified',
    })
      .session(session)
      .lean<Organization>();
    if (!supplier) {
      throw badRequest('Selected supplier is not verified.');
    }

    const storeMeds = await MedicineMasterModel.find({ tenantId: org.id })
      .session(session)
      .lean<MedicineMaster[]>();

    const lines: PoLine[] = input.lines.map((l) => {
      const matchedMed = storeMeds.find(
        (m) => m.id === l.medicineId || m.name === l.medicineName
      );
      return {
        id: generateId('POL'),
        offerId: sanitizeString(l.offerId, 64) || undefined,
        medicineId: matchedMed?.id,
        medicineName: l.medicineName,
        packSize: sanitizeString(l.packSize, 50) || matchedMed?.packSize || 'strip',
        orderedQty: l.orderedQty,
        quotedUnitPriceInr: l.quotedUnitPriceInr,
        dispatchedQty: 0,
        receivedQty: 0,
        rejectedQty: 0,
      };
    });

    const quotedTotalInr = Number(
      lines.reduce((s, l) => s + l.orderedQty * l.quotedUnitPriceInr, 0).toFixed(2)
    );
    const seq = await nextSequence('poSeq', session);
    const poNumber = `PO-2026-${String(seq).padStart(4, '0')}`;
    const poId = generateId('PO');
    const nowIso = new Date().toISOString();

    const created: PurchaseOrder = {
      id: poId,
      poNumber,
      buyerTenantId: org.id,
      buyerName: org.name,
      buyerArea: org.area.replace('Pune · ', ''),
      supplierTenantId: supplier.id,
      supplierName: supplier.name,
      status: input.submitNow ? 'submitted' : 'draft',
      lines,
      quotedTotalInr,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await PurchaseOrderModel.create([{ _id: poId, ...created }], { session });
    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        tenantId: org.id,
        family: 'procurement',
        action: input.submitNow ? 'po_submitted' : 'po_drafted',
        entityType: 'purchase_order',
        entityId: created.poNumber,
        summary: `${created.poNumber} ${input.submitNow ? 'approved & submitted' : 'drafted'} to ${supplier.name} (₹${quotedTotalInr.toFixed(2)})`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    if (input.submitNow) {
      await enqueueOutboxJob(
        {
          eventType: 'po.submitted',
          dedupeKey: `po_submitted:${created.poNumber}`,
          tenantId: org.id,
          payload: { poNumber: created.poNumber, supplierTenantId: supplier.id },
        },
        session
      );
    }

    return created;
  });
}

export async function submitDraftPurchaseOrder(
  org: Organization,
  actor: UserRecord,
  poId: string,
  correlationId?: string
): Promise<PurchaseOrder> {
  return withDbTransaction(async (session) => {
    const target = await PurchaseOrderModel.findOne({
      id: poId,
      buyerTenantId: org.id,
      status: 'draft',
    }).session(session);
    if (!target) throw notFound('Draft PO not found.');

    target.status = 'submitted';
    target.updatedAt = new Date().toISOString();
    await target.save({ session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        tenantId: org.id,
        family: 'procurement',
        action: 'po_submitted',
        entityType: 'purchase_order',
        entityId: target.poNumber,
        summary: `Owner approved & submitted ${target.poNumber}`,
        outcome: 'success',
        correlationId,
      },
      session
    );
    return target.toObject() as PurchaseOrder;
  });
}

export async function acceptPurchaseOrderChange(
  org: Organization,
  actor: UserRecord,
  poId: string,
  correlationId?: string
): Promise<PurchaseOrder> {
  return withDbTransaction(async (session) => {
    const target = await PurchaseOrderModel.findOne({
      id: poId,
      buyerTenantId: org.id,
      status: 'change_proposed',
    }).session(session);
    if (!target) throw notFound('PO change proposal not found.');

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
      target.lines
        .reduce((s: number, l: PoLine) => s + l.orderedQty * l.quotedUnitPriceInr, 0)
        .toFixed(2)
    );
    target.status = 'acknowledged';
    target.updatedAt = new Date().toISOString();
    await target.save({ session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        tenantId: org.id,
        family: 'procurement',
        action: 'po_change_accepted',
        entityType: 'purchase_order',
        entityId: target.poNumber,
        summary: `Owner accepted revised terms on ${target.poNumber}`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    return target.toObject() as PurchaseOrder;
  });
}

export async function cancelPurchaseOrder(
  org: Organization,
  actor: UserRecord,
  poId: string,
  reason: string,
  correlationId?: string
): Promise<PurchaseOrder> {
  return withDbTransaction(async (session) => {
    const target = await PurchaseOrderModel.findOne({
      id: poId,
      buyerTenantId: org.id,
    }).session(session);
    if (!target) throw notFound('Purchase order not found.');

    if (
      target.lines.some((l: PoLine) => l.receivedQty > 0) ||
      ['received', 'partially_received', 'cancelled', 'rejected'].includes(target.status)
    ) {
      throw conflict('Cannot cancel a purchase order that already has received quantities or is closed.');
    }

    target.status = 'cancelled';
    target.rejectionReason = reason || 'Cancelled by store owner';
    target.updatedAt = new Date().toISOString();
    await target.save({ session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        tenantId: org.id,
        family: 'procurement',
        action: 'po_cancelled',
        entityType: 'purchase_order',
        entityId: target.poNumber,
        summary: `Owner cancelled ${target.poNumber}`,
        outcome: 'success',
        reason: target.rejectionReason,
        correlationId,
      },
      session
    );

    return target.toObject() as PurchaseOrder;
  });
}

export async function receivePurchaseOrder(
  org: Organization,
  actor: UserRecord,
  poId: string,
  receivedLines: Array<{
    lineId: string;
    acceptedQty: number;
    rejectedQty: number;
    lotNumber?: string;
    expiryDate?: string;
    unitCostInr?: number;
  }>,
  correlationId?: string
): Promise<PurchaseOrder> {
  const todayStr = getTodayIsoDate();

  return withDbTransaction(async (session) => {
    const target = await PurchaseOrderModel.findOne({
      id: poId,
      buyerTenantId: org.id,
    }).session(session);
    if (!target) throw notFound('Purchase order not found.');
    if (!['dispatched', 'partially_received'].includes(target.status)) {
      throw badRequest('Purchase order must be dispatched before verified receiving.');
    }

    const nowIso = new Date().toISOString();

    for (const rl of receivedLines) {
      const line = target.lines.find((l: PoLine) => l.id === rl.lineId);
      if (!line) continue;

      const acceptQty = Number(rl.acceptedQty || 0);
      const rejectQty = Number(rl.rejectedQty || 0);
      const lotNumber =
        sanitizeString(rl.lotNumber, 40).toUpperCase() ||
        line.dispatchedLot ||
        `LOT-${Date.now().toString().slice(-4)}`;
      const expiryDate = sanitizeString(rl.expiryDate, 20) || line.dispatchedExpiry || '';
      const unitCostInr = Number(rl.unitCostInr || line.quotedUnitPriceInr);

      if (acceptQty < 0 || rejectQty < 0) {
        throw badRequest('Accepted and rejected quantities cannot be negative.');
      }
      if (line.receivedQty + acceptQty > line.orderedQty) {
        throw badRequest(`Accepted quantity cannot exceed ordered PO quantity for ${line.medicineName}.`);
      }

      if (acceptQty > 0) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) || expiryDate <= todayStr) {
          throw badRequest(`Cannot accept expired batch for ${line.medicineName}.`);
        }

        let med = await MedicineMasterModel.findOne({
          tenantId: org.id,
          $or: [{ id: line.medicineId || '' }, { name: line.medicineName }],
        }).session(session);

        if (!med) {
          const medId = generateId('MED');
          med = await MedicineMasterModel.create(
            [
              {
                _id: medId,
                id: medId,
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
                updatedAt: nowIso,
              },
            ],
            { session }
          ).then((docs) => docs[0]);
        }

        let batch = await BatchStockModel.findOne({
          tenantId: org.id,
          medicineId: med.id,
          lotNumber,
        }).session(session);

        if (batch) {
          batch.physicalQty += acceptQty;
          batch.unitCostInr = unitCostInr;
          batch.status = computeBatchStatus(batch);
          batch.updatedAt = nowIso;
          await batch.save({ session });
        } else {
          const batchId = generateId('BAT');
          const createdBatch: BatchStock = {
            id: batchId,
            tenantId: org.id,
            medicineId: med.id,
            lotNumber,
            expiryDate,
            physicalQty: acceptQty,
            heldQty: 0,
            quarantinedQty: 0,
            unitCostInr,
            status: 'eligible',
            receivedAt: nowIso,
            updatedAt: nowIso,
          };
          createdBatch.status = computeBatchStatus(createdBatch);
          batch = await BatchStockModel.create([{ _id: batchId, ...createdBatch }], { session }).then(
            (docs) => docs[0]
          );
        }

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
              type: 'RECEIPT',
              delta: acceptQty,
              physicalAfter: batch.physicalQty,
              referenceId: target.poNumber,
              reason: `Verified receipt against ${target.poNumber} (${target.supplierName})`,
              actorId: actor.id,
              actorName: actor.name,
              createdAt: nowIso,
            },
          ],
          { session }
        );

        const medBatches = await BatchStockModel.find({
          tenantId: org.id,
          medicineId: med.id,
        }).session(session);
        const totalAvail = medBatches.reduce((s, b) => s + getAvailableQty(b), 0);
        if (totalAvail >= med.minStockThreshold) {
          await AlertNotificationModel.updateMany(
            { tenantId: org.id, category: 'low_stock', referenceId: med.id },
            { $set: { read: true } },
            { session }
          );
        }
      }

      line.receivedQty += acceptQty;
      line.rejectedQty += rejectQty;
    }

    const allFulfilled = target.lines.every((l: PoLine) => l.receivedQty >= l.orderedQty);
    target.status = allFulfilled ? 'received' : 'partially_received';
    target.updatedAt = nowIso;
    await target.save({ session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        tenantId: org.id,
        family: 'procurement',
        action: 'receipt_posted',
        entityType: 'purchase_order',
        entityId: target.poNumber,
        summary: `Verified receipt posted on ${target.poNumber} (status: ${target.status})`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    await enqueueOutboxJob(
      {
        eventType: 'receipt.posted',
        dedupeKey: `receipt_posted:${target.poNumber}:${nowIso}`,
        tenantId: org.id,
        payload: { poNumber: target.poNumber, status: target.status },
      },
      session
    );

    return target.toObject() as PurchaseOrder;
  });
}
