import type {
  BatchStock,
  MedicineMaster,
  Organization,
  PurchaseOrder,
  Reservation,
  SaleInvoice,
  StockMovement,
  UserRecord,
} from '../../src/types';
import { withDbTransaction } from '../config/database';
import {
  AlertNotificationModel,
  BatchStockModel,
  MedicineMasterModel,
  OrganizationModel,
  PurchaseOrderModel,
  ReservationModel,
  SaleInvoiceModel,
  StockMovementModel,
  WholesaleOfferModel,
} from '../models';
import { appendAuditEvent, nextSequence } from '../repositories/base';
import { badRequest, conflict, notFound } from '../utils/AppError';
import { generateId } from '../utils/crypto';
import { computeBatchStatus, getAvailableQty, getTodayIsoDate, sanitizeString } from '../utils/inventory';
import { expireStaleHolds } from './outboxService';

export async function getStoreDashboard(tenantId: string) {
  await expireStaleHolds();

  const [org, storeBatches, storeMeds, storeInvoices, storeReservations, storePOs, storeAlerts, activeOffers] =
    await Promise.all([
      OrganizationModel.findOne({ id: tenantId }).lean<Organization>(),
      BatchStockModel.find({ tenantId }).lean<BatchStock[]>(),
      MedicineMasterModel.find({ tenantId }).lean<MedicineMaster[]>(),
      SaleInvoiceModel.find({ tenantId }).lean<SaleInvoice[]>(),
      ReservationModel.find({ tenantId }).sort({ createdAt: -1 }).lean<Reservation[]>(),
      PurchaseOrderModel.find({ buyerTenantId: tenantId }).lean<PurchaseOrder[]>(),
      AlertNotificationModel.find({ tenantId }).sort({ createdAt: -1 }).lean(),
      WholesaleOfferModel.find({ status: 'active' }).lean(),
    ]);

  const committedToday = storeInvoices.filter((i) => i.status === 'committed');
  const dailySalesInr = committedToday.reduce((s, i) => s + i.totalInr, 0);
  const nearExpiryBatches = storeBatches.filter((b) => computeBatchStatus(b) === 'near_expiry');
  const activeHolds = storeReservations.filter((r) => r.status === 'confirmed' || r.status === 'awaiting_rx');
  const awaitingRxCount = storeReservations.filter((r) => r.status === 'awaiting_rx').length;
  const pendingPOs = storePOs.filter((p) => !['received', 'rejected', 'cancelled'].includes(p.status));
  const dispatchedPOs = storePOs.filter((p) => p.status === 'dispatched' || p.status === 'partially_received');

  const reorderSuggestions = storeMeds
    .filter((med) => med.isActive)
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
      const bestOffer = activeOffers
        .filter((o) => o.medicineName === med.name)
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

  return {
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
  };
}

export async function listMedicines(tenantId: string, q?: string) {
  const meds = await MedicineMasterModel.find({ tenantId }).lean<MedicineMaster[]>();
  const needle = sanitizeString(q, 100).toLowerCase();
  if (!needle) return meds;
  return meds.filter(
    (m) =>
      m.name.toLowerCase().includes(needle) ||
      m.genericName.toLowerCase().includes(needle) ||
      m.sku.toLowerCase().includes(needle) ||
      m.barcode.toLowerCase().includes(needle)
  );
}

export async function createMedicine(
  org: Organization,
  actor: UserRecord,
  input: {
    name: string;
    genericName?: string;
    strength: string;
    form?: MedicineMaster['form'];
    packSize: string;
    baseUnit?: string;
    sku: string;
    barcode?: string;
    mrpInr: number;
    gstPercent?: number;
    minStockThreshold?: number;
    restriction: MedicineMaster['restriction'];
  },
  correlationId?: string
): Promise<MedicineMaster> {
  const sku = input.sku.trim().toUpperCase();
  const barcode = sanitizeString(input.barcode, 40);

  return withDbTransaction(async (session) => {
    const dup = await MedicineMasterModel.findOne({
      tenantId: org.id,
      $or: [{ sku }, ...(barcode ? [{ barcode }] : [])],
    })
      .session(session)
      .lean();
    if (dup) {
      throw conflict('Duplicate SKU or barcode already exists in store catalogue.');
    }

    const id = generateId('MED');
    const created: MedicineMaster = {
      id,
      tenantId: org.id,
      sku,
      barcode: barcode || `890${Math.floor(100000000 + Math.random() * 899999999)}`,
      name: input.name,
      genericName: input.genericName || input.name,
      strength: input.strength,
      form: input.form || 'Tablet',
      packSize: input.packSize,
      baseUnit: input.baseUnit || 'strip',
      mrpInr: input.mrpInr,
      gstPercent: input.gstPercent ?? 12,
      restriction: input.restriction,
      minStockThreshold: Math.max(1, input.minStockThreshold ?? 25),
      isActive: true,
      updatedAt: new Date().toISOString(),
    };

    await MedicineMasterModel.create([{ _id: id, ...created }], { session });
    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        tenantId: org.id,
        family: 'data_config',
        action: 'medicine_master_created',
        entityType: 'medicine',
        entityId: created.id,
        summary: `Added medicine master ${created.name} (${created.sku})`,
        outcome: 'success',
        correlationId,
      },
      session
    );
    return created;
  });
}

