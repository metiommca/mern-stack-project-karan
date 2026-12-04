import type {
  Organization,
  PoLine,
  PurchaseOrder,
  UserRecord,
  WholesaleOffer,
} from '../../src/types';
import { withDbTransaction } from '../config/database';
import {
  AlertNotificationModel,
  OrganizationModel,
  PurchaseOrderModel,
  WholesaleOfferModel,
} from '../models';
import { appendAuditEvent } from '../repositories/base';
import { badRequest, notFound } from '../utils/AppError';
import { generateId } from '../utils/crypto';
import { sanitizeString } from '../utils/inventory';

export async function getWholesalerDashboard(wholesalerId: string) {
  const [organization, orders, offers] = await Promise.all([
    OrganizationModel.findOne({ id: wholesalerId }).lean<Organization>(),
    PurchaseOrderModel.find({ supplierTenantId: wholesalerId })
      .sort({ createdAt: -1 })
      .lean<PurchaseOrder[]>(),
    WholesaleOfferModel.find({ wholesalerId }).sort({ updatedAt: -1 }).lean<WholesaleOffer[]>(),
  ]);
  return { organization, orders, offers };
}

export async function publishWholesalerOffer(
  org: Organization,
  actor: UserRecord,
  input: {
    medicineName: string;
    genericName?: string;
    strength?: string;
    packSize: string;
    unitPriceInr: number;
    availableQty: number;
    validUntil: string;
  },
  correlationId?: string
): Promise<WholesaleOffer> {
  return withDbTransaction(async (session) => {
    const id = generateId('OFR');
    const created: WholesaleOffer = {
      id,
      wholesalerId: org.id,
      wholesalerName: org.name,
      medicineName: input.medicineName,
      genericName: input.genericName || input.medicineName,
      strength: input.strength || '',
      packSize: input.packSize,
      unitPriceInr: input.unitPriceInr,
      availableQty: input.availableQty,
      validUntil: input.validUntil,
      status: 'active',
      updatedAt: new Date().toISOString(),
    };
    await WholesaleOfferModel.create([{ _id: id, ...created }], { session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: 'wholesaler',
        tenantId: org.id,
        family: 'procurement',
        action: 'offer_published',
        entityType: 'wholesale_offer',
        entityId: created.id,
        summary: `${org.name} published ${created.medicineName} at ₹${input.unitPriceInr.toFixed(2)}`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    return created;
  });
}

export async function respondToPurchaseOrder(
  org: Organization,
  actor: UserRecord,
  poId: string,
  input: {
    action: 'acknowledge' | 'reject' | 'propose_change';
    reason?: string;
    lines?: Array<{ lineId: string; proposedQty?: number; proposedUnitPriceInr?: number }>;
  },
  correlationId?: string
): Promise<PurchaseOrder> {
  return withDbTransaction(async (session) => {
    const po = await PurchaseOrderModel.findOne({
      id: poId,
      supplierTenantId: org.id,
      status: { $in: ['submitted', 'acknowledged'] },
    }).session(session);
    if (!po) throw notFound('Submitted PO not found.');

    if (input.action === 'acknowledge') {
      po.status = 'acknowledged';
    } else if (input.action === 'reject') {
      po.status = 'rejected';
      po.rejectionReason = input.reason;
    } else {
      po.status = 'change_proposed';
      po.changeNote = input.reason || 'Price / quantity adjustment proposed by wholesaler';
      for (const ch of input.lines || []) {
        const line = po.lines.find((l: PoLine) => l.id === ch.lineId);
        if (line) {
          if (ch.proposedQty && ch.proposedQty > 0) line.proposedQty = ch.proposedQty;
          if (ch.proposedUnitPriceInr && ch.proposedUnitPriceInr > 0) {
            line.proposedUnitPriceInr = ch.proposedUnitPriceInr;
          }
        }
      }
    }
    po.updatedAt = new Date().toISOString();
    await po.save({ session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: 'wholesaler',
        tenantId: org.id,
        family: 'procurement',
        action: `po_${input.action}`,
        entityType: 'purchase_order',
        entityId: po.poNumber,
        summary: `${org.name} ${input.action} on ${po.poNumber}`,
        outcome: 'success',
        reason: input.reason || undefined,
        correlationId,
      },
      session
    );

    return po.toObject() as PurchaseOrder;
  });
}

/**
 * FR-WHO-03: Wholesaler dispatch records lot/expiry only; NEVER increases store stock.
 */
export async function dispatchPurchaseOrder(
  org: Organization,
  actor: UserRecord,
  poId: string,
  dispatchLines: Array<{
    lineId: string;
    dispatchedQty: number;
    dispatchedLot?: string;
    dispatchedExpiry?: string;
  }>,
  correlationId?: string
): Promise<PurchaseOrder> {
  return withDbTransaction(async (session) => {
    const target = await PurchaseOrderModel.findOne({
      id: poId,
      supplierTenantId: org.id,
    }).session(session);
    if (!target) throw notFound('Purchase order not found.');
    if (!['acknowledged', 'submitted'].includes(target.status)) {
      throw badRequest('Purchase order must be submitted or acknowledged before dispatch.');
    }

    for (const dl of dispatchLines) {
      const line = target.lines.find((l: PoLine) => l.id === dl.lineId);
      if (!line) continue;

      const dQty = Number(dl.dispatchedQty);
      const lot = sanitizeString(dl.dispatchedLot, 40).toUpperCase();
      const exp = sanitizeString(dl.dispatchedExpiry, 20);
      if (!Number.isInteger(dQty) || dQty < 0 || dQty > line.orderedQty - line.receivedQty) {
        throw badRequest(
          `Dispatch quantity cannot exceed approved outstanding quantity for ${line.medicineName}.`
        );
      }
      if (dQty > 0 && (!lot || !exp)) {
        throw badRequest(`Lot number and expiry date are required for ${line.medicineName}.`);
      }

      line.dispatchedQty = dQty;
      line.dispatchedLot = lot;
      line.dispatchedExpiry = exp;
    }

    const nowIso = new Date().toISOString();
    target.status = 'dispatched';
    target.updatedAt = nowIso;
    await target.save({ session });

    const alertId = generateId('ALT');
    await AlertNotificationModel.create(
      [
        {
          _id: alertId,
          id: alertId,
          tenantId: target.buyerTenantId,
          severity: 'info',
          category: 'po_dispatch',
          title: `${org.name} dispatched · ${target.poNumber}`,
          detail: `${target.lines.length} line items awaiting verified batch & expiry check before stock credit.`,
          referenceId: target.id,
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
        actorRole: 'wholesaler',
        tenantId: org.id,
        family: 'procurement',
        action: 'po_dispatched',
        entityType: 'purchase_order',
        entityId: target.poNumber,
        summary: `${org.name} dispatched ${target.poNumber} (store stock unchanged until verified receipt)`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    return target.toObject() as PurchaseOrder;
  });
}
