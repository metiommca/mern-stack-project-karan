import React, { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { formatDateShort, formatInr, formatRelativeMinutes } from '../../lib/format';
import type { PurchaseOrder, WholesaleOffer } from '../../types';
import { FeedbackBanner, StatusBadge } from '../../components/UiPrimitives';
import type { ReorderSuggestion } from './StoreDashboardView';

interface OfferWithExpiry extends WholesaleOffer {
  isExpired: boolean;
}

export function StoreProcurementView({
  isOwner,
  pendingSuggestion,
  onClearSuggestion,
}: {
  isOwner: boolean;
  pendingSuggestion: ReorderSuggestion | null;
  onClearSuggestion: () => void;
}) {
  const [offers, setOffers] = useState<OfferWithExpiry[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [offerFilterMed, setOfferFilterMed] = useState('Metformin HCl 500mg Tablets');
  const [selectedPoForReceipt, setSelectedPoForReceipt] = useState<PurchaseOrder | null>(null);
  const [receiptInputs, setReceiptInputs] = useState<
    Record<string, { acceptedQty: number; lotNumber: string; expiryDate: string; unitCostInr: number }>
  >({});

  // Draft PO cart state
  const [draftLines, setDraftLines] = useState<
    Array<{
      offerId?: string;
      wholesalerId: string;
      wholesalerName: string;
      medicineId?: string;
      medicineName: string;
      packSize: string;
      orderedQty: number;
      quotedUnitPriceInr: number;
    }>
  >([]);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function loadProcurement() {
    try {
      const res = await apiRequest<{ offers: OfferWithExpiry[]; purchaseOrders: PurchaseOrder[] }>(
        '/api/store/procurement'
      );
      setOffers(res.offers);
      setOrders(res.purchaseOrders);

      const readyToReceive = res.purchaseOrders.find(
        (p) => p.status === 'dispatched' || p.status === 'partially_received'
      );
      if (readyToReceive && !selectedPoForReceipt) {
        initReceiptForm(readyToReceive);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load procurement data.');
    }
  }

  function initReceiptForm(po: PurchaseOrder) {
    setSelectedPoForReceipt(po);
    const initial: Record<string, { acceptedQty: number; lotNumber: string; expiryDate: string; unitCostInr: number }> =
      {};
    for (const l of po.lines) {
      initial[l.id] = {
        acceptedQty: Math.max(0, (l.dispatchedQty || l.orderedQty) - l.receivedQty),
        lotNumber: l.dispatchedLot || '',
        expiryDate: l.dispatchedExpiry || '2027-12-31',
        unitCostInr: l.quotedUnitPriceInr,
      };
    }
    setReceiptInputs(initial);
  }

  useEffect(() => {
    loadProcurement();
  }, []);

  useEffect(() => {
    if (pendingSuggestion) {
      setOfferFilterMed(pendingSuggestion.medicineName);
      if (pendingSuggestion.bestOffer) {
        setDraftLines([
          {
            offerId: pendingSuggestion.bestOffer.id,
            wholesalerId: pendingSuggestion.bestOffer.wholesalerId,
            wholesalerName: pendingSuggestion.bestOffer.wholesalerName,
            medicineId: pendingSuggestion.medicineId,
            medicineName: pendingSuggestion.medicineName,
            packSize: pendingSuggestion.packSize,
            orderedQty: pendingSuggestion.suggestedQty,
            quotedUnitPriceInr: pendingSuggestion.bestOffer.unitPriceInr,
          },
        ]);
      }
      onClearSuggestion();
    }
  }, [pendingSuggestion]);

  function addOfferToDraft(offer: OfferWithExpiry) {
    setError(null);
    if (offer.isExpired || offer.availableQty <= 0) {
      setError('Expired or unavailable wholesale offers cannot be ordered.');
      return;
    }
    setDraftLines((prev) => {
      if (prev.length > 0 && prev[0].wholesalerId !== offer.wholesalerId) {
        return [
          {
            offerId: offer.id,
            wholesalerId: offer.wholesalerId,
            wholesalerName: offer.wholesalerName,
            medicineName: offer.medicineName,
            packSize: offer.packSize,
            orderedQty: 50,
            quotedUnitPriceInr: offer.unitPriceInr,
          },
        ];
      }
      if (prev.some((l) => l.offerId === offer.id)) return prev;
      return [
        ...prev,
        {
          offerId: offer.id,
          wholesalerId: offer.wholesalerId,
          wholesalerName: offer.wholesalerName,
          medicineName: offer.medicineName,
          packSize: offer.packSize,
          orderedQty: 50,
          quotedUnitPriceInr: offer.unitPriceInr,
        },
      ];
    });
  }

  async function submitPoDraft(submitNow: boolean) {
    if (draftLines.length === 0) return;
    setError(null);
    setSuccess(null);
    try {
      const res = await apiRequest<{ purchaseOrder: PurchaseOrder }>('/api/store/procurement/orders', {
        method: 'POST',
        body: JSON.stringify({
          supplierTenantId: draftLines[0].wholesalerId,
          submitNow,
          lines: draftLines,
        }),
      });
      setDraftLines([]);
      setSuccess(
        `${res.purchaseOrder.poNumber} ${submitNow ? 'approved and submitted to wholesaler' : 'saved as draft'}.`
      );
      await loadProcurement();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create purchase order.');
    }
  }

  async function postVerifiedReceipt(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPoForReceipt) return;
    setError(null);
    setSuccess(null);
    try {
      const lines = selectedPoForReceipt.lines.map((l) => ({
        lineId: l.id,
        acceptedQty: receiptInputs[l.id]?.acceptedQty || 0,
        rejectedQty: Math.max(0, (l.dispatchedQty || l.orderedQty) - (receiptInputs[l.id]?.acceptedQty || 0)),
        lotNumber: receiptInputs[l.id]?.lotNumber,
        expiryDate: receiptInputs[l.id]?.expiryDate,
        unitCostInr: receiptInputs[l.id]?.unitCostInr,
      }));
      const res = await apiRequest<{ purchaseOrder: PurchaseOrder }>(
        `/api/store/procurement/orders/${selectedPoForReceipt.id}/receive`,
        {
          method: 'POST',
          body: JSON.stringify({ lines }),
        }
      );
      setSuccess(
        `Verified receipt posted for ${res.purchaseOrder.poNumber}. Accepted batches credited to inventory.`
      );
      setSelectedPoForReceipt(null);
      await loadProcurement();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verified receipt failed.');
    }
  }

  async function acceptPoChange(poId: string) {
    setError(null);
    try {
      const res = await apiRequest<{ purchaseOrder: PurchaseOrder }>(
        `/api/store/procurement/orders/${poId}/accept-change`,
        { method: 'POST' }
      );
      setSuccess(`Accepted wholesaler terms on ${res.purchaseOrder.poNumber}.`);
      await loadProcurement();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not accept revision.');
    }
  }

  const distinctOfferMeds = Array.from(new Set(offers.map((o) => o.medicineName)));
  const displayedOffers = offers
    .filter((o) => o.medicineName === offerFilterMed)
    .sort((a, b) => a.unitPriceInr - b.unitPriceInr);

  return (
    <div className="flex flex-col gap-6">
      {error && <FeedbackBanner type="error" message={error} onDismiss={() => setError(null)} />}
      {success && <FeedbackBanner type="success" message={success} onDismiss={() => setSuccess(null)} />}

      {/* Section 1: Verified Receipt Verification */}
      {selectedPoForReceipt && (
        <section className="bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-4">
          <form onSubmit={postVerifiedReceipt} className="flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="font-headline text-lg font-semibold text-on-surface">
                    Verify delivery · {selectedPoForReceipt.poNumber}
                  </h2>
                  <StatusBadge variant="success">
                    {selectedPoForReceipt.status === 'dispatched' ? 'Dispatched' : 'Partially received'}
                  </StatusBadge>
                </div>
                <p className="font-body text-sm text-on-surface-variant mt-1">
                  {selectedPoForReceipt.supplierName} · Stock increases only after verified batch &amp; expiry acceptance
                </p>
              </div>
              {isOwner && (
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-primary-container shrink-0"
                >
                  Post verified receipt
                </button>
              )}
            </div>

            <div className="rounded-xl overflow-x-auto border border-surface-container">
              <table className="w-full text-left border-collapse">
                <thead className="bg-surface-container-low">
                  <tr>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Medicine</th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">
                      Dispatched Lot
                    </th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Expiry</th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">
                      Ordered
                    </th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">
                      Accepted
                    </th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">
                      Unit Cost
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container">
                  {selectedPoForReceipt.lines.map((line) => {
                    const inp = receiptInputs[line.id] || {
                      acceptedQty: line.dispatchedQty,
                      lotNumber: line.dispatchedLot || '',
                      expiryDate: line.dispatchedExpiry || '',
                      unitCostInr: line.quotedUnitPriceInr,
                    };
                    return (
                      <tr key={line.id}>
                        <td className="px-4 py-3 font-title text-sm font-semibold text-on-surface">
                          {line.medicineName}
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            required
                            disabled={!isOwner}
                            value={inp.lotNumber}
                            onChange={(e) =>
                              setReceiptInputs({
                                ...receiptInputs,
                                [line.id]: { ...inp, lotNumber: e.target.value.toUpperCase() },
                              })
                            }
                            className="w-28 px-2.5 py-1 rounded-lg bg-surface-container-low border border-outline-variant font-mono text-xs"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="date"
                            required
                            disabled={!isOwner}
                            value={inp.expiryDate}
                            onChange={(e) =>
                              setReceiptInputs({
                                ...receiptInputs,
                                [line.id]: { ...inp, expiryDate: e.target.value },
                              })
                            }
                            className="px-2.5 py-1 rounded-lg bg-surface-container-low border border-outline-variant font-mono text-xs"
                          />
                        </td>
                        <td className="px-4 py-3 font-mono text-sm text-right tabular-nums">{line.orderedQty}</td>
                        <td className="px-4 py-3 text-right">
                          <input
                            type="number"
                            min={0}
                            max={line.orderedQty - line.receivedQty}
                            disabled={!isOwner}
                            value={inp.acceptedQty}
                            onChange={(e) =>
                              setReceiptInputs({
                                ...receiptInputs,
                                [line.id]: { ...inp, acceptedQty: Number(e.target.value) },
                              })
                            }
                            className="w-20 px-2.5 py-1 rounded-lg bg-surface-container-low border border-outline-variant font-mono text-sm text-right tabular-nums"
                          />
                        </td>
                        <td className="px-4 py-3 font-mono text-sm text-right tabular-nums">
                          {formatInr(inp.unitCostInr)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </form>
        </section>
      )}

      {/* Section 2: Compare Active Wholesale Offers */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="font-headline text-lg font-semibold text-on-surface">Compare wholesale offers</h2>
            <select
              aria-label="Filter wholesale offers by medicine"
              value={offerFilterMed}
              onChange={(e) => setOfferFilterMed(e.target.value)}
              className="px-3.5 py-1.5 rounded-full bg-surface-container-lowest border border-outline-variant text-sm font-semibold"
            >
              {distinctOfferMeds.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <span className="font-body text-xs text-on-surface-variant">
            Normalized per unit · Unverified suppliers excluded
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
          {displayedOffers.map((offer, idx) => (
            <article
              key={offer.id}
              className="h-full bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col justify-between gap-4"
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-title text-base font-semibold text-on-surface">{offer.wholesalerName}</span>
                  {idx === 0 && !offer.isExpired ? (
                    <StatusBadge variant="success">Best rate</StatusBadge>
                  ) : offer.isExpired ? (
                    <StatusBadge variant="error">Expired</StatusBadge>
                  ) : (
                    <span className="font-mono text-xs text-on-surface-variant">
                      {formatRelativeMinutes(offer.updatedAt)}
                    </span>
                  )}
                </div>
                <p className="font-mono text-2xl font-semibold text-on-surface tabular-nums">
                  {formatInr(offer.unitPriceInr)}
                </p>
                <p className="font-body text-xs text-on-surface-variant">
                  {offer.packSize} · {offer.availableQty} in stock · Valid till {formatDateShort(offer.validUntil)}
                </p>
              </div>
              {isOwner && (
                <button
                  type="button"
                  disabled={offer.isExpired || offer.availableQty <= 0}
                  onClick={() => addOfferToDraft(offer)}
                  className={`w-full py-2.5 rounded-full font-label text-xs font-semibold transition-colors disabled:opacity-40 ${
                    idx === 0
                      ? 'bg-secondary text-on-secondary hover:opacity-90'
                      : 'bg-surface-container text-on-surface hover:bg-surface-container-high'
                  }`}
                >
                  Add to PO draft
                </button>
              )}
            </article>
          ))}
        </div>
      </section>

      {/* Draft PO Builder */}
      {isOwner && draftLines.length > 0 && (
        <section className="bg-surface-container-lowest rounded-2xl p-6 border border-primary/40 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-headline text-lg font-semibold text-on-surface">
                New purchase order draft · {draftLines[0].wholesalerName}
              </h2>
              <p className="font-body text-xs text-on-surface-variant">
                Stock does not change until delivery is verified.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDraftLines([])}
                className="px-4 py-2 rounded-full bg-surface-container text-on-surface font-label text-xs font-semibold"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={() => submitPoDraft(true)}
                className="px-5 py-2 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-primary-container"
              >
                Owner approve &amp; submit PO
              </button>
            </div>
          </div>

          <div className="divide-y divide-surface-container">
            {draftLines.map((line, i) => (
              <div key={i} className="py-2.5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="font-title text-sm font-semibold text-on-surface">{line.medicineName}</p>
                  <p className="font-mono text-xs text-on-surface-variant">
                    {formatInr(line.quotedUnitPriceInr)} / {line.packSize}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <input
                    type="number"
                    min={1}
                    value={line.orderedQty}
                    onChange={(e) => {
                      const val = Math.max(1, Number(e.target.value));
                      setDraftLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, orderedQty: val } : l)));
                    }}
                    className="w-24 px-3 py-1.5 rounded-lg bg-surface-container-low border border-outline-variant font-mono text-sm text-right"
                  />
                  <span className="font-mono text-sm font-semibold tabular-nums w-24 text-right">
                    {formatInr(line.orderedQty * line.quotedUnitPriceInr)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Purchase Order History */}
      <section className="flex flex-col gap-3">
        <h2 className="font-headline text-lg font-semibold text-on-surface">Store purchase orders</h2>
        <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-surface-container-low">
              <tr>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">PO Ref</th>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Wholesaler</th>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">Lines</th>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">
                  Total
                </th>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Status</th>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container">
              {orders.map((po) => (
                <tr key={po.id}>
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-on-surface">{po.poNumber}</td>
                  <td className="px-4 py-3 font-title text-sm font-semibold text-on-surface">{po.supplierName}</td>
                  <td className="px-4 py-3 font-mono text-sm text-right tabular-nums">{po.lines.length}</td>
                  <td className="px-4 py-3 font-mono text-sm text-right tabular-nums">
                    {formatInr(po.quotedTotalInr)}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      variant={
                        po.status === 'received' || po.status === 'dispatched'
                          ? 'success'
                          : po.status === 'rejected' || po.status === 'cancelled'
                          ? 'error'
                          : 'warning'
                      }
                    >
                      {po.status.replace('_', ' ')}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {isOwner && (po.status === 'dispatched' || po.status === 'partially_received') && (
                      <button
                        type="button"
                        onClick={() => initReceiptForm(po)}
                        className="font-label text-xs font-semibold text-primary hover:underline"
                      >
                        Verify receipt
                      </button>
                    )}
                    {isOwner && po.status === 'change_proposed' && (
                      <button
                        type="button"
                        onClick={() => acceptPoChange(po.id)}
                        className="font-label text-xs font-semibold text-secondary hover:underline"
                      >
                        Accept revision
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