export async function updateMedicine(
  org: Organization,
  actor: UserRecord,
  medId: string,
  input: Partial<{
    name: string;
    genericName: string;
    strength: string;
    form: MedicineMaster['form'];
    packSize: string;
    mrpInr: number;
    minStockThreshold: number;
    restriction: MedicineMaster['restriction'];
    isActive: boolean;
  }>,
  correlationId?: string
): Promise<MedicineMaster> {
  return withDbTransaction(async (session) => {
    const med = await MedicineMasterModel.findOne({ id: medId, tenantId: org.id }).session(session);
    if (!med) throw notFound('Medicine not found in store catalogue.');

    if (input.name) med.name = input.name;
    if (input.genericName) med.genericName = input.genericName;
    if (input.strength) med.strength = input.strength;
    if (input.form) med.form = input.form;
    if (input.packSize) med.packSize = input.packSize;
    if (input.mrpInr !== undefined) med.mrpInr = input.mrpInr;
    if (input.minStockThreshold !== undefined) {
      med.minStockThreshold = Math.max(1, input.minStockThreshold);
    }
    if (input.restriction) med.restriction = input.restriction;
    if (input.isActive !== undefined) med.isActive = input.isActive;
    med.updatedAt = new Date().toISOString();

    await med.save({ session });
    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        tenantId: org.id,
        family: 'data_config',
        action: 'medicine_master_updated',
        entityType: 'medicine',
        entityId: med.id,
        summary: `Updated medicine master ${med.name} (${med.restriction})`,
        outcome: 'success',
        correlationId,
      },
      session
    );
    return med.toObject() as MedicineMaster;
  });
}

export async function listStoreBatchesAndMovements(tenantId: string) {
  const [meds, batches, movements] = await Promise.all([
    MedicineMasterModel.find({ tenantId }).lean<MedicineMaster[]>(),
    BatchStockModel.find({ tenantId }).sort({ expiryDate: 1 }).lean<BatchStock[]>(),
    StockMovementModel.find({ tenantId }).sort({ createdAt: -1 }).limit(80).lean<StockMovement[]>(),
  ]);

  const medMap = new Map(meds.map((m) => [m.id, m]));
  const enriched = batches.map((b) => {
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
  });

  return { batches: enriched, movements };
}

export async function previewBatchImport(tenantId: string, rawRows: Array<Record<string, unknown>>) {
  const [meds, existingBatches] = await Promise.all([
    MedicineMasterModel.find({ tenantId }).lean<MedicineMaster[]>(),
    BatchStockModel.find({ tenantId }).select('medicineId lotNumber').lean(),
  ]);
  const todayStr = getTodayIsoDate();
  const seenLots = new Set<string>();

  const evaluated = rawRows.slice(0, 100).map((row, idx) => {
    const sku = sanitizeString(row.sku, 40).toUpperCase();
    const lotNumber = sanitizeString(row.lotNumber, 40).toUpperCase();
    const expiryDate = sanitizeString(row.expiryDate, 20);
    const qty = Number(row.qty);
    const unitCostInr = Number(row.unitCostInr);

    const med = meds.find(
      (m) =>
        m.sku === sku ||
        m.name.toLowerCase() === sanitizeString(row.medicineName, 120).toLowerCase()
    );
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

    if (
      med &&
      existingBatches.some((b) => b.medicineId === med.id && b.lotNumber === lotNumber)
    ) {
      errors.push('Duplicate batch lot already exists in inventory');
    }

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

  return {
    validCount: evaluated.filter((r) => r.valid).length,
    rejectedCount: evaluated.filter((r) => !r.valid).length,
    rows: evaluated,
  };
}

export async function commitBatchImport(
  org: Organization,
  actor: UserRecord,
  rows: Array<Record<string, unknown>>,
  correlationId?: string
): Promise<{ committedCount: number }> {
  const todayStr = getTodayIsoDate();

  const committedCount = await withDbTransaction(async (session) => {
    const meds = await MedicineMasterModel.find({ tenantId: org.id })
      .session(session)
      .lean<MedicineMaster[]>();
    let addedCount = 0;

    for (const r of rows) {
      if (!r?.valid) continue;
      const med = meds.find((m) => m.id === r.medicineId || m.sku === r.sku);
      const lotNumber = sanitizeString(r.lotNumber, 40).toUpperCase();
      const expiryDate = sanitizeString(r.expiryDate, 20);
      const qty = Number(r.qty);
      const unitCostInr = Number(r.unitCostInr);
      if (
        !med ||
        !lotNumber ||
        !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) ||
        expiryDate <= todayStr ||
        !Number.isInteger(qty) ||
        qty <= 0 ||
        Number.isNaN(unitCostInr) ||
        unitCostInr <= 0
      ) {
        continue;
      }

      const dup = await BatchStockModel.findOne({
        tenantId: org.id,
        medicineId: med.id,
        lotNumber,
      })
        .session(session)
        .lean();
      if (dup) continue;

      const batchId = generateId('BAT');
      const nowIso = new Date().toISOString();
      const batch: BatchStock = {
        id: batchId,
        tenantId: org.id,
        medicineId: med.id,
        lotNumber,
        expiryDate,
        physicalQty: qty,
        heldQty: 0,
        quarantinedQty: 0,
        unitCostInr,
        status: 'eligible',
        receivedAt: nowIso,
        updatedAt: nowIso,
      };
      batch.status = computeBatchStatus(batch);

      await BatchStockModel.create([{ _id: batchId, ...batch }], { session });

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
            type: 'OPENING',
            delta: qty,
            physicalAfter: qty,
            referenceId: `IMP-${todayStr}`,
            reason: 'Opening / bulk CSV batch import committed',
            actorId: actor.id,
            actorName: actor.name,
            createdAt: nowIso,
          },
        ],
        { session }
      );
      addedCount += 1;
    }

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        tenantId: org.id,
        family: 'stock_movement',
        action: 'stock_import_committed',
        entityType: 'batch',
        entityId: org.id,
        summary: `Imported ${addedCount} validated batch stock lines`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    return addedCount;
  });

  return { committedCount };
}

