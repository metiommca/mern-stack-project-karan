import React, { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { formatDateShort, formatDateTimeIst, formatInr } from '../../lib/format';
import type { BatchStock, MedicineMaster, Reservation, SaleInvoice } from '../../types';
import { FeedbackBanner, StatusBadge } from '../../components/UiPrimitives';

interface EnrichedBatch extends BatchStock {
  availableQty: number;
  medicineName: string;
  packSize: string;
  sku: string;
  barcode: string;
  mrpInr: number;
  restriction: 'OTC' | 'RX_REQUIRED' | 'UNDER_REVIEW';
}

interface CartLine {
  medicineId: string;
  medicineName: string;
  packSize: string;
  qty: number;
  unitPriceInr: number;
  rxRequired: boolean;
  fefoLot: string;
  fefoExpiry: string;
  maxAvail: number;
}

export function StorePosViews({
  isOwner,
  canVerifyRx,
  preloadedReservation,
  onClearPreloadedReservation,
}: {
  isOwner: boolean;
  canVerifyRx: boolean;
  preloadedReservation: Reservation | null;
  onClearPreloadedReservation: () => void;
}) {
  const [subTab, setSubTab] = useState<'pos' | 'invoices'>('pos');
  const [batches, setBatches] = useState<EnrichedBatch[]>([]);
  const [medicines, setMedicines] = useState<MedicineMaster[]>([]);
  const [invoices, setInvoices] = useState<SaleInvoice[]>([]);
  const [confirmedReservations, setConfirmedReservations] = useState<Reservation[]>([]);

  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [linkedReservation, setLinkedReservation] = useState<Reservation | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'UPI' | 'Cash' | 'Card'>('UPI');
  const [rxCounterAttestation, setRxCounterAttestation] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => `POS-${Math.floor(1000 + Math.random() * 9000)}`);
  const [committing, setCommitting] = useState(false);

  const [activeInvoice, setActiveInvoice] = useState<SaleInvoice | null>(null);
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [reversalReason, setReversalReason] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function loadPosData() {
    try {
      const [bRes, mRes, iRes, dRes] = await Promise.all([
        apiRequest<{ batches: EnrichedBatch[] }>('/api/store/batches'),
        apiRequest<{ medicines: MedicineMaster[] }>('/api/store/medicines'),
        apiRequest<{ invoices: SaleInvoice[] }>('/api/store/invoices'),
        apiRequest<{ reservations: Reservation[] }>('/api/store/dashboard'),
      ]);
      setBatches(bRes.batches);
      setMedicines(mRes.medicines);
      setInvoices(iRes.invoices);
      if (iRes.invoices.length > 0 && !activeInvoice) {
        setActiveInvoice(iRes.invoices[0]);
      }
      setConfirmedReservations(dRes.reservations.filter((r) => r.status === 'confirmed'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load POS data.');
    }
  }

  useEffect(() => {
    loadPosData();
  }, []);

  useEffect(() => {
    if (preloadedReservation && medicines.length > 0) {
      loadReservationIntoCart(preloadedReservation);
      onClearPreloadedReservation();
    }
  }, [preloadedReservation, medicines]);

  function getFefoInfo(medicineId: string) {
    const eligible = batches
      .filter((b) => b.medicineId === medicineId && b.availableQty > 0)
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
    const totalAvail = eligible.reduce((s, b) => s + b.availableQty, 0);
    return {
      firstBatch: eligible[0] || null,
      totalAvail,
    };
  }

  function addMedicineToCart(med: MedicineMaster) {
    setError(null);
    if (med.restriction === 'UNDER_REVIEW') {
      setError(`${med.name} restriction status is under review and blocked from sale.`);
      return;
    }
    const { firstBatch, totalAvail } = getFefoInfo(med.id);
    if (!firstBatch || totalAvail <= 0) {
      setError(`No eligible non-expired, unquarantined stock for ${med.name}.`);
      return;
    }

    setCart((prev) => {
      const existing = prev.find((c) => c.medicineId === med.id);
      if (existing) {
        if (existing.qty >= totalAvail) {
          setError(`Only ${totalAvail} eligible strips available for ${med.name}.`);
          return prev;
        }
        return prev.map((c) => (c.medicineId === med.id ? { ...c, qty: c.qty + 1 } : c));
      }
      return [
        ...prev,
        {
          medicineId: med.id,
          medicineName: med.name,
          packSize: med.packSize,
          qty: 1,
          unitPriceInr: med.mrpInr,
          rxRequired: med.restriction !== 'OTC',
          fefoLot: firstBatch.lotNumber,
          fefoExpiry: firstBatch.expiryDate,
          maxAvail: totalAvail,
        },
      ];
    });
    setSearch('');
  }

  function loadReservationIntoCart(rsv: Reservation) {
    setError(null);
    setSubTab('pos');
    setLinkedReservation(rsv);
    setCart(
      rsv.items.map((item) => ({
        medicineId: item.medicineId,
        medicineName: item.medicineName,
        packSize: item.packSize,
        qty: item.qty,
        unitPriceInr: item.unitPriceInr,
        rxRequired: item.rxRequired,
        fefoLot: item.allocatedLot || 'HELD-LOT',
        fefoExpiry: 'Reserved hold',
        maxAvail: item.qty,
      }))
    );
    setIdempotencyKey(`POS-${rsv.refCode}`);
  }

  const cartHasRx = cart.some((c) => c.rxRequired);
  const subtotal = cart.reduce((s, c) => s + c.qty * c.unitPriceInr, 0);
  const gstIncluded = subtotal - subtotal / 1.12;

  const searchMatches = search.trim()
    ? medicines.filter((m) => {
        const q = search.toLowerCase();
        return (
          m.name.toLowerCase().includes(q) ||
          m.sku.toLowerCase().includes(q) ||
          m.barcode.includes(q)
        );
      })
    : [];

  async function commitSale() {
    setError(null);
    setSuccess(null);
    setCommitting(true);
    try {
      const res = await apiRequest<{ invoice: SaleInvoice }>('/api/store/pos/commit', {
        method: 'POST',
        body: JSON.stringify({
          idempotencyKey,
          paymentMethod,
          reservationId: linkedReservation?.id,
          rxApprovedNote: canVerifyRx ? 'Pharmacist at counter' : rxCounterAttestation,
          items: cart.map((c) => ({ medicineId: c.medicineId, qty: c.qty })),
        }),
      });
      setActiveInvoice(res.invoice);
      setCart([]);
      setLinkedReservation(null);
      setRxCounterAttestation('');
      setIdempotencyKey(`POS-${Math.floor(1000 + Math.random() * 9000)}`);
      setSuccess(`Committed invoice ${res.invoice.invoiceNumber} (${formatInr(res.invoice.totalInr)}).`);
      setSubTab('invoices');
      await loadPosData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'POS commit failed. Safe to retry with same key.');
    } finally {
      setCommitting(false);
    }
  }

  async function recordReversal(e: React.FormEvent) {
    e.preventDefault();
    if (!activeInvoice) return;
    setError(null);
    setSuccess(null);
    try {
      const res = await apiRequest<{ invoice: SaleInvoice }>(`/api/store/invoices/${activeInvoice.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reversalReason }),
      });
      setActiveInvoice(res.invoice);
      setReversalReason('');
      setSuccess(`Compensating reversal recorded for ${res.invoice.invoiceNumber}; stock quarantined.`);
      await loadPosData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reversal failed.');
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-1 p-1 bg-surface-container-low rounded-full border border-surface-container-high">
          <button
            type="button"
            onClick={() => setSubTab('pos')}
            className={`px-4 py-1.5 rounded-full font-label text-xs font-semibold transition-colors ${
              subTab === 'pos' ? 'bg-on-surface text-surface' : 'text-on-surface-variant'
            }`}
          >
            Counter POS billing
          </button>
          <button
            type="button"
            onClick={() => setSubTab('invoices')}
            className={`px-4 py-1.5 rounded-full font-label text-xs font-semibold transition-colors ${
              subTab === 'invoices' ? 'bg-on-surface text-surface' : 'text-on-surface-variant'
            }`}
          >
            Sales history &amp; reversals ({invoices.length})
          </button>
        </div>
      </div>

      {error && <FeedbackBanner type="error" message={error} onDismiss={() => setError(null)} />}
      {success && <FeedbackBanner type="success" message={success} onDismiss={() => setSuccess(null)} />}

      {/* TAB 1: COUNTER POS BILLING */}
      {subTab === 'pos' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 8 cols: Search + Quick Picks + Cart */}
          <div className="lg:col-span-8 flex flex-col gap-4">
            <div className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col gap-3">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
                <label className="flex-1 flex flex-col gap-1.5">
                  <span className="font-body text-xs font-semibold text-on-surface">
                    Scan barcode or search medicine (FEFO auto-allocated)
                  </span>
                  <div className="relative flex items-center">
                    <span
                      className="material-symbols-outlined absolute left-3.5 text-outline text-[20px]"
                      aria-hidden="true"
                    >
                      qr_code_scanner
                    </span>
                    <input
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && searchMatches.length === 1) {
                          e.preventDefault();
                          addMedicineToCart(searchMatches[0]);
                        }
                      }}
                      placeholder="Scan barcode, SKU, or type medicine name..."
                      className="w-full pl-11 pr-4 py-2.5 rounded-full bg-surface-container-low border border-outline-variant text-sm focus:border-primary focus:outline-none"
                    />
                  </div>
                </label>

                {confirmedReservations.length > 0 && (
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Load confirmed reservation"
                      defaultValue=""
                      onChange={(e) => {
                        const rsv = confirmedReservations.find((r) => r.id === e.target.value);
                        if (rsv) loadReservationIntoCart(rsv);
                      }}
                      className="px-4 py-2.5 rounded-full bg-surface-container text-on-surface font-label text-xs font-semibold"
                    >
                      <option value="" disabled>
                        Load reservation ({confirmedReservations.length})
                      </option>
                      {confirmedReservations.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.refCode} · {r.patientName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Search dropdown or quick-add chips */}
              {searchMatches.length > 0 ? (
                <div className="border-t border-surface-container pt-2 flex flex-col gap-1.5">
                  {searchMatches.map((m) => {
                    const { firstBatch, totalAvail } = getFefoInfo(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => addMedicineToCart(m)}
                        className="w-full text-left px-3.5 py-2.5 rounded-xl bg-surface-container-low hover:bg-surface-container flex items-center justify-between gap-3"
                      >
                        <div>
                          <p className="font-title text-sm font-semibold text-on-surface">{m.name}</p>
                          <p className="font-mono text-xs text-on-surface-variant">
                            {m.sku} · {firstBatch ? `FEFO: ${firstBatch.lotNumber} (Exp ${formatDateShort(firstBatch.expiryDate)})` : 'Out of stock'}
                          </p>
                        </div>
                        <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                          {totalAvail} avail · {formatInr(m.mrpInr)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="font-body text-xs text-on-surface-variant">Quick add:</span>
                  {medicines.slice(0, 4).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => addMedicineToCart(m)}
                      className="px-3 py-1 rounded-full bg-surface-container-low hover:bg-surface-container font-body text-xs font-semibold text-on-surface"
                    >
                      + {m.name.split(' ')[0]} {m.strength}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {linkedReservation && (
              <div className="bg-secondary-container text-on-secondary-container rounded-xl px-4 py-3 flex items-center justify-between">
                <p className="font-body text-sm font-semibold">
                  Billing confirmed hold {linkedReservation.refCode} for {linkedReservation.patientName}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setLinkedReservation(null);
                    setCart([]);
                  }}
                  className="font-label text-xs font-semibold underline"
                >
                  Clear hold
                </button>
              </div>
            )}

            {/* Cart Table */}
            <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead className="bg-surface-container-low">
                  <tr>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">
                      Medicine &amp; FEFO Batch
                    </th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Rx Gate</th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-center">
                      Qty
                    </th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">
                      Amount
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container">
                  {cart.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-10 text-center font-body text-sm text-on-surface-variant">
                        Cart is empty. Scan a barcode, use quick add, or load a confirmed reservation.
                      </td>
                    </tr>
                  ) : (
                    cart.map((item) => (
                      <tr key={item.medicineId}>
                        <td className="px-4 py-3">
                          <p className="font-title text-sm font-semibold text-on-surface">{item.medicineName}</p>
                          <p className="font-mono text-xs text-on-surface-variant tabular-nums">
                            Batch {item.fefoLot} ·{' '}
                            {item.fefoExpiry === 'Reserved hold'
                              ? 'Reserved hold'
                              : `Exp ${formatDateShort(item.fefoExpiry)}`}{' '}
                            · {formatInr(item.unitPriceInr)}/strip
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          {item.rxRequired ? (
                            <StatusBadge variant={linkedReservation || canVerifyRx || rxCounterAttestation ? 'success' : 'warning'}>
                              {linkedReservation || canVerifyRx || rxCounterAttestation ? 'Rx verified' : 'Rx needed'}
                            </StatusBadge>
                          ) : (
                            <span className="font-body text-xs text-on-surface-variant">OTC</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              aria-label="Decrease quantity"
                              disabled={Boolean(linkedReservation)}
                              onClick={() =>
                                setCart((prev) =>
                                  prev
                                    .map((c) =>
                                      c.medicineId === item.medicineId ? { ...c, qty: c.qty - 1 } : c
                                    )
                                    .filter((c) => c.qty > 0)
                                )
                              }
                              className="w-6 h-6 rounded-full bg-surface-container text-on-surface font-mono text-xs disabled:opacity-40"
                            >
                              -
                            </button>
                            <span className="font-mono text-sm font-semibold tabular-nums w-6 text-center">
                              {item.qty}
                            </span>
                            <button
                              type="button"
                              aria-label="Increase quantity"
                              disabled={Boolean(linkedReservation) || item.qty >= item.maxAvail}
                              onClick={() =>
                                setCart((prev) =>
                                  prev.map((c) =>
                                    c.medicineId === item.medicineId ? { ...c, qty: c.qty + 1 } : c
                                  )
                                )
                              }
                              className="w-6 h-6 rounded-full bg-surface-container text-on-surface font-mono text-xs disabled:opacity-40"
                            >
                              +
                            </button>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-sm font-semibold text-on-surface tabular-nums">
                          {formatInr(item.qty * item.unitPriceInr)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right 4 cols: Invoice Summary & Rx Gate */}
          <aside className="lg:col-span-4 bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-headline text-lg font-semibold text-on-surface">Invoice</h2>
              <span className="font-mono text-xs text-on-surface-variant tabular-nums">Key {idempotencyKey}</span>
            </div>

            {cartHasRx && (
              <div
                className={`rounded-xl p-3 flex flex-col gap-2 ${
                  linkedReservation || canVerifyRx
                    ? 'bg-success-container text-on-success-container'
                    : 'bg-warning-container text-on-warning-container'
                }`}
              >
                <div className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
                    {linkedReservation || canVerifyRx ? 'verified' : 'gpp_maybe'}
                  </span>
                  <div className="text-xs">
                    <p className="font-label font-semibold">
                      {linkedReservation
                        ? 'Reservation prescription approved'
                        : canVerifyRx
                        ? 'Authorized pharmacist sign-off active'
                        : 'Counter pharmacist Rx sign-off required'}
                    </p>
                    {!linkedReservation && !canVerifyRx && (
                      <p className="mt-0.5">
                        Enter supervising pharmacist verification note/ID before dispensing Schedule H items.
                      </p>
                    )}
                  </div>
                </div>
                {!linkedReservation && !canVerifyRx && (
                  <input
                    type="text"
                    placeholder="e.g. Verified by Rohan Joshi (MSC-PH-48219)"
                    value={rxCounterAttestation}
                    onChange={(e) => setRxCounterAttestation(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-surface-container-lowest text-on-surface text-xs border border-outline-variant"
                  />
                )}
              </div>
            )}

            <div className="flex flex-col gap-2 py-3 border-y border-surface-container">
              <div className="flex items-center justify-between text-sm text-on-surface-variant">
                <span>Subtotal ({cart.reduce((s, c) => s + c.qty, 0)} strips)</span>
                <span className="font-mono text-on-surface tabular-nums">{formatInr(subtotal)}</span>
              </div>
              <div className="flex items-center justify-between text-sm text-on-surface-variant">
                <span>GST (12% incl.)</span>
                <span className="font-mono text-on-surface tabular-nums">{formatInr(gstIncluded)}</span>
              </div>
              <div className="flex items-center justify-between pt-2">
                <span className="font-title text-base font-semibold text-on-surface">Total payable</span>
                <span className="font-mono text-xl font-semibold text-on-surface tabular-nums">
                  {formatInr(subtotal)}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="font-body text-xs font-semibold text-on-surface-variant">Counter payment method</span>
              <div className="grid grid-cols-3 gap-1.5">
                {(['UPI', 'Cash', 'Card'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentMethod(m)}
                    className={`py-2 rounded-full font-label text-xs font-semibold transition-colors ${
                      paymentMethod === m
                        ? 'bg-secondary text-on-secondary'
                        : 'bg-surface-container text-on-surface hover:bg-surface-container-high'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              disabled={committing || cart.length === 0}
              onClick={commitSale}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-primary-container disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                print
              </span>
              <span>{committing ? 'Committing sale...' : 'Complete & print'}</span>
            </button>
          </aside>
        </div>
      )}

      {/* TAB 2: INVOICE DETAIL, SALES HISTORY & COMPENSATING REVERSALS */}
      {subTab === 'invoices' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 7 cols: Searchable Sales History & Printable Invoice */}
          <div className="lg:col-span-7 flex flex-col gap-4">
            <div className="bg-surface-container-lowest rounded-2xl p-4 border border-surface-container-high flex items-center gap-3 no-print">
              <span className="material-symbols-outlined text-outline text-[20px]">search</span>
              <input
                type="search"
                value={invoiceSearch}
                onChange={(e) => setInvoiceSearch(e.target.value)}
                placeholder="Filter invoices by number, staff, or payment..."
                className="flex-1 bg-transparent text-sm focus:outline-none"
              />
            </div>

            <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-hidden no-print">
              <table className="w-full text-left border-collapse">
                <thead className="bg-surface-container-low">
                  <tr>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Invoice</th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Staff / Pay</th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Status</th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container">
                  {invoices
                    .filter((inv) => {
                      if (!invoiceSearch.trim()) return true;
                      const q = invoiceSearch.toLowerCase();
                      return (
                        inv.invoiceNumber.toLowerCase().includes(q) ||
                        inv.staffName.toLowerCase().includes(q) ||
                        inv.paymentMethod.toLowerCase().includes(q)
                      );
                    })
                    .map((inv) => (
                      <tr
                        key={inv.id}
                        onClick={() => setActiveInvoice(inv)}
                        className={`cursor-pointer transition-colors ${
                          activeInvoice?.id === inv.id ? 'bg-surface-container-low' : 'hover:bg-surface-container-low/60'
                        }`}
                      >
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-on-surface">
                          {inv.invoiceNumber}
                        </td>
                        <td className="px-4 py-3 text-xs text-on-surface-variant">
                          {inv.staffName} · {inv.paymentMethod}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge variant={inv.status === 'committed' ? 'success' : 'error'}>
                            {inv.status === 'committed' ? 'Committed' : 'Reversed'}
                          </StatusBadge>
                        </td>
                        <td className="px-4 py-3 font-mono text-sm font-semibold text-right tabular-nums">
                          {formatInr(inv.totalInr)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>

            {/* Selected Immutable Invoice Card */}
            {activeInvoice && (
              <section className="bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-4">
                <div className="flex items-start justify-between border-b border-surface-container pb-4">
                  <div>
                    <h2 className="font-headline text-lg font-semibold text-on-surface">{activeInvoice.storeName}</h2>
                    <p className="font-body text-xs text-on-surface-variant">
                      {activeInvoice.storeAddress} · DL #{activeInvoice.drugLicenseNumber}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-sm font-semibold text-on-surface tabular-nums">
                      #{activeInvoice.invoiceNumber}
                    </p>
                    <p className="font-mono text-xs text-on-surface-variant tabular-nums">
                      {formatDateTimeIst(activeInvoice.createdAt)}
                    </p>
                  </div>
                </div>

                <table className="w-full text-left border-collapse">
                  <thead className="bg-surface-container-low">
                    <tr>
                      <th className="px-3 py-2 font-label text-xs font-semibold text-on-surface-variant">
                        Item &amp; Batch
                      </th>
                      <th className="px-3 py-2 font-label text-xs font-semibold text-on-surface-variant text-right">
                        Qty
                      </th>
                      <th className="px-3 py-2 font-label text-xs font-semibold text-on-surface-variant text-right">
                        Total
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container">
                    {activeInvoice.lines.map((l, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2.5">
                          <p className="font-title text-sm font-semibold text-on-surface">{l.medicineName}</p>
                          <p className="font-mono text-xs text-on-surface-variant">
                            {l.lotNumber} · Exp {formatDateShort(l.expiryDate)}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-sm text-right tabular-nums">{l.qty}</td>
                        <td className="px-3 py-2.5 font-mono text-sm text-right tabular-nums">
                          {formatInr(l.lineTotalInr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="flex items-center justify-between pt-2 border-t border-surface-container">
                  <span className="font-body text-xs text-on-surface-variant">
                    Paid via {activeInvoice.paymentMethod} at counter · Staff: {activeInvoice.staffName}
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-xl font-semibold text-on-surface tabular-nums">
                      {formatInr(activeInvoice.totalInr)}
                    </span>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="no-print px-4 py-1.5 rounded-full bg-surface-container text-on-surface font-label text-xs font-semibold hover:bg-surface-container-high"
                    >
                      Print
                    </button>
                  </div>
                </div>
              </section>
            )}
          </div>

          {/* Right 5 cols: Compensating Reversal Action */}
          {activeInvoice && (
            <aside className="lg:col-span-5 bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-4 no-print">
              <div>
                <h2 className="font-headline text-lg font-semibold text-on-surface">Compensating reversal</h2>
                <p className="font-body text-sm text-on-surface-variant mt-1">
                  Original invoice remains immutable. Returned stock is quarantined by default and never becomes automatically saleable.
                </p>
              </div>

              {activeInvoice.status === 'reversed' ? (
                <div className="bg-error-container text-on-error-container rounded-xl p-4 text-sm">
                  <p className="font-semibold">Already reversed by {activeInvoice.reversedByName}</p>
                  <p className="mt-1 text-xs">Reason: {activeInvoice.reversalReason}</p>
                </div>
              ) : !isOwner ? (
                <p className="font-body text-sm text-on-surface-variant bg-surface-container-low rounded-xl p-4">
                  Only the verified Store Owner may authorize a compensating sale reversal.
                </p>
              ) : (
                <form onSubmit={recordReversal} className="flex flex-col gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="font-body text-xs font-semibold text-on-surface">Audit reason (required)</span>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Customer returned unopened strip"
                      value={reversalReason}
                      onChange={(e) => setReversalReason(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
                    />
                  </label>

                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-full bg-error-container text-on-error-container font-label text-sm font-semibold hover:opacity-90"
                  >
                    Record reversal &amp; quarantine
                  </button>
                </form>
              )}
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
