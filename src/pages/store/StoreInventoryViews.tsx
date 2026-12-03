import React, { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { formatDateShort, formatDateTimeIst, formatInr } from '../../lib/format';
import type { BatchStock, MedicineMaster, RestrictionPolicy, StockMovement } from '../../types';
import { FeedbackBanner, StatusBadge } from '../../components/UiPrimitives';

interface EnrichedBatch extends BatchStock {
  availableQty: number;
  medicineName: string;
  packSize: string;
  sku: string;
  barcode: string;
  mrpInr: number;
  restriction: RestrictionPolicy;
}

interface ImportPreviewRow {
  rowNumber: number;
  sku: string;
  medicineId: string | null;
  medicineName: string;
  lotNumber: string;
  expiryDate: string;
  qty: number;
  unitCostInr: number;
  valid: boolean;
  errors: string[];
}

export function StoreInventoryViews({ isOwner }: { isOwner: boolean }) {
  const [subTab, setSubTab] = useState<'batches' | 'catalogue' | 'import'>('batches');
  const [batches, setBatches] = useState<EnrichedBatch[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [medicines, setMedicines] = useState<MedicineMaster[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Batch filters
  const [batchFilter, setBatchFilter] = useState<'all' | 'eligible' | 'near_expiry' | 'quarantined'>('all');
  const [batchSearch, setBatchSearch] = useState('');

  // Batch Adjust Modal state
  const [adjustTarget, setAdjustTarget] = useState<EnrichedBatch | null>(null);
  const [adjustAction, setAdjustAction] = useState<'quarantine' | 'release' | 'count_adjust'>('count_adjust');
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  // Medicine Master Editor state
  const [medSearch, setMedSearch] = useState('');
  const [editingMed, setEditingMed] = useState<Partial<MedicineMaster> & { isNew?: boolean }>({
    isNew: false,
  });

  // Import Preview state
  const [importCsv, setImportCsv] = useState(
    'SKU-CET-10,CET-552,2027-07-14,120,14.50\nSKU-PCM-650,PCM-018,2025-11-01,30,23.50'
  );
  const [previewRows, setPreviewRows] = useState<ImportPreviewRow[] | null>(null);

  async function loadInventory() {
    setLoading(true);
    try {
      const [bRes, mRes] = await Promise.all([
        apiRequest<{ batches: EnrichedBatch[]; movements: StockMovement[] }>('/api/store/batches'),
        apiRequest<{ medicines: MedicineMaster[] }>('/api/store/medicines'),
      ]);
      setBatches(bRes.batches);
      setMovements(bRes.movements);
      setMedicines(mRes.medicines);
      if (mRes.medicines.length > 0 && !editingMed.id && !editingMed.isNew) {
        setEditingMed(mRes.medicines[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load inventory.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadInventory();
  }, []);

  const filteredBatches = batches.filter((b) => {
    if (batchFilter !== 'all' && b.status !== batchFilter) return false;
    if (batchSearch.trim()) {
      const q = batchSearch.toLowerCase();
      return (
        b.medicineName.toLowerCase().includes(q) ||
        b.lotNumber.toLowerCase().includes(q) ||
        b.sku.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const nearExpiryCount = batches.filter((b) => b.status === 'near_expiry').length;
  const quarantinedCount = batches.filter((b) => b.status === 'quarantined').length;

  async function submitBatchAdjustment(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustTarget) return;
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/store/batches/${adjustTarget.id}/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          action: adjustAction,
          physicalQty: adjustAction === 'count_adjust' ? Number(adjustQty) : undefined,
          reason: adjustReason,
        }),
      });
      setSuccess(`Batch ${adjustTarget.lotNumber} updated and recorded in stock ledger.`);
      setAdjustTarget(null);
      setAdjustReason('');
      await loadInventory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Adjustment failed.');
    }
  }

  async function saveMedicineMaster(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      if (editingMed.isNew) {
        await apiRequest('/api/store/medicines', {
          method: 'POST',
          body: JSON.stringify(editingMed),
        });
        setSuccess(`Added ${editingMed.name} to store medicine master.`);
      } else if (editingMed.id) {
        await apiRequest(`/api/store/medicines/${editingMed.id}`, {
          method: 'PATCH',
          body: JSON.stringify(editingMed),
        });
        setSuccess(`Saved updates to ${editingMed.name}.`);
      }
      await loadInventory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save medicine master.');
    }
  }

  async function runImportPreview() {
    setError(null);
    setSuccess(null);
    const lines = importCsv
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const rows = lines.map((line) => {
      const [sku, lotNumber, expiryDate, qty, unitCostInr] = line.split(',').map((s) => s.trim());
      return { sku, lotNumber, expiryDate, qty: Number(qty), unitCostInr: Number(unitCostInr) };
    });
    try {
      const res = await apiRequest<{ rows: ImportPreviewRow[] }>('/api/store/batches/import-preview', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      setPreviewRows(res.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed.');
    }
  }

  async function commitValidImportRows() {
    if (!previewRows) return;
    setError(null);
    setSuccess(null);
    try {
      const res = await apiRequest<{ committedCount: number }>('/api/store/batches/import-commit', {
        method: 'POST',
        body: JSON.stringify({ rows: previewRows }),
      });
      setSuccess(`Committed ${res.committedCount} validated batch rows to opening inventory.`);
      setPreviewRows(null);
      await loadInventory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Commit failed.');
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-surface-container-low rounded-full border border-surface-container-high">
          <button
            type="button"
            onClick={() => setSubTab('batches')}
            className={`px-4 py-1.5 rounded-full font-label text-xs font-semibold transition-colors ${
              subTab === 'batches' ? 'bg-on-surface text-surface' : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Batch inventory
          </button>
          <button
            type="button"
            onClick={() => setSubTab('catalogue')}
            className={`px-4 py-1.5 rounded-full font-label text-xs font-semibold transition-colors ${
              subTab === 'catalogue' ? 'bg-on-surface text-surface' : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Medicine catalogue
          </button>
          <button
            type="button"
            onClick={() => setSubTab('import')}
            className={`px-4 py-1.5 rounded-full font-label text-xs font-semibold transition-colors ${
              subTab === 'import' ? 'bg-on-surface text-surface' : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Stock import &amp; movement log
          </button>
        </div>
      </div>

      {error && <FeedbackBanner type="error" message={error} onDismiss={() => setError(null)} />}
      {success && <FeedbackBanner type="success" message={success} onDismiss={() => setSuccess(null)} />}

      {/* TAB 1: BATCH INVENTORY */}
      {subTab === 'batches' && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setBatchFilter('all')}
                className={`px-4 py-1.5 rounded-full font-label text-xs font-semibold whitespace-nowrap ${
                  batchFilter === 'all' ? 'bg-on-surface text-surface' : 'bg-surface-container text-on-surface'
                }`}
              >
                All batches ({batches.length})
              </button>
              <button
                type="button"
                onClick={() => setBatchFilter('eligible')}
                className={`px-4 py-1.5 rounded-full font-label text-xs font-semibold whitespace-nowrap ${
                  batchFilter === 'eligible'
                    ? 'bg-secondary text-on-secondary'
                    : 'bg-surface-container text-on-surface'
                }`}
              >
                FEFO eligible
              </button>
              <button
                type="button"
                onClick={() => setBatchFilter('near_expiry')}
                className={`px-4 py-1.5 rounded-full font-label text-xs font-semibold whitespace-nowrap ${
                  batchFilter === 'near_expiry'
                    ? 'bg-warning text-on-warning'
                    : 'bg-warning-container text-on-warning-container'
                }`}
              >
                Near expiry ({nearExpiryCount})
              </button>
              <button
                type="button"
                onClick={() => setBatchFilter('quarantined')}
                className={`px-4 py-1.5 rounded-full font-label text-xs font-semibold whitespace-nowrap ${
                  batchFilter === 'quarantined'
                    ? 'bg-error text-on-error'
                    : 'bg-error-container text-on-error-container'
                }`}
              >
                Quarantined ({quarantinedCount})
              </button>
            </div>

            <div className="flex items-center gap-2.5">
              <div className="relative flex items-center">
                <span className="material-symbols-outlined absolute left-3 text-outline text-[18px]" aria-hidden="true">
                  search
                </span>
                <input
                  type="search"
                  aria-label="Filter batches"
                  value={batchSearch}
                  onChange={(e) => setBatchSearch(e.target.value)}
                  placeholder="Filter medicine or lot..."
                  className="w-52 pl-9 pr-3 py-2 rounded-full bg-surface-container-lowest border border-outline-variant text-sm"
                />
              </div>
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setSubTab('import')}
                  className="px-5 py-2 rounded-full bg-secondary text-on-secondary font-label text-xs font-semibold hover:opacity-90 whitespace-nowrap"
                >
                  Import stock
                </button>
              )}
            </div>
          </div>

          <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-container-low">
                <tr>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Medicine</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Batch / Lot</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Expiry (FEFO)</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">
                    Physical
                  </th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">Held</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">
                    Available
                  </th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Status</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-sm text-on-surface-variant">
                      Loading batch inventory...
                    </td>
                  </tr>
                ) : filteredBatches.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-sm text-on-surface-variant">
                      No batches match the active filter.
                    </td>
                  </tr>
                ) : (
                  filteredBatches.map((b) => (
                    <tr key={b.id} className="hover:bg-surface-container-low transition-colors">
                      <td className="px-4 py-3">
                        <p className="font-title text-sm font-semibold text-on-surface">{b.medicineName}</p>
                        <p className="font-body text-xs text-on-surface-variant">
                          {b.restriction === 'RX_REQUIRED' ? 'Rx required' : 'OTC'} · {b.packSize}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-on-surface-variant tabular-nums">
                        {b.lotNumber}
                      </td>
                      <td
                        className={`px-4 py-3 font-mono text-xs tabular-nums ${
                          b.status === 'expired'
                            ? 'text-error font-semibold'
                            : b.status === 'near_expiry'
                            ? 'text-warning font-semibold'
                            : 'text-on-surface'
                        }`}
                      >
                        {formatDateShort(b.expiryDate)}
                      </td>
                      <td className="px-4 py-3 font-mono text-sm text-right tabular-nums">{b.physicalQty}</td>
                      <td className="px-4 py-3 font-mono text-sm text-on-surface-variant text-right tabular-nums">
                        {b.heldQty}
                      </td>
                      <td className="px-4 py-3 font-mono text-sm font-semibold text-right tabular-nums">
                        {b.availableQty}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          variant={
                            b.status === 'eligible'
                              ? 'success'
                              : b.status === 'near_expiry'
                              ? 'warning'
                              : b.status === 'quarantined' || b.status === 'expired'
                              ? 'error'
                              : 'neutral'
                          }
                        >
                          {b.status === 'eligible'
                            ? 'FEFO eligible'
                            : b.status === 'near_expiry'
                            ? 'Near expiry'
                            : b.status === 'quarantined'
                            ? 'Quarantined'
                            : b.status === 'expired'
                            ? 'Expired'
                            : 'Depleted'}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {!isOwner ? (
                          <span className="font-body text-xs text-on-surface-variant">Owner only</span>
                        ) : b.status === 'quarantined' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setAdjustTarget(b);
                              setAdjustAction('release');
                              setAdjustQty(String(b.physicalQty));
                              setAdjustReason('');
                            }}
                            className="font-label text-xs font-semibold text-secondary hover:underline"
                          >
                            Release
                          </button>
                        ) : (
                          <div className="flex items-center justify-end gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                setAdjustTarget(b);
                                setAdjustAction('count_adjust');
                                setAdjustQty(String(b.physicalQty));
                                setAdjustReason('');
                              }}
                              className="font-label text-xs font-semibold text-secondary hover:underline"
                            >
                              Adjust
                            </button>
                            {b.availableQty > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAdjustTarget(b);
                                  setAdjustAction('quarantine');
                                  setAdjustQty(String(b.physicalQty));
                                  setAdjustReason('');
                                }}
                                className="font-label text-xs font-semibold text-primary hover:underline"
                              >
                                Quarantine
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: MEDICINE CATALOGUE & EDITOR */}
      {subTab === 'catalogue' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <div className="relative flex-1 flex items-center">
                <span className="material-symbols-outlined absolute left-3.5 text-outline text-[18px]" aria-hidden="true">
                  search
                </span>
                <input
                  type="search"
                  value={medSearch}
                  onChange={(e) => setMedSearch(e.target.value)}
                  placeholder="Search by generic name, strength, SKU, or barcode..."
                  className="w-full pl-10 pr-4 py-2.5 rounded-full bg-surface-container-lowest border border-outline-variant text-sm"
                />
              </div>
              {isOwner && (
                <button
                  type="button"
                  onClick={() =>
                    setEditingMed({
                      isNew: true,
                      name: '',
                      genericName: '',
                      strength: '',
                      form: 'Tablet',
                      packSize: '10 tabs / strip',
                      sku: '',
                      barcode: '',
                      mrpInr: 50,
                      minStockThreshold: 25,
                      restriction: 'RX_REQUIRED',
                    })
                  }
                  className="px-4 py-2.5 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-primary-container shrink-0"
                >
                  Add medicine master
                </button>
              )}
            </div>

            <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead className="bg-surface-container-low">
                  <tr>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">
                      Medicine &amp; Strength
                    </th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Pack / MRP</th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Restriction</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container">
                  {medicines
                    .filter((m) => {
                      if (!medSearch.trim()) return true;
                      const q = medSearch.toLowerCase();
                      return (
                        m.name.toLowerCase().includes(q) ||
                        m.sku.toLowerCase().includes(q) ||
                        m.barcode.includes(q)
                      );
                    })
                    .map((m) => (
                      <tr
                        key={m.id}
                        onClick={() => setEditingMed({ ...m, isNew: false })}
                        className={`cursor-pointer transition-colors ${
                          editingMed.id === m.id && !editingMed.isNew
                            ? 'bg-surface-container-low'
                            : 'hover:bg-surface-container-low/60'
                        }`}
                      >
                        <td className="px-4 py-3">
                          <p className="font-title text-sm font-semibold text-on-surface">{m.name}</p>
                          <p className="font-mono text-xs text-on-surface-variant">
                            {m.sku} · {m.barcode}
                          </p>
                        </td>
                        <td className="px-4 py-3 font-body text-xs text-on-surface">
                          <p>{m.packSize}</p>
                          <p className="font-mono text-on-surface-variant tabular-nums">{formatInr(m.mrpInr)}</p>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge
                            variant={
                              m.restriction === 'OTC'
                                ? 'success'
                                : m.restriction === 'RX_REQUIRED'
                                ? 'warning'
                                : 'error'
                            }
                          >
                            {m.restriction === 'OTC'
                              ? 'OTC'
                              : m.restriction === 'RX_REQUIRED'
                              ? 'Rx required'
                              : 'Under review'}
                          </StatusBadge>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>

          <aside className="lg:col-span-5 bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-lg font-semibold text-on-surface">
                {editingMed.isNew ? 'New medicine master' : 'Edit medicine master'}
              </h2>
              {editingMed.sku && <span className="font-mono text-xs text-on-surface-variant">{editingMed.sku}</span>}
            </div>

            <form onSubmit={saveMedicineMaster} className="flex flex-col gap-3.5">
              <label className="flex flex-col gap-1">
                <span className="font-body text-xs font-semibold text-on-surface">Generic / Brand name</span>
                <input
                  type="text"
                  required
                  disabled={!isOwner}
                  value={editingMed.name || ''}
                  onChange={(e) => setEditingMed({ ...editingMed, name: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-xs font-semibold text-on-surface">Strength</span>
                  <input
                    type="text"
                    required
                    disabled={!isOwner}
                    value={editingMed.strength || ''}
                    onChange={(e) => setEditingMed({ ...editingMed, strength: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-body text-xs font-semibold text-on-surface">Dosage form</span>
                  <select
                    disabled={!isOwner}
                    value={editingMed.form || 'Tablet'}
                    onChange={(e) =>
                      setEditingMed({ ...editingMed, form: e.target.value as MedicineMaster['form'] })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
                  >
                    <option value="Tablet">Tablet</option>
                    <option value="Capsule">Capsule</option>
                    <option value="Syrup">Syrup</option>
                    <option value="Inhaler">Inhaler</option>
                    <option value="Ointment">Ointment</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-xs font-semibold text-on-surface">SKU</span>
                  <input
                    type="text"
                    required
                    disabled={!isOwner || !editingMed.isNew}
                    value={editingMed.sku || ''}
                    onChange={(e) => setEditingMed({ ...editingMed, sku: e.target.value.toUpperCase() })}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-body text-xs font-semibold text-on-surface">Base pack size</span>
                  <input
                    type="text"
                    required
                    disabled={!isOwner}
                    value={editingMed.packSize || ''}
                    onChange={(e) => setEditingMed({ ...editingMed, packSize: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-xs font-semibold text-on-surface">MRP (₹)</span>
                  <input
                    type="number"
                    step="0.01"
                    required
                    disabled={!isOwner}
                    value={editingMed.mrpInr ?? ''}
                    onChange={(e) => setEditingMed({ ...editingMed, mrpInr: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-body text-xs font-semibold text-on-surface">Low-stock alert min</span>
                  <input
                    type="number"
                    required
                    disabled={!isOwner}
                    value={editingMed.minStockThreshold ?? 25}
                    onChange={(e) =>
                      setEditingMed({ ...editingMed, minStockThreshold: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm tabular-nums"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className="font-body text-xs font-semibold text-on-surface">Prescription policy</span>
                <select
                  disabled={!isOwner}
                  value={editingMed.restriction || 'RX_REQUIRED'}
                  onChange={(e) =>
                    setEditingMed({ ...editingMed, restriction: e.target.value as RestrictionPolicy })
                  }
                  className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
                >
                  <option value="RX_REQUIRED">Schedule H · Prescription required</option>
                  <option value="OTC">OTC · No prescription required</option>
                  <option value="UNDER_REVIEW">Uncertain · Block sale until reviewed</option>
                </select>
              </label>

              {isOwner && (
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-surface-container">
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-full bg-secondary text-on-secondary font-label text-xs font-semibold hover:opacity-90"
                  >
                    Save master
                  </button>
                </div>
              )}
            </form>
          </aside>
        </div>
      )}

      {/* TAB 3: STOCK IMPORT & MOVEMENT LEDGER */}
      {subTab === 'import' && (
        <div className="flex flex-col gap-6">
          {isOwner && (
            <section className="bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-headline text-lg font-semibold text-on-surface">
                    Batch stock import &amp; pre-commit validation
                  </h2>
                  <p className="font-body text-xs text-on-surface-variant">
                    Format: SKU, LotNumber, Expiry(YYYY-MM-DD), Qty, UnitCostINR. Expired or duplicate rows are blocked before commit.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={runImportPreview}
                  className="px-5 py-2 rounded-full bg-secondary text-on-secondary font-label text-xs font-semibold"
                >
                  Validate preview
                </button>
              </div>

              <textarea
                rows={3}
                value={importCsv}
                onChange={(e) => setImportCsv(e.target.value)}
                className="w-full p-3 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-xs"
              />

              {previewRows && (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <p className="font-body text-sm text-on-surface-variant">
                      {previewRows.filter((r) => r.valid).length} valid rows ready ·{' '}
                      {previewRows.filter((r) => !r.valid).length} row error(s)
                    </p>
                    <button
                      type="button"
                      disabled={previewRows.filter((r) => r.valid).length === 0}
                      onClick={commitValidImportRows}
                      className="px-5 py-2 rounded-full bg-primary text-on-primary font-label text-xs font-semibold disabled:opacity-50"
                    >
                      Commit valid rows
                    </button>
                  </div>

                  <div className="rounded-xl border border-surface-container overflow-hidden">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-surface-container-low">
                        <tr>
                          <th className="px-4 py-2.5 font-label text-xs font-semibold text-on-surface-variant">Row</th>
                          <th className="px-4 py-2.5 font-label text-xs font-semibold text-on-surface-variant">
                            Medicine / Lot
                          </th>
                          <th className="px-4 py-2.5 font-label text-xs font-semibold text-on-surface-variant">
                            Expiry
                          </th>
                          <th className="px-4 py-2.5 font-label text-xs font-semibold text-on-surface-variant text-right">
                            Qty
                          </th>
                          <th className="px-4 py-2.5 font-label text-xs font-semibold text-on-surface-variant">
                            Validation
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-surface-container">
                        {previewRows.map((row) => (
                          <tr
                            key={row.rowNumber}
                            className={row.valid ? '' : 'bg-error-container text-on-error-container'}
                          >
                            <td className="px-4 py-2.5 font-mono text-xs tabular-nums">#{row.rowNumber}</td>
                            <td className="px-4 py-2.5 font-title text-sm font-semibold">
                              {row.medicineName} · {row.lotNumber}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-xs tabular-nums">
                              {formatDateShort(row.expiryDate)}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-sm text-right tabular-nums">{row.qty}</td>
                            <td className="px-4 py-2.5 text-xs font-semibold">
                              {row.valid ? (
                                <StatusBadge variant="success">Valid</StatusBadge>
                              ) : (
                                row.errors.join('; ')
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Append-only Stock Movement Ledger */}
          <section className="flex flex-col gap-3">
            <h2 className="font-headline text-lg font-semibold text-on-surface">
              Append-only stock movement ledger
            </h2>
            <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-surface-container-low">
                  <tr>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Reference</th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">
                      Type &amp; Reason
                    </th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Actor</th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">
                      Delta
                    </th>
                    <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">
                      Timestamp
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container">
                  {movements.map((mov) => (
                    <tr key={mov.id}>
                      <td className="px-4 py-3 font-mono text-xs text-on-surface tabular-nums">{mov.referenceId}</td>
                      <td className="px-4 py-3 font-body text-sm text-on-surface">
                        <span className="font-semibold">{mov.type}</span> · {mov.medicineName} ({mov.lotNumber}) —{' '}
                        <span className="text-on-surface-variant">{mov.reason}</span>
                      </td>
                      <td className="px-4 py-3 font-body text-sm text-on-surface-variant">{mov.actorName}</td>
                      <td
                        className={`px-4 py-3 font-mono text-sm font-semibold text-right tabular-nums ${
                          mov.delta > 0 ? 'text-success' : 'text-primary'
                        }`}
                      >
                        {mov.delta > 0 ? `+${mov.delta}` : mov.delta}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-on-surface-variant text-right tabular-nums">
                        {formatDateTimeIst(mov.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Batch Adjustment / Quarantine Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-surface-container-lowest rounded-2xl max-w-md w-full p-6 border border-surface-container-high flex flex-col gap-4">
            <h3 className="font-headline text-lg font-semibold text-on-surface">
              {adjustAction === 'quarantine'
                ? `Quarantine batch ${adjustTarget.lotNumber}`
                : adjustAction === 'release'
                ? `Release batch ${adjustTarget.lotNumber}`
                : `Adjust physical count · ${adjustTarget.lotNumber}`}
            </h3>
            <p className="font-body text-sm text-on-surface-variant">
              {adjustTarget.medicineName} · Physical: {adjustTarget.physicalQty} · Held: {adjustTarget.heldQty}
            </p>
            <form onSubmit={submitBatchAdjustment} className="flex flex-col gap-3">
              {adjustAction === 'count_adjust' && (
                <label className="flex flex-col gap-1">
                  <span className="font-body text-xs font-semibold text-on-surface">New physical count</span>
                  <input
                    type="number"
                    min={adjustTarget.heldQty + adjustTarget.quarantinedQty}
                    required
                    value={adjustQty}
                    onChange={(e) => setAdjustQty(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm"
                  />
                </label>
              )}
              <label className="flex flex-col gap-1">
                <span className="font-body text-xs font-semibold text-on-surface">Audit reason (required)</span>
                <input
                  type="text"
                  required
                  placeholder="e.g. Damaged outer seal or physical cycle count"
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
                />
              </label>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdjustTarget(null)}
                  className="px-4 py-2 rounded-full bg-surface-container text-on-surface font-label text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-full bg-primary text-on-primary font-label text-xs font-semibold"
                >
                  Record ledger entry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
