import React, { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { formatDateTimeIst } from '../../lib/format';
import type { PrescriptionSubmission, Reservation } from '../../types';
import { FeedbackBanner, StatusBadge } from '../../components/UiPrimitives';

interface RxQueueItem {
  reservation: Reservation;
  prescription: PrescriptionSubmission | null;
}

export function StoreRxQueueView({ canVerifyRx }: { canVerifyRx: boolean }) {
  const [queue, setQueue] = useState<RxQueueItem[]>([]);
  const [selected, setSelected] = useState<RxQueueItem | null>(null);
  const [permittedQty, setPermittedQty] = useState(1);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function loadQueue() {
    if (!canVerifyRx) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ queue: RxQueueItem[] }>('/api/store/rx-queue');
      setQueue(res.queue);
      const firstPending = res.queue.find((q) => q.prescription?.status === 'pending') || res.queue[0] || null;
      if (firstPending) {
        setSelected(firstPending);
        setPermittedQty(firstPending.reservation.items[0]?.qty || 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load prescription queue.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadQueue();
  }, [canVerifyRx]);

  if (!canVerifyRx) {
    return (
      <div className="bg-surface-container-lowest rounded-2xl p-8 border border-surface-container-high flex flex-col gap-3 max-w-2xl">
        <div className="flex items-center gap-3 text-primary">
          <span className="material-symbols-outlined text-[28px]" aria-hidden="true">
            gpp_bad
          </span>
          <h2 className="font-headline text-xl font-semibold text-on-surface">
            Pharmacist authorization required
          </h2>
        </div>
        <p className="font-body text-sm text-on-surface-variant leading-relaxed">
          Per MediStock safety policy, owner or counter-operator status alone does not grant access to patient
          prescriptions. Only an owner-delegated, state-registered pharmacist (such as Rohan Joshi) may inspect private
          prescription uploads and authorize restricted supply.
        </p>
      </div>
    );
  }

  async function decide(decision: 'approve' | 'reject') {
    if (!selected?.prescription) return;
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/store/rx-queue/${selected.prescription.id}/decide`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          permittedQty,
          reason: reason || (decision === 'approve' ? 'Valid Rx, quantity matches' : undefined),
        }),
      });
      setSuccess(
        decision === 'approve'
          ? `Approved ${selected.reservation.refCode}. Hold confirmed for 2 hours.`
          : `Rejected ${selected.reservation.refCode}. No hold created.`
      );
      setReason('');
      await loadQueue();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision failed.');
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {error && <FeedbackBanner type="error" message={error} onDismiss={() => setError(null)} />}
      {success && <FeedbackBanner type="success" message={success} onDismiss={() => setSuccess(null)} />}

      {loading ? (
        <p className="font-body text-sm text-on-surface-variant">Loading private prescription queue...</p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 5 cols: Pending Rx Queue */}
          <section className="lg:col-span-5 flex flex-col gap-3">
            <h2 className="font-headline text-lg font-semibold text-on-surface">
              Verification queue ({queue.filter((q) => q.prescription?.status === 'pending').length} pending)
            </h2>

            {queue.length === 0 ? (
              <div className="bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high text-sm text-on-surface-variant">
                No prescription submissions in queue.
              </div>
            ) : (
              queue.map((item) => {
                const isActive = selected?.reservation.id === item.reservation.id;
                const status = item.prescription?.status || 'pending';
                return (
                  <button
                    key={item.reservation.id}
                    type="button"
                    onClick={() => {
                      setSelected(item);
                      setPermittedQty(item.reservation.items[0]?.qty || 1);
                      setReason('');
                    }}
                    className={`text-left bg-surface-container-lowest rounded-2xl p-4 flex flex-col gap-1.5 transition-colors ${
                      isActive ? 'border-2 border-primary' : 'border border-surface-container-high hover:bg-surface-container-low'
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                        {item.reservation.refCode}
                      </span>
                      <StatusBadge
                        variant={
                          status === 'approved' ? 'success' : status === 'rejected' ? 'error' : 'warning'
                        }
                      >
                        {status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : 'Awaiting check'}
                      </StatusBadge>
                    </div>
                    <h3 className="font-title text-base font-semibold text-on-surface">
                      {item.reservation.patientName}
                    </h3>
                    <p className="font-body text-xs text-on-surface-variant">
                      {item.reservation.items[0]?.medicineName} ({item.reservation.items[0]?.qty} strips) ·{' '}
                      {formatDateTimeIst(item.reservation.createdAt)}
                    </p>
                  </button>
                );
              })
            )}
          </section>

          {/* Right 7 cols: Private Rx Document & Decision Controls */}
          {selected && selected.prescription && (
            <section className="lg:col-span-7 bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="font-headline text-lg font-semibold text-on-surface">
                    Review · {selected.reservation.refCode} ({selected.reservation.patientName})
                  </h2>
                  <p className="font-body text-xs text-on-surface-variant">
                    Private signed access · Access logged to audit trail · {selected.prescription.fileName}
                  </p>
                </div>
                <span className="font-mono text-xs font-medium text-secondary">
                  Scan {selected.prescription.scanStatus}
                </span>
              </div>

              {/* Prescription Preview Surface */}
              <div className="bg-surface-container-low rounded-xl p-5 flex flex-col gap-2.5 border border-outline-variant">
                <div className="flex items-center justify-between border-b border-surface-container-high pb-2">
                  <span className="font-title text-sm font-semibold text-on-surface">
                    {selected.prescription.doctorSummary}
                  </span>
                  <span className="font-mono text-xs text-on-surface-variant">
                    {formatDateTimeIst(selected.prescription.uploadedAt)}
                  </span>
                </div>
                <p className="font-body text-sm text-on-surface leading-relaxed">
                  {selected.prescription.fileContentPreview}
                </p>
                <p className="font-body text-xs text-on-surface-variant">
                  Patient: {selected.prescription.patientName} · Manual pharmacist review only (no automated clinical decision)
                </p>
              </div>

              {selected.prescription.status === 'pending' ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="flex flex-col gap-1">
                      <span className="font-body text-xs font-semibold text-on-surface">
                        Permitted quantity (strips)
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={selected.reservation.items[0]?.qty || 10}
                        value={permittedQty}
                        onChange={(e) => setPermittedQty(Number(e.target.value))}
                        className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm tabular-nums"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="font-body text-xs font-semibold text-on-surface">Decision note / reason</span>
                      <input
                        type="text"
                        placeholder="Valid Rx, quantity matches"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-surface-container">
                    <button
                      type="button"
                      onClick={() => decide('reject')}
                      className="px-5 py-2.5 rounded-full bg-error-container text-on-error-container font-label text-xs font-semibold"
                    >
                      Reject Rx
                    </button>
                    <button
                      type="button"
                      onClick={() => decide('approve')}
                      className="px-6 py-2.5 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-primary-container"
                    >
                      Approve &amp; confirm hold
                    </button>
                  </div>
                </>
              ) : (
                <div className="bg-surface-container-low rounded-xl p-4 text-sm flex flex-col gap-1">
                  <p className="font-semibold">
                    Decision: {selected.prescription.status.toUpperCase()} by {selected.prescription.reviewerName}{' '}
                    {selected.prescription.reviewerRegNo ? `(${selected.prescription.reviewerRegNo})` : ''}
                  </p>
                  <p className="text-xs text-on-surface-variant">Reason: {selected.prescription.decisionReason}</p>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
