import React, { useEffect, useState } from 'react';
import { apiRequest, type SafeUser } from '../lib/api';
import { formatInr, formatRelativeMinutes } from '../lib/format';
import type { PublicAvailabilityResult } from '../types';
import { StatusBadge } from '../components/UiPrimitives';

export function LandingPage({
  user,
  onNavigateAuth,
  onOpenPortal,
  onSelectMedicineForReserve,
}: {
  user: SafeUser | null;
  onNavigateAuth: (mode?: 'signin' | 'register') => void;
  onOpenPortal: () => void;
  onSelectMedicineForReserve: (result: PublicAvailabilityResult) => void;
}) {
  const [area, setArea] = useState('Pune · Kothrud');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PublicAvailabilityResult[]>([]);
  const [storeCount, setStoreCount] = useState(3);
  const [wholesalerCount, setWholesalerCount] = useState(3);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function fetchAvailability(qVal: string, areaVal: string) {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (qVal.trim()) params.set('q', qVal.trim());
      if (areaVal) params.set('area', areaVal);
      const data = await apiRequest<{
        results: PublicAvailabilityResult[];
        verifiedStoreCount: number;
        verifiedWholesalerCount: number;
      }>(`/api/public/availability?${params.toString()}`);
      setResults(data.results);
      setStoreCount(data.verifiedStoreCount);
      setWholesalerCount(data.verifiedWholesalerCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load availability');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchAvailability('', area);
  }, [area]);

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-surface border-b border-surface-container-high">
        <div className="max-w-[1280px] mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-headline text-lg font-bold tracking-tight text-on-surface whitespace-nowrap shrink-0 flex items-center gap-2.5"
          >
            <span className="w-8 h-8 rounded-full bg-primary text-on-primary inline-flex items-center justify-center">
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                medication
              </span>
            </span>
            <span>MediStock</span>
          </a>

          <nav aria-label="Primary" className="hidden md:flex items-center gap-6 text-sm font-medium text-on-surface-variant">
            <a href="#availability" className="hover:text-on-surface hover:underline transition-colors whitespace-nowrap shrink-0">
              Check availability
            </a>
            <a href="#portals" className="hover:text-on-surface hover:underline transition-colors whitespace-nowrap shrink-0">
              Portals
            </a>
            <a href="#safety" className="hover:text-on-surface hover:underline transition-colors whitespace-nowrap shrink-0">
              Safety &amp; FEFO
            </a>
            <button
              type="button"
              onClick={() => onNavigateAuth('register')}
              className="hover:text-on-surface hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Register partner
            </button>
          </nav>

          <div className="shrink-0">
            {user ? (
              <button
                type="button"
                onClick={onOpenPortal}
                className="px-5 py-2.5 rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-primary-container transition-colors whitespace-nowrap shrink-0"
              >
                Open workspace
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigateAuth('signin')}
                className="px-6 py-2.5 rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-primary-container transition-colors whitespace-nowrap shrink-0"
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero & City Medicine Availability Lookup */}
        <section className="max-w-[1280px] mx-auto px-6 pt-12 pb-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 flex flex-col gap-6">
            <p className="font-body text-sm font-semibold text-success flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                verified_user
              </span>
              <span>
                Pune Pilot · {storeCount} verified pharmacies · {wholesalerCount} licensed wholesalers
              </span>
            </p>

            <h1 className="font-display text-3xl sm:text-5xl font-bold text-on-surface tracking-tight leading-tight text-balance">
              Batch-accurate pharmacy stock and local medicine reservations.
            </h1>

            <p className="font-body text-base text-on-surface-variant max-w-prose leading-relaxed">
              MediStock connects neighborhood medical stores, patients, and wholesalers in one tenant-isolated
              ledger—enforcing FEFO expiry control, pharmacist prescription review, and 2-hour pickup holds.
            </p>

            {/* Quick Availability Search Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                fetchAvailability(query, area);
              }}
              className="bg-surface-container-lowest rounded-2xl p-3 border border-surface-container-high flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
            >
              <div className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-surface-container-low shrink-0">
                <span className="material-symbols-outlined text-secondary text-[18px]" aria-hidden="true">
                  location_on
                </span>
                <select
                  aria-label="Select Pune area"
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  className="bg-transparent border-0 p-0 pr-4 font-label text-sm font-semibold text-on-surface focus:outline-none"
                >
                  <option value="Pune · Kothrud">Pune · Kothrud</option>
                  <option value="Pune · Shivajinagar">Pune · Shivajinagar</option>
                  <option value="Pune · Baner">Pune · Baner</option>
                  <option value="All Pune">All Pune</option>
                </select>
              </div>
              <div className="relative flex-1 flex items-center">
                <span className="material-symbols-outlined absolute left-3 text-outline text-[20px]" aria-hidden="true">
                  search
                </span>
                <input
                  type="search"
                  aria-label="Search medicine name or strength"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search medicine (e.g. Metformin 500mg, Amoxicillin)..."
                  className="w-full pl-10 pr-4 py-2.5 rounded-full bg-surface-container-low border-0 text-on-surface font-body text-sm placeholder:text-outline focus:ring-2 focus:ring-primary focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="px-6 py-2.5 rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-primary-container transition-colors shrink-0 whitespace-nowrap"
              >
                Check stock
              </button>
            </form>
          </div>

          {/* Right: Live Verified Store Snapshot */}
          <div
            id="availability"
            className="lg:col-span-5 bg-surface-container-low rounded-2xl p-6 border border-surface-container-high flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-title text-base font-semibold text-on-surface">
                  Live availability · {area.replace('Pune · ', '')}
                </h2>
                <p className="font-body text-sm text-on-surface-variant">
                  Saleable unheld stock · Pickup at counter
                </p>
              </div>
              <span className="font-mono text-xs font-medium text-secondary tabular-nums">2h hold</span>
            </div>

            {error && <p className="text-sm text-error font-semibold">{error}</p>}

            <div className="flex flex-col gap-2.5 max-h-[340px] overflow-y-auto pr-1">
              {loading ? (
                <div className="flex flex-col gap-2.5">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="h-18 rounded-xl bg-surface-container animate-pulse" />
                  ))}
                </div>
              ) : results.length === 0 ? (
                <div className="bg-surface-container-lowest rounded-xl p-5 text-center flex flex-col gap-2">
                  <p className="font-title text-sm font-semibold text-on-surface">No matching stock in {area}</p>
                  <p className="font-body text-xs text-on-surface-variant">
                    Try another medicine name or switch area to All Pune. No clinical substitution is suggested.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setArea('All Pune');
                    }}
                    className="self-center mt-1 px-4 py-1.5 rounded-full bg-surface-container text-on-surface font-label text-xs font-semibold hover:bg-surface-container-high"
                  >
                    Show All Pune
                  </button>
                </div>
              ) : (
                results.slice(0, 5).map((item) => (
                  <div
                    key={`${item.storeId}-${item.medicineId}`}
                    className="bg-surface-container-lowest rounded-xl p-4 flex items-center justify-between gap-3 border border-surface-container"
                  >
                    <div className="min-w-0">
                      <p className="font-title text-sm font-semibold text-on-surface truncate">{item.storeName}</p>
                      <p className="font-body text-xs text-on-surface-variant truncate">
                        {item.medicineName} · {formatInr(item.mrpInr)} · {formatRelativeMinutes(item.updatedAt)}
                        {item.rxRequired ? ' · Rx' : ' · OTC'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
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
                      {item.availabilityBand !== 'Unavailable' && (
                        <button
                          type="button"
                          onClick={() => onSelectMedicineForReserve(item)}
                          className="font-label text-xs font-semibold text-primary hover:underline whitespace-nowrap"
                        >
                          Reserve
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>

        {/* Four Portals Grid */}
        <section id="portals" className="max-w-[1280px] mx-auto px-6 py-8">
          <div className="mb-6">
            <h2 className="font-headline text-2xl font-semibold text-on-surface">Role-scoped portals</h2>
            <p className="font-body text-sm text-on-surface-variant">
              Select your workspace to sign in with verified credentials.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch">
            <button
              type="button"
              onClick={() => onNavigateAuth('signin')}
              className="text-left h-full bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col justify-between gap-4 hover:bg-surface-container-low transition-colors"
            >
              <div className="flex flex-col gap-2.5">
                <div className="w-10 h-10 rounded-full bg-surface-variant text-primary flex items-center justify-center">
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    storefront
                  </span>
                </div>
                <h3 className="font-title text-base font-semibold text-on-surface">Store owner &amp; staff</h3>
                <p className="font-body text-sm text-on-surface-variant">
                  Manage FEFO batches, POS billing, Rx review, and wholesaler POs.
                </p>
              </div>
              <span className="flex items-center gap-1 font-label text-sm font-semibold text-primary">
                <span>Open store portal</span>
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  arrow_forward
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateAuth('signin')}
              className="text-left h-full bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col justify-between gap-4 hover:bg-surface-container-low transition-colors"
            >
              <div className="flex flex-col gap-2.5">
                <div className="w-10 h-10 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center">
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    person_search
                  </span>
                </div>
                <h3 className="font-title text-base font-semibold text-on-surface">Patient discovery</h3>
                <p className="font-body text-sm text-on-surface-variant">
                  Check local stock freshness, upload Rx, and reserve pickup.
                </p>
              </div>
              <span className="flex items-center gap-1 font-label text-sm font-semibold text-secondary">
                <span>Find medicines</span>
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  arrow_forward
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateAuth('signin')}
              className="text-left h-full bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col justify-between gap-4 hover:bg-surface-container-low transition-colors"
            >
              <div className="flex flex-col gap-2.5">
                <div className="w-10 h-10 rounded-full bg-surface-container text-on-surface flex items-center justify-center">
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    local_shipping
                  </span>
                </div>
                <h3 className="font-title text-base font-semibold text-on-surface">Wholesaler hub</h3>
                <p className="font-body text-sm text-on-surface-variant">
                  Publish unit offers, confirm store POs, and dispatch lots.
                </p>
              </div>
              <span className="flex items-center gap-1 font-label text-sm font-semibold text-on-surface">
                <span>Manage orders</span>
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  arrow_forward
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateAuth('signin')}
              className="text-left h-full bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col justify-between gap-4 hover:bg-surface-container-low transition-colors"
            >
              <div className="flex flex-col gap-2.5">
                <div className="w-10 h-10 rounded-full bg-surface-container text-on-surface flex items-center justify-center">
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    admin_panel_settings
                  </span>
                </div>
                <h3 className="font-title text-base font-semibold text-on-surface">Platform admin</h3>
                <p className="font-body text-sm text-on-surface-variant">
                  Verify partner licenses, resolve tickets, and audit logs.
                </p>
              </div>
              <span className="flex items-center gap-1 font-label text-sm font-semibold text-on-surface">
                <span>Admin sign in</span>
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  arrow_forward
                </span>
              </span>
            </button>
          </div>
        </section>

        {/* Safety & Operational Guarantees */}
        <section id="safety" className="max-w-[1280px] mx-auto px-6 pb-12">
          <div className="bg-surface-container-low rounded-2xl p-8 border border-surface-container-high grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="flex flex-col gap-1.5">
              <span className="font-mono text-xs font-medium text-primary">01 · FEFO Guardrail</span>
              <h3 className="font-title text-base font-semibold text-on-surface">Zero expired supply</h3>
              <p className="font-body text-sm text-on-surface-variant">
                Earliest valid expiry is allocated first; expired or quarantined batches are blocked at POS.
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="font-mono text-xs font-medium text-secondary">02 · Prescription Gate</span>
              <h3 className="font-title text-base font-semibold text-on-surface">Authorized verification</h3>
              <p className="font-body text-sm text-on-surface-variant">
                Restricted medicines require private pharmacist approval before hold confirmation or sale.
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="font-mono text-xs font-medium text-on-surface-variant">03 · Inventory Truth</span>
              <h3 className="font-title text-base font-semibold text-on-surface">Atomic stock ledger</h3>
              <p className="font-body text-sm text-on-surface-variant">
                Every sale, verified receipt, and reservation hold writes an attributable, reconcilable delta.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-surface-container-high bg-surface">
        <div className="max-w-[1280px] mx-auto px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p className="font-body text-sm text-on-surface-variant">
            MediStock · Synthetic pilot demonstration data · Not for clinical diagnosis
          </p>
          <p className="font-mono text-xs text-on-surface-variant">INR (₹) · IST Local Time</p>
        </div>
      </footer>
    </div>
  );
}
