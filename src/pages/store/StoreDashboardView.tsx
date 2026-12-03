import React from 'react';
import { formatInr, formatTimeRemaining } from '../../lib/format';
import type { AlertNotification, Organization, PurchaseOrder, Reservation } from '../../types';
import { StatusBadge } from '../../components/UiPrimitives';

export interface ReorderSuggestion {
  medicineId: string;
  medicineName: string;
  packSize: string;
  availableStock: number;
  minThreshold: number;
  pendingPoQty: number;
  suggestedQty: number;
  bestOffer: {
    id: string;
    wholesalerId: string;
    wholesalerName: string;
    unitPriceInr: number;
  } | null;
}

export interface StoreDashboardData {
  organization: Organization | null;
  kpis: {
    dailySalesInr: number;
    invoiceCount: number;
    nearExpiryCount: number;
    activeHoldsCount: number;
    awaitingRxCount: number;
    pendingPoCount: number;
    dispatchedPoCount: number;
  };
  alerts: AlertNotification[];
  reservations: Reservation[];
  reorderSuggestions: ReorderSuggestion[];
  dispatchedPOs: PurchaseOrder[];
}

export function StoreDashboardView({
  data,
  canVerifyRx,
  onNavigate,
  onOpenPosWithReservation,
  onDraftPoFromSuggestion,
}: {
  data: StoreDashboardData;
  canVerifyRx: boolean;
  onNavigate: (tab: string) => void;
  onOpenPosWithReservation: (rsv: Reservation) => void;
  onDraftPoFromSuggestion: (s: ReorderSuggestion) => void;
}) {
  const unreadAlerts = data.alerts.filter((a) => !a.read);

  return (
    <div className="flex flex-col gap-6">
      {/* Top 4 KPI Cards */}
      <section aria-label="Daily metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
        <article className="h-full bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col justify-between gap-3">
          <header className="flex items-center justify-between gap-2">
            <h2 className="font-title text-sm font-semibold text-on-surface-variant">Daily sales</h2>
            <span className="material-symbols-outlined text-secondary text-[20px]" aria-hidden="true">
              payments
            </span>
          </header>
          <div>
            <p className="font-mono text-2xl font-semibold text-on-surface tabular-nums">
              {formatInr(data.kpis.dailySalesInr)}
            </p>
            <p className="font-body text-sm text-on-surface-variant mt-1">
              {data.kpis.invoiceCount} committed invoices
            </p>
          </div>
        </article>

        <article className="h-full bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col justify-between gap-3">
          <header className="flex items-center justify-between gap-2">
            <h2 className="font-title text-sm font-semibold text-on-surface-variant">Near expiry</h2>
            <span className="material-symbols-outlined text-warning text-[20px]" aria-hidden="true">
              event_busy
            </span>
          </header>
          <div>
            <p className="font-mono text-2xl font-semibold text-on-surface tabular-nums">
              {data.kpis.nearExpiryCount}
            </p>
            <p className="font-body text-sm text-on-surface-variant mt-1">Expiring within 30 days</p>
          </div>
        </article>

        <article className="h-full bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col justify-between gap-3">
          <header className="flex items-center justify-between gap-2">
            <h2 className="font-title text-sm font-semibold text-on-surface-variant">Active holds</h2>
            <span className="material-symbols-outlined text-primary text-[20px]" aria-hidden="true">
              schedule
            </span>
          </header>
          <div>
            <p className="font-mono text-2xl font-semibold text-on-surface tabular-nums">
              {data.kpis.activeHoldsCount}
            </p>
            <p className="font-body text-sm text-on-surface-variant mt-1">
              {data.kpis.awaitingRxCount} awaiting Rx verification
            </p>
          </div>
        </article>

        <article className="h-full bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col justify-between gap-3">
          <header className="flex items-center justify-between gap-2">
            <h2 className="font-title text-sm font-semibold text-on-surface-variant">Pending POs</h2>
            <span className="material-symbols-outlined text-secondary text-[20px]" aria-hidden="true">
              local_shipping
            </span>
          </header>
          <div>
            <p className="font-mono text-2xl font-semibold text-on-surface tabular-nums">
              {data.kpis.pendingPoCount}
            </p>
            <p className="font-body text-sm text-on-surface-variant mt-1">
              {data.kpis.dispatchedPoCount} dispatched · ready to receive
            </p>
          </div>
        </article>
      </section>

      {/* Main Split: Priority Alerts & Active Patient Reservations */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 cols: Priority Alerts & Reorder Queue */}
        <section className="lg:col-span-7 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-lg font-semibold text-on-surface">
              Priority inventory &amp; expiry alerts
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('alerts')}
              className="font-label text-sm font-semibold text-primary hover:underline"
            >
              View all ({unreadAlerts.length})
            </button>
          </div>

          <div className="flex flex-col gap-3">
            {unreadAlerts.slice(0, 2).map((alert) => (
              <article
                key={alert.id}
                className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex flex-col gap-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      variant={
                        alert.severity === 'error'
                          ? 'error'
                          : alert.severity === 'warning'
                          ? 'warning'
                          : 'secondary'
                      }
                    >
                      {alert.category === 'near_expiry'
                        ? 'Near expiry'
                        : alert.category === 'low_stock'
                        ? 'Low stock'
                        : alert.category === 'po_dispatch'
                        ? 'Dispatched'
                        : 'Action needed'}
                    </StatusBadge>
                    {alert.referenceId && (
                      <span className="font-mono text-xs text-on-surface-variant tabular-nums">
                        {alert.referenceId}
                      </span>
                    )}
                  </div>
                  <h3 className="font-title text-base font-semibold text-on-surface">{alert.title}</h3>
                  <p className="font-body text-sm text-on-surface-variant">{alert.detail}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onNavigate(
                      alert.category === 'near_expiry'
                        ? 'inventory'
                        : alert.category === 'po_dispatch'
                        ? 'procurement'
                        : alert.category === 'rx_pending'
                        ? 'rx'
                        : 'inventory'
                    )
                  }
                  className="px-4 py-2 rounded-full bg-surface-container text-on-surface font-label text-xs font-semibold hover:bg-surface-container-high shrink-0"
                >
                  Inspect
                </button>
              </article>
            ))}

            {data.reorderSuggestions.slice(0, 1).map((sug) => (
              <article
                key={sug.medicineId}
                className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex flex-col gap-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <StatusBadge variant="error">Low stock</StatusBadge>
                    <span className="font-mono text-xs text-on-surface-variant tabular-nums">
                      {sug.availableStock} left / min {sug.minThreshold}
                    </span>
                  </div>
                  <h3 className="font-title text-base font-semibold text-on-surface">{sug.medicineName}</h3>
                  <p className="font-body text-sm text-on-surface-variant">
                    Suggested reorder: {sug.suggestedQty} strips
                    {sug.bestOffer ? ` from ${sug.bestOffer.wholesalerName}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onDraftPoFromSuggestion(sug)}
                  className="px-4 py-2 rounded-full bg-secondary text-on-secondary font-label text-xs font-semibold hover:opacity-90 shrink-0"
                >
                  Draft PO
                </button>
              </article>
            ))}

            {data.dispatchedPOs.slice(0, 1).map((po) => (
              <article
                key={po.id}
                className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex flex-col gap-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <StatusBadge variant="success">Dispatched</StatusBadge>
                    <span className="font-mono text-xs text-on-surface-variant tabular-nums">{po.poNumber}</span>
                  </div>
                  <h3 className="font-title text-base font-semibold text-on-surface">
                    {po.supplierName} delivery arrived
                  </h3>
                  <p className="font-body text-sm text-on-surface-variant">
                    {po.lines.length} line items awaiting batch &amp; expiry check before stock credit
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('procurement')}
                  className="px-4 py-2 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-primary-container shrink-0"
                >
                  Verify receipt
                </button>
              </article>
            ))}
          </div>
        </section>

        {/* Right 5 cols: Patient Reservations & Rx Queue */}
        <section className="lg:col-span-5 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-lg font-semibold text-on-surface">Patient pickup holds</h2>
            <span className="font-mono text-xs text-on-surface-variant tabular-nums">2h hold window</span>
          </div>

          <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-container-low">
                <tr>
                  <th scope="col" className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">
                    Patient / Ref
                  </th>
                  <th scope="col" className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">
                    Status
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right"
                  >
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {data.reservations.filter((r) => ['awaiting_rx', 'confirmed'].includes(r.status)).length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-4 py-8 text-center font-body text-sm text-on-surface-variant">
                      No active patient pickup holds right now.
                    </td>
                  </tr>
                ) : (
                  data.reservations
                    .filter((r) => ['awaiting_rx', 'confirmed'].includes(r.status))
                    .map((rsv) => (
                      <tr key={rsv.id}>
                        <td className="px-4 py-3">
                          <p className="font-title text-sm font-semibold text-on-surface">{rsv.patientName}</p>
                          <p className="font-mono text-xs text-on-surface-variant tabular-nums">
                            {rsv.refCode} ·{' '}
                            {rsv.status === 'confirmed'
                              ? formatTimeRemaining(rsv.holdExpiresAt)
                              : `${rsv.items.length} item`}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge variant={rsv.status === 'confirmed' ? 'success' : 'warning'}>
                            {rsv.status === 'confirmed' ? 'Confirmed' : 'Rx review'}
                          </StatusBadge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {rsv.status === 'awaiting_rx' ? (
                            <button
                              type="button"
                              onClick={() => onNavigate('rx')}
                              className="font-label text-xs font-semibold text-primary hover:underline whitespace-nowrap"
                            >
                              {canVerifyRx ? 'Verify Rx' : 'Rx queue'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onOpenPosWithReservation(rsv)}
                              className="font-label text-xs font-semibold text-secondary hover:underline whitespace-nowrap"
                            >
                              Bill pickup
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
