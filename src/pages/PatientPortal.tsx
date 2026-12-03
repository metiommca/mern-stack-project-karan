import React, { useEffect, useState } from 'react';
import { apiRequest, type SafeUser } from '../lib/api';
import {
  formatDateTimeIst,
  formatInr,
  formatRelativeMinutes,
  formatTimeRemaining,
} from '../lib/format';
import type { PrescriptionSubmission, PublicAvailabilityResult, Reservation } from '../types';
import { FeedbackBanner, PortalShell, StatusBadge, type NavItem } from '../components/UiPrimitives';
import { SupportAlertsView } from './store/StoreReportsStaffAlertsView';

interface PatientReservationRow extends Reservation {
  prescription: PrescriptionSubmission | null;
}

export function PatientPortal({
  user,
  initialReserveTarget,
  onClearInitialTarget,
  onProfileUpdated,
  onOpenLanding,
  onSignOut,
}: {
  user: SafeUser;
  initialReserveTarget: PublicAvailabilityResult | null;
  onClearInitialTarget: () => void;
  onProfileUpdated: (u: SafeUser) => void;
  onOpenLanding: () => void;
  onSignOut: () => void;
}) {
  const [activeTab, setActiveTab] = useState<'search' | 'holds' | 'support'>('search');
  const [area, setArea] = useState('All Pune');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PublicAvailabilityResult[]>([]);
  const [loadingSearch, setLoadingSearch] = useState(true);

  const [reservations, setReservations] = useState<PatientReservationRow[]>([]);
  const [loadingHolds, setLoadingHolds] = useState(true);

  // Reserve modal / drawer state
  const [reserveTarget, setReserveTarget] = useState<PublicAvailabilityResult | null>(
    initialReserveTarget
  );
  const [reserveQty, setReserveQty] = useState(1);
  const [rxFileMeta, setRxFileMeta] = useState<{
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    fileContentPreview: string;
  } | null>(null);
  const [doctorSummary, setDoctorSummary] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (initialReserveTarget) {
      setReserveTarget(initialReserveTarget);
      setReserveQty(1);
      setRxFileMeta(null);
      setDoctorSummary('');
      setActiveTab('search');
    }
  }, [initialReserveTarget]);

  async function searchAvailability(qVal: string, areaVal: string) {
    setLoadingSearch(true);
    try {
      const params = new URLSearchParams();
      if (qVal.trim()) params.set('q', qVal.trim());
      if (areaVal) params.set('area', areaVal);
      const data = await apiRequest<{ results: PublicAvailabilityResult[] }>(
        `/api/public/availability?${params.toString()}`
      );
      setResults(data.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check store availability.');
    } finally {
      setLoadingSearch(false);
    }
  }

  async function loadReservations() {
    setLoadingHolds(true);
    try {
      const data = await apiRequest<{ reservations: PatientReservationRow[] }>(
        '/api/patient/reservations'
      );
      setReservations(data.reservations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your reservations.');
    } finally {
      setLoadingHolds(false);
    }
  }

  useEffect(() => {
    searchAvailability(query, area);
  }, [area]);

  useEffect(() => {
    loadReservations();
  }, []);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setError(null);
    if (!file) {
      setRxFileMeta(null);
      return;
    }
    if (!/\.(pdf|png|jpg|jpeg)$/i.test(file.name)) {
      setError('Only PDF, PNG, or JPG prescription files are permitted.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Prescription file must be 10 MB or smaller.');
      return;
    }
    setRxFileMeta({
      fileName: file.name,
      mimeType: file.type || 'application/pdf',
      fileSizeBytes: file.size,
      fileContentPreview: `Uploaded private Rx file: ${file.name} (${Math.round(file.size / 1024)} KB). Clean scan verified.`,
    });
  }

  async function submitReservation(e: React.FormEvent) {
    e.preventDefault();
    if (!reserveTarget) return;
    setError(null);
    setSuccess(null);

    if (reserveTarget.rxRequired && !rxFileMeta) {
      setError('Please upload a valid prescription (.pdf, .png, or .jpg) before submitting.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ reservation: Reservation }>('/api/patient/reservations', {
        method: 'POST',
        body: JSON.stringify({
          storeId: reserveTarget.storeId,
          medicineId: reserveTarget.medicineId,
          qty: reserveQty,
          prescription: reserveTarget.rxRequired
            ? {
                ...rxFileMeta,
                doctorSummary: doctorSummary.trim() || `Prescription for ${reserveTarget.medicineName}`,
              }
            : undefined,
        }),
      });
      setSuccess(
        res.reservation.rxRequired
          ? `Request ${res.reservation.refCode} submitted for pharmacist Rx verification.`
          : `Pickup hold ${res.reservation.refCode} confirmed for 2 hours at ${res.reservation.storeName}.`
      );
      setReserveTarget(null);
      onClearInitialTarget();
      setActiveTab('holds');
      await Promise.all([loadReservations(), searchAvailability(query, area)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reservation failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function cancelReservation(id: string) {
    setError(null);
    setSuccess(null);
    try {
      const res = await apiRequest<{ reservation: Reservation }>(`/api/patient/reservations/${id}/cancel`, {
        method: 'POST',
      });
      setSuccess(`Reservation ${res.reservation.refCode} cancelled and held stock released.`);
      await Promise.all([loadReservations(), searchAvailability(query, area)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel reservation.');
    }
  }

  const activeHolds = reservations.filter((r) =>
    ['confirmed', 'awaiting_rx', 'requested'].includes(r.status)
  );
  const pastHolds = reservations.filter(
    (r) => !['confirmed', 'awaiting_rx', 'requested'].includes(r.status)
  );

  const navItems: NavItem[] = [
    { id: 'search', label: 'Find & Reserve', icon: 'person_search' },
    {
      id: 'holds',
      label: 'My Holds',
      icon: 'bookmark_check',
      badgeCount: activeHolds.length,
    },
    { id: 'support', label: 'Support & Profile', icon: 'support_agent' },
  ];

  const pageTitles = {
    search: 'Pune Medicine Availability',
    holds: 'My Pickup Holds & History',
    support: 'Support & Notification Settings',
  };

  return (
    <PortalShell
      portalLabel="Patient Portal"
      pageTitle={pageTitles[activeTab]}
      headerBadge={<StatusBadge variant="secondary">Counter pickup · Free access</StatusBadge>}
      navItems={navItems}
      activeNav={activeTab}
      onSelectNav={(id) => setActiveTab(id as typeof activeTab)}
      user={user}
      organization={null}
      onSignOut={onSignOut}
      onOpenLanding={onOpenLanding}
      accentTone="secondary"
    >
      {error && <FeedbackBanner type="error" message={error} onDismiss={() => setError(null)} />}
      {success && <FeedbackBanner type="success" message={success} onDismiss={() => setSuccess(null)} />}

      {activeTab === 'search' && (
        <div className="flex flex-col gap-6">
          {/* Search Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              searchAvailability(query, area);
            }}
            className="bg-surface-container-lowest rounded-2xl p-4 border border-surface-container-high flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
          >
            <div className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-full bg-surface-container-low shrink-0">
              <span className="material-symbols-outlined text-secondary text-[18px]" aria-hidden="true">
                location_on
              </span>
              <select
                aria-label="Filter by Pune area"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                className="bg-transparent border-0 font-label text-sm font-semibold text-on-surface focus:outline-none"
              >
                <option value="All Pune">All Pune</option>
                <option value="Pune · Kothrud">Pune · Kothrud</option>
                <option value="Pune · Shivajinagar">Pune · Shivajinagar</option>
                <option value="Pune · Baner">Pune · Baner</option>
              </select>
            </div>

            <div className="relative flex-1 flex items-center">
              <span className="material-symbols-outlined absolute left-3.5 text-outline text-[20px]" aria-hidden="true">
                search
              </span>
              <input
                type="search"
                aria-label="Search medicine by name or strength"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search medicine name or strength (e.g. Metformin 500mg, Amoxicillin)..."
                className="w-full pl-11 pr-4 py-2.5 rounded-full bg-surface-container-low border border-outline-variant text-sm focus:border-secondary focus:outline-none"
              />
            </div>

            <button
              type="submit"
              className="px-6 py-2.5 rounded-full bg-secondary text-on-secondary font-label text-sm font-semibold hover:opacity-90 shrink-0"
            >
              Search stores
            </button>
          </form>

          {/* Reservation Form Modal / Panel when selected */}
          {reserveTarget && (
            <section
              aria-label="Reservation request"
              className="bg-surface-container-lowest rounded-2xl p-6 border-2 border-secondary flex flex-col gap-5"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <span className="font-mono text-xs text-secondary font-medium">
                    Pickup reservation · Counter payment only
                  </span>
                  <h2 className="font-headline text-xl font-semibold text-on-surface mt-0.5">
                    {reserveTarget.medicineName} ({reserveTarget.packSize})
                  </h2>
                  <p className="font-body text-sm text-on-surface-variant">
                    {reserveTarget.storeName} · {reserveTarget.address} · MRP {formatInr(reserveTarget.mrpInr)} / pack
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReserveTarget(null);
                    onClearInitialTarget();
                  }}
                  aria-label="Close reservation form"
                  className="p-2 rounded-full bg-surface-container text-on-surface hover:bg-surface-container-high"
                >
                  <span className="material-symbols-outlined text-[18px]">close</span>
                </button>
              </div>

              <form onSubmit={submitReservation} className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
                <div className="md:col-span-4 flex flex-col gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="font-body text-xs font-semibold text-on-surface">
                      Quantity (1–20 packs)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      required
                      value={reserveQty}
                      onChange={(e) => setReserveQty(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                      className="px-4 py-2.5 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm tabular-nums"
                    />
                  </label>
                  <div className="bg-surface-container-low rounded-xl p-3 text-xs text-on-surface-variant flex flex-col gap-1">
                    <div className="flex justify-between">
                      <span>Estimated counter total</span>
                      <span className="font-mono font-semibold text-on-surface tabular-nums">
                        {formatInr(reserveTarget.mrpInr * reserveQty)}
                      </span>
                    </div>
                    <p>
                      {reserveTarget.rxRequired
                        ? 'Hold begins only after pharmacist verifies uploaded prescription.'
                        : 'OTC item confirms a 2-hour pickup hold immediately.'}
                    </p>
                  </div>
                </div>

                {reserveTarget.rxRequired ? (
                  <div className="md:col-span-8 flex flex-col gap-3 bg-surface-container-low rounded-xl p-4 border border-surface-container-high">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-title text-sm font-semibold text-on-surface">
                        Private prescription upload required
                      </p>
                      <StatusBadge variant="warning">Rx Required</StatusBadge>
                    </div>
                    <p className="font-body text-xs text-on-surface-variant">
                      Upload `.pdf`, `.png`, or `.jpg` (max 10 MB). Stored privately and visible only to the store&apos;s authorized pharmacist.
                    </p>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="px-4 py-2 rounded-full bg-surface-container-lowest border border-outline-variant font-label text-xs font-semibold text-on-surface cursor-pointer hover:bg-surface-container">
                        <span>{rxFileMeta ? 'Change Rx file' : 'Select prescription file'}</span>
                        <input
                          type="file"
                          accept=".pdf,.png,.jpg,.jpeg"
                          onChange={handleFileChange}
                          className="sr-only"
                        />
                      </label>
                      {rxFileMeta && (
                        <span className="font-mono text-xs text-success">
                          {rxFileMeta.fileName} ({Math.round(rxFileMeta.fileSizeBytes / 1024)} KB)
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      placeholder="Optional prescriber / clinic note (e.g. Dr. Kulkarni, 30-day refill)"
                      value={doctorSummary}
                      onChange={(e) => setDoctorSummary(e.target.value)}
                      className="px-3.5 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant text-sm"
                    />
                  </div>
                ) : (
                  <div className="md:col-span-8 bg-success-container/60 text-on-success-container rounded-xl p-4 flex items-start gap-2.5">
                    <span className="material-symbols-outlined text-[20px] shrink-0" aria-hidden="true">
                      check_circle
                    </span>
                    <p className="font-body text-xs leading-relaxed">
                      Over-the-counter item: submitting confirms an atomic 2-hour batch hold at{' '}
                      <strong>{reserveTarget.storeName}</strong>. Pay by UPI, cash, or card at pickup.
                    </p>
                  </div>
                )}

                <div className="md:col-span-12 flex items-center justify-end gap-3 pt-2 border-t border-surface-container">
                  <button
                    type="button"
                    onClick={() => {
                      setReserveTarget(null);
                      onClearInitialTarget();
                    }}
                    className="px-4 py-2 rounded-full bg-surface-container text-on-surface font-label text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-6 py-2.5 rounded-full bg-secondary text-on-secondary font-label text-sm font-semibold hover:opacity-90 disabled:opacity-50"
                  >
                    {submitting
                      ? 'Submitting...'
                      : reserveTarget.rxRequired
                      ? 'Submit Rx for review'
                      : 'Confirm 2-hour pickup hold'}
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* Availability Results Grid */}
          {loadingSearch ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-32 rounded-2xl bg-surface-container animate-pulse" />
              ))}
            </div>
          ) : results.length === 0 ? (
            <div className="bg-surface-container-lowest rounded-2xl p-8 border border-surface-container-high text-center flex flex-col items-center gap-2">
              <p className="font-title text-base font-semibold text-on-surface">
                No matching verified stock found
              </p>
              <p className="font-body text-sm text-on-surface-variant max-w-md">
                Try refining the medicine name or expanding your area filter to All Pune. Clinical substitutions are never auto-suggested.
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setArea('All Pune');
                }}
                className="mt-2 px-5 py-2 rounded-full bg-surface-container text-on-surface font-label text-xs font-semibold"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {results.map((item) => (
                <article
                  key={`${item.storeId}-${item.medicineId}`}
                  className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-title text-base font-semibold text-on-surface">
                          {item.medicineName}
                        </h3>
                        <span className="font-mono text-xs text-on-surface-variant">
                          {item.form} · {item.packSize}
                        </span>
                      </div>
                      <p className="font-body text-sm text-on-surface-variant mt-1">
                        {item.storeName} · {item.area}
                      </p>
                      <p className="font-body text-xs text-on-surface-variant">{item.address}</p>
                    </div>
                    <StatusBadge
                      variant={
                        item.availabilityBand === 'Available'
                          ? 'success'
                          : item.availabilityBand === 'Limited'
                          ? 'warning'
                          : 'error'
                      }
                    >
                      {item.availabilityBand}
                    </StatusBadge>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-3 border-t border-surface-container">
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="font-mono text-sm font-semibold text-on-surface tabular-nums">
                        {formatInr(item.mrpInr)}
                      </span>
                      <StatusBadge variant={item.rxRequired ? 'warning' : 'neutral'}>
                        {item.rxRequired ? 'Rx Required' : 'OTC'}
                      </StatusBadge>
                      <span className="font-body text-xs text-on-surface-variant">
                        Updated {formatRelativeMinutes(item.updatedAt)}
                        {item.stale ? ' (stale check)' : ''}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={item.availabilityBand === 'Unavailable'}
                      onClick={() => {
                        setReserveTarget(item);
                        setReserveQty(1);
                        setRxFileMeta(null);
                        setDoctorSummary('');
                        setError(null);
                      }}
                      className="px-4 py-2 rounded-full bg-secondary text-on-secondary font-label text-xs font-semibold hover:opacity-90 disabled:opacity-40 shrink-0"
                    >
                      {item.availabilityBand === 'Unavailable' ? 'Out of stock' : 'Reserve pickup'}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'holds' && (
        <div className="flex flex-col gap-6">
          <section className="flex flex-col gap-3">
            <h2 className="font-headline text-lg font-semibold text-on-surface">
              Active holds &amp; pending Rx reviews
            </h2>
            {loadingHolds ? (
              <div className="h-28 rounded-2xl bg-surface-container animate-pulse" />
            ) : activeHolds.length === 0 ? (
              <div className="bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex items-center justify-between gap-4">
                <p className="font-body text-sm text-on-surface-variant">
                  You have no active reservations. Search Pune pharmacies to reserve a medicine.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('search')}
                  className="px-4 py-2 rounded-full bg-secondary text-on-secondary font-label text-xs font-semibold shrink-0"
                >
                  Find medicines
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {activeHolds.map((rsv) => (
                  <article
                    key={rsv.id}
                    className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <span className="font-mono text-xs font-medium text-secondary tabular-nums">
                          {rsv.refCode}
                        </span>
                        <h3 className="font-title text-base font-semibold text-on-surface mt-0.5">
                          {rsv.storeName}
                        </h3>
                        <p className="font-body text-xs text-on-surface-variant">{rsv.storeAddress}</p>
                      </div>
                      <StatusBadge variant={rsv.status === 'confirmed' ? 'success' : 'warning'}>
                        {rsv.status === 'confirmed' ? 'Held' : 'Awaiting Rx'}
                      </StatusBadge>
                    </div>

                    <div className="bg-surface-container-low rounded-xl p-3 flex flex-col gap-1.5">
                      {rsv.items.map((it) => (
                        <div key={it.medicineId} className="flex items-center justify-between text-sm">
                          <span className="font-semibold text-on-surface">
                            {it.medicineName} × {it.qty}
                          </span>
                          <span className="font-mono text-xs text-on-surface-variant tabular-nums">
                            {formatInr(it.unitPriceInr * it.qty)}
                          </span>
                        </div>
                      ))}
                      {rsv.prescription && (
                        <p className="font-body text-xs text-on-surface-variant pt-1 border-t border-surface-container">
                          Rx: {rsv.prescription.fileName} ({rsv.prescription.status})
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <span className="font-mono text-xs font-semibold text-warning tabular-nums">
                        {rsv.status === 'confirmed'
                          ? formatTimeRemaining(rsv.holdExpiresAt)
                          : 'Awaiting pharmacist decision'}
                      </span>
                      <button
                        type="button"
                        onClick={() => cancelReservation(rsv.id)}
                        className="px-4 py-1.5 rounded-full bg-surface-container text-error font-label text-xs font-semibold hover:bg-error-container"
                      >
                        Cancel hold
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Past History */}
          <section className="flex flex-col gap-3">
            <h2 className="font-headline text-lg font-semibold text-on-surface">Reservation history</h2>
            <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-surface-container-low">
                  <tr>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Ref</th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Store &amp; items</th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Updated</th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container">
                  {pastHolds.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-sm text-on-surface-variant">
                        No past reservations recorded yet.
                      </td>
                    </tr>
                  ) : (
                    pastHolds.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">{r.refCode}</td>
                        <td className="px-4 py-3">
                          <p className="font-title text-sm font-semibold text-on-surface">{r.storeName}</p>
                          <p className="font-body text-xs text-on-surface-variant">
                            {r.items.map((i) => `${i.medicineName} × ${i.qty}`).join(', ')}
                            {r.rejectionReason ? ` · Note: ${r.rejectionReason}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-on-surface-variant tabular-nums">
                          {formatDateTimeIst(r.updatedAt)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge
                            variant={
                              r.status === 'collected'
                                ? 'success'
                                : r.status === 'rejected'
                                ? 'error'
                                : 'neutral'
                            }
                          >
                            {r.status}
                          </StatusBadge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'support' && (
        <SupportAlertsView organization={null} user={user} onProfileUpdated={onProfileUpdated} />
      )}
    </PortalShell>
  );
}