export async function adjustBatch(
  org: Organization,
  actor: UserRecord,
  batchId: string,
  input: { action: 'quarantine' | 'release' | 'count_adjust'; reason: string; physicalQty?: number },
  correlationId?: string
): Promise<BatchStock> {
  return withDbTransaction(async (session) => {
    const batch = await BatchStockModel.findOne({ id: batchId, tenantId: org.id }).session(session);
    if (!batch) throw notFound('Batch not found.');

    const med = await MedicineMasterModel.findOne({ id: batch.medicineId, tenantId: org.id })
      .session(session)
      .lean<MedicineMaster>();
    const todayStr = getTodayIsoDate();
    const seq = await nextSequence('adjSeq', session);
    const refId = `ADJ-${String(seq).padStart(4, '0')}`;
    let delta = 0;

    if (input.action === 'quarantine') {
      const available = Math.max(0, batch.physicalQty - batch.heldQty - batch.quarantinedQty);
      if (available <= 0) {
        throw badRequest('No unheld available units to quarantine in this batch.');
      }
      batch.quarantinedQty += available;
      batch.quarantineReason = input.reason;
      batch.status = 'quarantined';
      delta = -available;
    } else if (input.action === 'release') {
      if (batch.expiryDate < todayStr) {
        throw badRequest('Expired batch cannot be released for sale (safety guardrail).');
      }
      delta = batch.quarantinedQty;
      batch.quarantinedQty = 0;
      batch.quarantineReason = undefined;
      batch.status = 'eligible';
      batch.status = computeBatchStatus(batch);
    } else {
      const newQty = input.physicalQty;
      if (newQty === undefined || !Number.isInteger(newQty) || newQty < 0) {
        throw badRequest('Invalid physical quantity.');
      }
      if (newQty < batch.heldQty + batch.quarantinedQty) {
        throw badRequest('Physical quantity cannot be less than active holds + quarantined stock.');
      }
      delta = newQty - batch.physicalQty;
      batch.physicalQty = newQty;
      batch.status = computeBatchStatus(batch);
    }

    const nowIso = new Date().toISOString();
    batch.updatedAt = nowIso;
    await batch.save({ session });

    const movId = generateId('MOV');
    await StockMovementModel.create(
      [
        {
          _id: movId,
          id: movId,
          tenantId: org.id,
          medicineId: batch.medicineId,
          medicineName: med?.name || batch.medicineId,
          batchId: batch.id,
          lotNumber: batch.lotNumber,
          type:
            input.action === 'quarantine'
              ? 'QUARANTINE'
              : input.action === 'release'
              ? 'RELEASE'
              : 'ADJUSTMENT',
          delta,
          physicalAfter: batch.physicalQty,
          referenceId: refId,
          reason: input.reason,
          actorId: actor.id,
          actorName: actor.name,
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
        family: 'stock_movement',
        action: `batch_${input.action}`,
        entityType: 'batch',
        entityId: batch.lotNumber,
        summary: `batch_${input.action} (${batch.lotNumber} · delta ${delta})`,
        outcome: 'success',
        reason: input.reason,
        correlationId,
      },
      session
    );

    return batch.toObject() as BatchStock;
  });
}
