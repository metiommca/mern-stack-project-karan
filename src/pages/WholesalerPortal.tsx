import React, { useEffect, useState } from 'react';
import { apiRequest, type SafeUser } from '../lib/api';
import { formatDateShort, formatDateTimeIst, formatInr } from '../lib/format';
import type { Organization, PurchaseOrder, WholesaleOffer } from '../types';
import { FeedbackBanner, PortalShell, StatusBadge, type NavItem } from '../components/UiPrimitives';
import { SupportAlertsView } from './store/StoreReportsStaffAlertsView';

export function WholesalerPortal({
  user,
  organization,
  onProfileUpdated,
  onOpenOnboarding,
  onOpenLanding,
  onSignOut,
}: {
  user: SafeUser;
  organization: Organization | null;
  onProfileUpdated: (u: SafeUser) => void;
  onOpenOnboarding: () => void;
  onOpenLanding: () => void;
  onSignOut: () => void;
}) {
  const [activeTab, setActiveTab] = useState<'orders' | 'offers' | 'history' | 'support'>('orders');
  const [activeOrg, setActiveOrg] = useState<Organization | null>(organization);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [offers, setOffers] = useState<WholesaleOffer[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedPo, setSelectedPo] = useState<PurchaseOrder | null>(null);
  const [actionMode, setActionMode] = useState<'dispatch' | 'propose' | 'reject' | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [changeNote, setChangeNote] = useState('');
  const [proposalDraft, setProposalDraft] = useState<
    Record<string, { proposedQty: number; proposedUnitPriceInr: number }>
  >({});
  const [dispatchDraft, setDispatchDraft] = useState<
    Record<string, { dispatchedQty: number; dispatchedLot: string; dispatchedExpiry: string }>
  >({});

  // Publish new offer form
  const [medName, setMedName] = useState('');
  const [strength, setStrength] = useState('');
  const [packSize, setPackSize] = useState('10 tabs / strip');
  const [unitPrice, setUnitPrice] = useState('');
  const [availQty, setAvailQty] = useState('');
  const [validUntil, setValidUntil] = useState('2027-06-30');

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function loadDashboard() {
    setLoading(true);
    try {
      const res = await apiRequest<{
        organization: Organization | null;
        orders: PurchaseOrder[];
        offers: WholesaleOffer[];
      }>('/api/wholesaler/dashboard');
      setActiveOrg(res.organization || organization);
      setOrders(res.orders);
      setOffers(res.offers);
      if (selectedPo) {
        const refreshed = res.orders.find((o) => o.id === selectedPo.id) || null;
        setSelectedPo(refreshed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load wholesaler dashboard.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDashboard();
  }, []);

  function openDispatch(po: PurchaseOrder) {
    setSelectedPo(po);
    setActionMode('dispatch');
    const draft: Record<string, { dispatchedQty: number; dispatchedLot: string; dispatchedExpiry: string }> = {};
    for (const l of po.lines) {
      const remaining = Math.max(0, l.orderedQty - l.receivedQty);
      draft[l.id] = {
        dispatchedQty: remaining,
        dispatchedLot: l.dispatchedLot || `LOT-${Math.floor(100 + Math.random() * 900)}`,
        dispatchedExpiry: l.dispatchedExpiry || '2027-09-30',
      };
    }
    setDispatchDraft(draft);
    setError(null);
  }

  function openPropose(po: PurchaseOrder) {
    setSelectedPo(po);
    setActionMode('propose');
    setChangeNote('');
    const draft: Record<string, { proposedQty: number; proposedUnitPriceInr: number }> = {};
    for (const l of po.lines) {
      draft[l.id] = {
        proposedQty: l.orderedQty,
        proposedUnitPriceInr: l.quotedUnitPriceInr,
      };
    }
    setProposalDraft(draft);
    setError(null);
  }

  async function acknowledgePo(po: PurchaseOrder) {
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/wholesaler/orders/${po.id}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action: 'acknowledge' }),
      });
      setSuccess(`Acknowledged ${po.poNumber}. Ready for lot dispatch.`);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to acknowledge PO.');
    }
  }

  async function submitReject(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPo) return;
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/wholesaler/orders/${selectedPo.id}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action: 'reject', reason: rejectReason }),
      });
      setSuccess(`Rejected ${selectedPo.poNumber} with recorded reason.`);
      setActionMode(null);
      setRejectReason('');
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reject PO.');
    }
  }

  async function submitProposal(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPo) return;
    setError(null);
    setSuccess(null);
    try {
      const lines = selectedPo.lines.map((l) => ({
        lineId: l.id,
        proposedQty: proposalDraft[l.id]?.proposedQty ?? l.orderedQty,
        proposedUnitPriceInr: proposalDraft[l.id]?.proposedUnitPriceInr ?? l.quotedUnitPriceInr,
      }));
      await apiRequest(`/api/wholesaler/orders/${selectedPo.id}/respond`, {
        method: 'POST',
        body: JSON.stringify({
          action: 'propose_change',
          reason: changeNote || 'Price / quantity adjustment proposed',
          lines,
        }),
      });
      setSuccess(`Proposed revised terms on ${selectedPo.poNumber}; awaiting store owner acceptance.`);
      setActionMode(null);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to propose changes.');
    }
  }

  async function submitDispatch(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPo) return;
    setError(null);
    setSuccess(null);
    try {
      const lines = selectedPo.lines.map((l) => ({
        lineId: l.id,
        dispatchedQty: dispatchDraft[l.id]?.dispatchedQty ?? 0,
        dispatchedLot: dispatchDraft[l.id]?.dispatchedLot ?? '',
        dispatchedExpiry: dispatchDraft[l.id]?.dispatchedExpiry ?? '',
      }));
      await apiRequest(`/api/wholesaler/orders/${selectedPo.id}/dispatch`, {
        method: 'POST',
        body: JSON.stringify({ lines }),
      });
      setSuccess(
        `Dispatched ${selectedPo.poNumber}. Store inventory stays unchanged until store posts verified receipt.`
      );
      setActionMode(null);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dispatch failed.');
    }
  }

  async function publishOffer(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiRequest('/api/wholesaler/offers', {
        method: 'POST',
        body: JSON.stringify({
          medicineName: medName,
          strength,
          packSize,
          unitPriceInr: Number(unitPrice),
          availableQty: Number(availQty),
          validUntil,
        }),
      });
      setMedName('');
      setStrength('');
      setUnitPrice('');
      setAvailQty('');
      setSuccess('Wholesale offer published and visible to verified stores.');
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish offer.');
    }
  }

  const openOrders = orders.filter((o) =>
    ['submitted', 'acknowledged', 'change_proposed', 'dispatched', 'partially_received'].includes(o.status)
  );
  const completedOrders = orders.filter((o) =>
    ['received', 'rejected', 'cancelled'].includes(o.status)
  );

  const navItems: NavItem[] = [
    {
      id: 'orders',
      label: 'Incoming POs',
      icon: 'receipt_long',
      badgeCount: orders.filter((o) => o.status === 'submitted').length,
    },
    { id: 'offers', label: 'Wholesale Offers', icon: 'inventory' },
    { id: 'history', label: 'Fulfillment History', icon: 'history' },
    { id: 'support', label: 'Alerts & Support', icon: 'support_agent' },
  ];

  const titles = {
    orders: activeOrg?.name || 'Incoming Purchase Orders',
    offers: 'Active Wholesale Catalogue & Offers',
    history: 'Fulfillment & Order History',
    support: 'Alerts & Support Tickets',
  };

  return (
    <PortalShell
      portalLabel="Wholesaler Portal"
      pageTitle={titles[activeTab]}
      headerBadge={
        activeOrg ? (
          <StatusBadge variant={activeOrg.status === 'verified' ? 'success' : 'warning'}>
            {activeOrg.status === 'verified'
              ? `Verified · ${activeOrg.drugLicenseNumber}`
              : `Status: ${activeOrg.status}`}
          </StatusBadge>
        ) : undefined
      }
      navItems={navItems}
      activeNav={activeTab}
      onSelectNav={(id) => setActiveTab(id as typeof activeTab)}
      user={user}
      organization={activeOrg}
      onSignOut={onSignOut}
      onOpenLanding={onOpenLanding}
      accentTone="secondary"
    >
      {activeOrg && activeOrg.status !== 'verified' && (
        <div className="bg-warning-container text-on-warning-container rounded-2xl p-4 flex items-center justify-between gap-3">
          <p className="font-body text-xs sm:text-sm font-semibold">
            Wholesaler status is {activeOrg.status}. Offer publishing and PO dispatch activate after Admin verification.
          </p>
          <button
            type="button"
            onClick={onOpenOnboarding}
            className="px-4 py-1.5 rounded-full bg-on-warning-container text-surface font-label text-xs font-semibold shrink-0"
          >
            Review onboarding
          </button>
        </div>
      )}

      {error && <FeedbackBanner type="error" message={error} onDismiss={() => setError(null)} />}
      {success && <FeedbackBanner type="success" message={success} onDismiss={() => setSuccess(null)} />}

      {activeTab === 'orders' && (
        <div className="flex flex-col gap-6">
          {/* Summary KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high">
              <p className="font-label text-xs font-semibold text-on-surface-variant">Awaiting response</p>
              <p className="font-display text-3xl font-bold text-on-surface tabular-nums mt-1">
                {orders.filter((o) => o.status === 'submitted').length}
              </p>
            </div>
            <div className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high">
              <p className="font-label text-xs font-semibold text-on-surface-variant">Ready / Dispatched</p>
              <p className="font-display text-3xl font-bold text-on-surface tabular-nums mt-1">
                {orders.filter((o) => ['acknowledged', 'dispatched'].includes(o.status)).length}
              </p>
            </div>
            <div className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high">
              <p className="font-label text-xs font-semibold text-on-surface-variant">Active offers</p>
              <p className="font-display text-3xl font-bold text-on-surface tabular-nums mt-1">
                {offers.filter((o) => o.status === 'active').length}
              </p>
            </div>
          </div>

          {/* Action Panel if Dispatch / Propose / Reject */}
          {selectedPo && actionMode === 'dispatch' && (
            <form
              onSubmit={submitDispatch}
              className="bg-surface-container-lowest rounded-2xl p-6 border-2 border-secondary flex flex-col gap-4"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="font-headline text-lg font-semibold text-on-surface">
                    Record lot dispatch · {selectedPo.poNumber}
                  </h2>
                  <p className="font-body text-xs text-on-surface-variant">
                    Destination: {selectedPo.buyerName} ({selectedPo.buyerArea}). Store stock increases only after verified store receipt.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActionMode(null)}
                  className="text-xs font-semibold text-on-surface-variant hover:underline"
                >
                  Cancel
                </button>
              </div>

              <div className="overflow-x-auto rounded-xl border border-surface-container">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-surface-container-low">
                    <tr>
                      <th className="px-4 py-2.5 font-label text-xs font-semibold text-on-surface-variant">Medicine</th>
                      <th className="px-4 py-2.5 font-label text-xs font-semibold text-on-surface-variant">Outstanding</th>
                      <th className="px-4 py-2.5 font-label text-xs font-semibold text-on-surface-variant">Dispatch qty</th>
                      <th className="px-4 py-2.5 font-label text-xs font-semibold text-on-surface-variant">Batch lot #</th>
                      <th className="px-4 py-2.5 font-label text-xs font-semibold text-on-surface-variant">Expiry</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container">
                    {selectedPo.lines.map((l) => {
                      const d = dispatchDraft[l.id] || { dispatchedQty: 0, dispatchedLot: '', dispatchedExpiry: '' };
                      const outstanding = Math.max(0, l.orderedQty - l.receivedQty);
                      return (
                        <tr key={l.id}>
                          <td className="px-4 py-3 text-sm font-semibold text-on-surface">{l.medicineName}</td>
                          <td className="px-4 py-3 font-mono text-sm tabular-nums">{outstanding}</td>
                          <td className="px-4 py-3">
                            <input
                              type="number"
                              min={0}
                              max={outstanding}
                              value={d.dispatchedQty}
                              onChange={(e) =>
                                setDispatchDraft((prev) => ({
                                  ...prev,
                                  [l.id]: { ...d, dispatchedQty: Number(e.target.value) },
                                }))
                              }
                              className="w-24 px-2.5 py-1.5 rounded-lg bg-surface-container-low border border-outline-variant font-mono text-sm tabular-nums"
                            />
                          </td>
                          <td className="px-4 py-3">
                            <input
                              type="text"
                              required={d.dispatchedQty > 0}
                              value={d.dispatchedLot}
                              onChange={(e) =>
                                setDispatchDraft((prev) => ({
                                  ...prev,
                                  [l.id]: { ...d, dispatchedLot: e.target.value },
                                }))
                              }
                              className="w-32 px-2.5 py-1.5 rounded-lg bg-surface-container-low border border-outline-variant font-mono text-sm"
                            />
                          </td>
                          <td className="px-4 py-3">
                            <input
                              type="date"
                              required={d.dispatchedQty > 0}
                              value={d.dispatchedExpiry}
                              onChange={(e) =>
                                setDispatchDraft((prev) => ({
                                  ...prev,
                                  [l.id]: { ...d, dispatchedExpiry: e.target.value },
                                }))
                              }
                              className="px-2.5 py-1.5 rounded-lg bg-surface-container-low border border-outline-variant font-mono text-sm"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-6 py-2.5 rounded-full bg-secondary text-on-secondary font-label text-sm font-semibold hover:opacity-90"
                >
                  Confirm lot dispatch
                </button>
              </div>
            </form>
          )}

          {selectedPo && actionMode === 'propose' && (
            <form
              onSubmit={submitProposal}
              className="bg-surface-container-lowest rounded-2xl p-6 border-2 border-warning flex flex-col gap-4"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="font-headline text-lg font-semibold text-on-surface">
                    Propose price or quantity revision · {selectedPo.poNumber}
                  </h2>
                  <p className="font-body text-xs text-on-surface-variant">
                    Changes remain pending until the pharmacy owner accepts.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActionMode(null)}
                  className="text-xs font-semibold text-on-surface-variant hover:underline"
                >
                  Cancel
                </button>
              </div>
              {selectedPo.lines.map((l) => {
                const p = proposalDraft[l.id] || {
                  proposedQty: l.orderedQty,
                  proposedUnitPriceInr: l.quotedUnitPriceInr,
                };
                return (
                  <div key={l.id} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center bg-surface-container-low p-3 rounded-xl">
                    <span className="font-title text-sm font-semibold">{l.medicineName}</span>
                    <label className="flex items-center gap-2 text-xs">
                      <span>Qty</span>
                      <input
                        type="number"
                        min={1}
                        value={p.proposedQty}
                        onChange={(e) =>
                          setProposalDraft((prev) => ({
                            ...prev,
                            [l.id]: { ...p, proposedQty: Number(e.target.value) },
                          }))
                        }
                        className="w-24 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant font-mono"
                      />
                    </label>
                    <label className="flex items-center gap-2 text-xs">
                      <span>Unit ₹</span>
                      <input
                        type="number"
                        step="0.01"
                        min={1}
                        value={p.proposedUnitPriceInr}
                        onChange={(e) =>
                          setProposalDraft((prev) => ({
                            ...prev,
                            [l.id]: { ...p, proposedUnitPriceInr: Number(e.target.value) },
                          }))
                        }
                        className="w-28 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant font-mono"
                      />
                    </label>
                  </div>
                );
              })}
              <input
                type="text"
                placeholder="Reason for revision (e.g. updated supplier rate or partial stock availability)"
                value={changeNote}
                onChange={(e) => setChangeNote(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-6 py-2 rounded-full bg-warning text-white font-label text-xs font-semibold"
                >
                  Send proposal to store owner
                </button>
              </div>
            </form>
          )}

          {selectedPo && actionMode === 'reject' && (
            <form
              onSubmit={submitReject}
              className="bg-surface-container-lowest rounded-2xl p-6 border-2 border-error flex flex-col gap-3"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-headline text-lg font-semibold text-on-surface">
                  Reject purchase order · {selectedPo.poNumber}
                </h2>
                <button
                  type="button"
                  onClick={() => setActionMode(null)}
                  className="text-xs font-semibold text-on-surface-variant"
                >
                  Cancel
                </button>
              </div>
              <input
                type="text"
                required
                placeholder="Mandatory rejection reason (e.g. Manufacturer batch recall / out of stock)"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-5 py-2 rounded-full bg-error text-on-error font-label text-xs font-semibold"
                >
                  Confirm PO rejection
                </button>
              </div>
            </form>
          )}

          {/* Incoming POs Table */}
          <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-container-low">
                <tr>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">PO #</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Pharmacy</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Lines</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">Quoted total</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Status</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm text-on-surface-variant">
                      Loading incoming orders...
                    </td>
                  </tr>
                ) : openOrders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm text-on-surface-variant">
                      No open purchase orders at this time.
                    </td>
                  </tr>
                ) : (
                  openOrders.map((po) => (
                    <tr key={po.id} className="hover:bg-surface-container-low/50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold tabular-nums">{po.poNumber}</td>
                      <td className="px-4 py-3">
                        <p className="font-title text-sm font-semibold text-on-surface">{po.buyerName}</p>
                        <p className="font-body text-xs text-on-surface-variant">{po.buyerArea}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-on-surface-variant">
                        {po.lines.map((l) => `${l.medicineName} (${l.orderedQty})`).join(', ')}
                      </td>
                      <td className="px-4 py-3 font-mono text-sm font-semibold text-right tabular-nums">
                        {formatInr(po.quotedTotalInr)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          variant={
                            po.status === 'dispatched'
                              ? 'success'
                              : po.status === 'change_proposed'
                              ? 'warning'
                              : 'secondary'
                          }
                        >
                          {po.status.replace('_', ' ')}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2 flex-wrap justify-end">
                          {po.status === 'submitted' && (
                            <>
                              <button
                                type="button"
                                onClick={() => acknowledgePo(po)}
                                className="px-3 py-1 rounded-full bg-secondary text-on-secondary font-label text-xs font-semibold"
                              >
                                Acknowledge
                              </button>
                              <button
                                type="button"
                                onClick={() => openPropose(po)}
                                className="px-3 py-1 rounded-full bg-surface-container text-on-surface font-label text-xs font-semibold"
                              >
                                Propose change
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedPo(po);
                                  setActionMode('reject');
                                }}
                                className="font-label text-xs font-semibold text-error hover:underline"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {(po.status === 'acknowledged' || po.status === 'submitted') && (
                            <button
                              type="button"
                              onClick={() => openDispatch(po)}
                              className="px-3 py-1 rounded-full bg-primary text-on-primary font-label text-xs font-semibold"
                            >
                              Dispatch lot
                            </button>
                          )}
                          {po.status === 'dispatched' && (
                            <span className="font-body text-xs text-on-surface-variant">
                              Awaiting store receipt
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'offers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-container-low">
                <tr>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Medicine</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Pack</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">Unit ₹</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">Stock</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Valid until</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {offers.map((o) => (
                  <tr key={o.id}>
                    <td className="px-4 py-3">
                      <p className="font-title text-sm font-semibold text-on-surface">{o.medicineName}</p>
                      <p className="font-body text-xs text-on-surface-variant">{o.strength}</p>
                    </td>
                    <td className="px-4 py-3 font-body text-xs text-on-surface-variant">{o.packSize}</td>
                    <td className="px-4 py-3 font-mono text-sm font-semibold text-right tabular-nums">
                      {formatInr(o.unitPriceInr)}
                    </td>
                    <td className="px-4 py-3 font-mono text-sm text-right tabular-nums">{o.availableQty}</td>
                    <td className="px-4 py-3">
                      <StatusBadge variant={o.status === 'active' ? 'success' : 'error'}>
                        {formatDateShort(o.validUntil)}
                      </StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form
            onSubmit={publishOffer}
            className="lg:col-span-5 bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-3.5"
          >
            <h2 className="font-headline text-lg font-semibold text-on-surface">Publish wholesale offer</h2>
            <input
              type="text"
              required
              placeholder="Medicine name (e.g. Metformin HCl 500mg Tablets)"
              value={medName}
              onChange={(e) => setMedName(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                placeholder="Strength (500 mg)"
                value={strength}
                onChange={(e) => setStrength(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
              />
              <input
                type="text"
                required
                placeholder="Pack size"
                value={packSize}
                onChange={(e) => setPackSize(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="number"
                step="0.01"
                min={1}
                required
                placeholder="Unit price (₹)"
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm"
              />
              <input
                type="number"
                min={1}
                required
                placeholder="Available qty"
                value={availQty}
                onChange={(e) => setAvailQty(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm"
              />
            </div>
            <label className="flex flex-col gap-1">
              <span className="font-body text-xs font-semibold text-on-surface">Offer valid until</span>
              <input
                type="date"
                required
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm"
              />
            </label>
            <button
              type="submit"
              className="w-full py-2.5 rounded-full bg-secondary text-on-secondary font-label text-sm font-semibold hover:opacity-90"
            >
              Publish active offer
            </button>
          </form>
        </div>
      )}

      {activeTab === 'history' && (
        <div className="flex flex-col gap-4">
          <p className="font-body text-xs text-on-surface-variant">
            Showing wholesale fulfillment records for {activeOrg?.name}. Patient identities and store retail financials are excluded per multi-tenant policy.
          </p>
          <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-container-low">
                <tr>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">PO #</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Pharmacy</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Updated</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">PO Total</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {completedOrders.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-sm text-on-surface-variant">
                      No closed or rejected orders yet.
                    </td>
                  </tr>
                ) : (
                  completedOrders.map((po) => (
                    <tr key={po.id}>
                      <td className="px-4 py-3 font-mono text-xs font-semibold tabular-nums">{po.poNumber}</td>
                      <td className="px-4 py-3 text-sm font-semibold text-on-surface">{po.buyerName}</td>
                      <td className="px-4 py-3 font-mono text-xs text-on-surface-variant tabular-nums">
                        {formatDateTimeIst(po.updatedAt)}
                      </td>
                      <td className="px-4 py-3 font-mono text-sm font-semibold text-right tabular-nums">
                        {formatInr(po.quotedTotalInr)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge variant={po.status === 'received' ? 'success' : 'error'}>
                          {po.status}
                        </StatusBadge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'support' && (
        <SupportAlertsView organization={activeOrg} user={user} onProfileUpdated={onProfileUpdated} />
      )}
    </PortalShell>
  );
}
