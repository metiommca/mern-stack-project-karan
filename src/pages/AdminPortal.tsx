import React, { useEffect, useState } from 'react';
import { apiRequest, type SafeUser } from '../lib/api';
import { formatDateTimeIst, formatInr } from '../lib/format';
import type { AuditEvent, Organization, SupportTicket } from '../types';
import { FeedbackBanner, PortalShell, StatusBadge, type NavItem } from '../components/UiPrimitives';

interface AdminOverviewData {
  stats: {
    verifiedStores: number;
    verifiedWholesalers: number;
    pendingPartners: number;
    openTickets: number;
  };
  organizations: Organization[];
  tickets: SupportTicket[];
  auditLogs: AuditEvent[];
}

export function AdminPortal({
  user,
  onOpenLanding,
  onSignOut,
}: {
  user: SafeUser;
  onOpenLanding: () => void;
  onSignOut: () => void;
}) {
  const [activeTab, setActiveTab] = useState<'partners' | 'licenses' | 'tickets' | 'audit'>('partners');
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [auditFamily, setAuditFamily] = useState('');
  const [loading, setLoading] = useState(true);

  // Partner reason input
  const [decisionTarget, setDecisionTarget] = useState<{
    org: Organization;
    action: 'rejected' | 'suspended';
  } | null>(null);
  const [decisionReason, setDecisionReason] = useState('');

  // License payment form
  const [licOrgId, setLicOrgId] = useState('');
  const [licPaymentRef, setLicPaymentRef] = useState('');
  const [licAmount, setLicAmount] = useState('4500');

  // Ticket resolution note
  const [ticketNote, setTicketNote] = useState<Record<string, string>>({});

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function loadOverview(family = auditFamily) {
    setLoading(true);
    try {
      const params = family ? `?family=${encodeURIComponent(family)}` : '';
      const res = await apiRequest<AdminOverviewData>(`/api/admin/overview${params}`);
      setData(res);
      if (!licOrgId) {
        const unpaid = res.organizations.find((o) => o.type === 'store' && o.licenseStatus !== 'paid');
        if (unpaid) setLicOrgId(unpaid.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Admin overview.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadOverview(auditFamily);
  }, [auditFamily]);

  async function approvePartner(org: Organization) {
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/admin/partners/${org.id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'verified', reason: 'License & eligibility verified' }),
      });
      setSuccess(`Approved partner ${org.name} (${org.drugLicenseNumber}).`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve partner.');
    }
  }

  async function submitDecisionReason(e: React.FormEvent) {
    e.preventDefault();
    if (!decisionTarget) return;
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/admin/partners/${decisionTarget.org.id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision: decisionTarget.action, reason: decisionReason }),
      });
      setSuccess(`Partner ${decisionTarget.org.name} marked ${decisionTarget.action}.`);
      setDecisionTarget(null);
      setDecisionReason('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update partner status.');
    }
  }

  async function recordLicense(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      const res = await apiRequest<{ organization: Organization }>('/api/admin/licenses/record', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: licOrgId,
          paymentReference: licPaymentRef,
          amountInr: Number(licAmount),
        }),
      });
      setSuccess(
        `Recorded ${formatInr(res.organization.licenseAmountInr)} one-time license for ${res.organization.name} (Ref ${res.organization.licensePaymentRef}).`
      );
      setLicPaymentRef('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record license payment.');
    }
  }

  async function updateTicket(t: SupportTicket, status: 'assigned' | 'resolved' | 'escalated') {
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/admin/tickets/${t.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, resolutionNote: ticketNote[t.id] || undefined }),
      });
      setSuccess(`Ticket ${t.ticketCode} updated to ${status}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update ticket.');
    }
  }

  const navItems: NavItem[] = [
    {
      id: 'partners',
      label: 'Partner Review',
      icon: 'verified_user',
      badgeCount: data?.stats.pendingPartners || undefined,
    },
    { id: 'licenses', label: 'License Ledger', icon: 'payments' },
    {
      id: 'tickets',
      label: 'Support Queue',
      icon: 'support_agent',
      badgeCount: data?.stats.openTickets || undefined,
    },
    { id: 'audit', label: 'Audit Logs', icon: 'policy' },
  ];

  const titles = {
    partners: 'Partner Eligibility Verification',
    licenses: 'One-Time Store License Ledger',
    tickets: 'Support & Incident Queue',
    audit: 'Append-Only Audit Ledger',
  };

  return (
    <PortalShell
      portalLabel="Platform Admin"
      pageTitle={titles[activeTab]}
      headerBadge={<StatusBadge variant="neutral">MFA Verified · Rx content masked</StatusBadge>}
      navItems={navItems}
      activeNav={activeTab}
      onSelectNav={(id) => setActiveTab(id as typeof activeTab)}
      user={user}
      organization={null}
      onSignOut={onSignOut}
      onOpenLanding={onOpenLanding}
      accentTone="admin"
    >
      {error && <FeedbackBanner type="error" message={error} onDismiss={() => setError(null)} />}
      {success && <FeedbackBanner type="success" message={success} onDismiss={() => setSuccess(null)} />}

      {/* Operational Counters */}
      {data && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high">
            <p className="font-label text-xs font-semibold text-on-surface-variant">Verified stores</p>
            <p className="font-display text-3xl font-bold text-on-surface tabular-nums mt-1">
              {data.stats.verifiedStores}
            </p>
          </div>
          <div className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high">
            <p className="font-label text-xs font-semibold text-on-surface-variant">Verified wholesalers</p>
            <p className="font-display text-3xl font-bold text-on-surface tabular-nums mt-1">
              {data.stats.verifiedWholesalers}
            </p>
          </div>
          <div className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high">
            <p className="font-label text-xs font-semibold text-on-surface-variant">Pending reviews</p>
            <p className="font-display text-3xl font-bold text-warning tabular-nums mt-1">
              {data.stats.pendingPartners}
            </p>
          </div>
          <div className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high">
            <p className="font-label text-xs font-semibold text-on-surface-variant">Open tickets</p>
            <p className="font-display text-3xl font-bold text-on-surface tabular-nums mt-1">
              {data.stats.openTickets}
            </p>
          </div>
        </section>
      )}

      {activeTab === 'partners' && (
        <div className="flex flex-col gap-5">
          {decisionTarget && (
            <form
              onSubmit={submitDecisionReason}
              className="bg-surface-container-lowest rounded-2xl p-5 border-2 border-error flex flex-col gap-3"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-headline text-base font-semibold text-on-surface">
                  {decisionTarget.action === 'rejected' ? 'Reject' : 'Suspend'} partner · {decisionTarget.org.name}
                </h2>
                <button
                  type="button"
                  onClick={() => setDecisionTarget(null)}
                  className="text-xs font-semibold text-on-surface-variant"
                >
                  Cancel
                </button>
              </div>
              <input
                type="text"
                required
                placeholder="Mandatory audit reason (e.g. Expired Form 20B/21B document)"
                value={decisionReason}
                onChange={(e) => setDecisionReason(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-5 py-2 rounded-full bg-error text-on-error font-label text-xs font-semibold"
                >
                  Confirm {decisionTarget.action}
                </button>
              </div>
            </form>
          )}

          <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-container-low">
                <tr>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Organization</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Type &amp; Area</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Drug License &amp; Evidence</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Status</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {loading || !data ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-on-surface-variant">
                      Loading partner registry...
                    </td>
                  </tr>
                ) : (
                  data.organizations.map((org) => (
                    <tr key={org.id} className="hover:bg-surface-container-low/50">
                      <td className="px-4 py-3">
                        <p className="font-title text-sm font-semibold text-on-surface">{org.name}</p>
                        <p className="font-mono text-xs text-on-surface-variant">{org.id}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-body text-sm text-on-surface capitalize">{org.type}</p>
                        <p className="font-body text-xs text-on-surface-variant">{org.area}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-xs font-semibold text-on-surface">{org.drugLicenseNumber}</p>
                        <p className="font-body text-xs text-on-surface-variant">{org.documentName || '—'}</p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          variant={
                            org.status === 'verified'
                              ? 'success'
                              : org.status === 'pending'
                              ? 'warning'
                              : 'error'
                          }
                        >
                          {org.status}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          {org.status !== 'verified' && (
                            <button
                              type="button"
                              onClick={() => approvePartner(org)}
                              className="px-3 py-1 rounded-full bg-success text-white font-label text-xs font-semibold"
                            >
                              Approve
                            </button>
                          )}
                          {org.status === 'pending' && (
                            <button
                              type="button"
                              onClick={() => setDecisionTarget({ org, action: 'rejected' })}
                              className="px-3 py-1 rounded-full bg-error-container text-on-error-container font-label text-xs font-semibold"
                            >
                              Reject
                            </button>
                          )}
                          {org.status === 'verified' && (
                            <button
                              type="button"
                              onClick={() => setDecisionTarget({ org, action: 'suspended' })}
                              className="font-label text-xs font-semibold text-error hover:underline"
                            >
                              Suspend
                            </button>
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

      {activeTab === 'licenses' && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-container-low">
                <tr>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Store</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Fee</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Payment ref</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">License</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {data.organizations
                  .filter((o) => o.type === 'store')
                  .map((storeOrg) => (
                    <tr key={storeOrg.id}>
                      <td className="px-4 py-3">
                        <p className="font-title text-sm font-semibold text-on-surface">{storeOrg.name}</p>
                        <p className="font-body text-xs text-on-surface-variant">{storeOrg.area}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-sm tabular-nums">
                        {formatInr(storeOrg.licenseAmountInr)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-on-surface-variant">
                        {storeOrg.licensePaymentRef || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge variant={storeOrg.licenseStatus === 'paid' ? 'success' : 'warning'}>
                          {storeOrg.licenseStatus}
                        </StatusBadge>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          <form
            onSubmit={recordLicense}
            className="lg:col-span-5 bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-3.5"
          >
            <div>
              <h2 className="font-headline text-lg font-semibold text-on-surface">
                Record one-time store license
              </h2>
              <p className="font-body text-xs text-on-surface-variant mt-0.5">
                Unique payment reference is enforced; duplicate references are rejected.
              </p>
            </div>
            <label className="flex flex-col gap-1">
              <span className="font-body text-xs font-semibold text-on-surface">Select store</span>
              <select
                value={licOrgId}
                onChange={(e) => setLicOrgId(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
              >
                {data.organizations
                  .filter((o) => o.type === 'store')
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.licenseStatus})
                    </option>
                  ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-xs font-semibold text-on-surface">Unique payment reference</span>
              <input
                type="text"
                required
                placeholder="e.g. LIC-PN-2026-0092"
                value={licPaymentRef}
                onChange={(e) => setLicPaymentRef(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-xs font-semibold text-on-surface">Amount (INR)</span>
              <input
                type="number"
                required
                min={1}
                value={licAmount}
                onChange={(e) => setLicAmount(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm"
              />
            </label>
            <button
              type="submit"
              className="w-full py-2.5 rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-primary-container"
            >
              Record verified payment
            </button>
          </form>
        </div>
      )}

      {activeTab === 'tickets' && data && (
        <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-surface-container-low">
              <tr>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Ticket</th>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Reporter &amp; issue</th>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Resolution note</th>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Status</th>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container">
              {data.tickets.map((t) => (
                <tr key={t.id}>
                  <td className="px-4 py-3 font-mono text-xs tabular-nums">{t.ticketCode}</td>
                  <td className="px-4 py-3">
                    <p className="font-title text-sm font-semibold text-on-surface">{t.summary}</p>
                    <p className="font-body text-xs text-on-surface-variant">
                      {t.creatorName} ({t.creatorRole}) · Ref {t.referenceId}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <input
                      type="text"
                      placeholder={t.resolutionNote || 'Add resolution note...'}
                      value={ticketNote[t.id] ?? ''}
                      onChange={(e) => setTicketNote((prev) => ({ ...prev, [t.id]: e.target.value }))}
                      className="px-2.5 py-1.5 rounded-lg bg-surface-container-low border border-outline-variant text-xs w-48"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      variant={t.status === 'resolved' ? 'success' : t.status === 'escalated' ? 'error' : 'warning'}
                    >
                      {t.status}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      {t.status === 'open' && (
                        <button
                          type="button"
                          onClick={() => updateTicket(t, 'assigned')}
                          className="px-3 py-1 rounded-full bg-surface-container text-on-surface font-label text-xs font-semibold"
                        >
                          Assign me
                        </button>
                      )}
                      {t.status !== 'resolved' && (
                        <button
                          type="button"
                          onClick={() => updateTicket(t, 'resolved')}
                          className="px-3 py-1 rounded-full bg-success text-white font-label text-xs font-semibold"
                        >
                          Resolve
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'audit' && data && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="font-body text-xs text-on-surface-variant">
              Append-only operational ledger. Patient prescription files and raw sensitive contents remain masked.
            </p>
            <select
              aria-label="Filter audit event family"
              value={auditFamily}
              onChange={(e) => setAuditFamily(e.target.value)}
              className="px-4 py-2 rounded-full bg-surface-container-lowest border border-outline-variant font-label text-xs font-semibold"
            >
              <option value="">All event families</option>
              <option value="identity_access">Identity &amp; access</option>
              <option value="partner_eligibility">Partner eligibility</option>
              <option value="stock_movement">Stock movement</option>
              <option value="sale_reversal">Sale &amp; reversal</option>
              <option value="prescription">Prescription (masked)</option>
              <option value="procurement">Procurement</option>
              <option value="reservation">Reservations</option>
              <option value="license_finance">License &amp; finance</option>
              <option value="data_config">Data &amp; config</option>
            </select>
          </div>

          <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-container-low">
                <tr>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Timestamp</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Family / Action</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Actor</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Masked Summary</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Correlation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {data.auditLogs.map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-4 py-3 font-mono text-xs text-on-surface-variant whitespace-nowrap tabular-nums">
                      {formatDateTimeIst(ev.timestamp)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge variant={ev.outcome === 'success' ? 'neutral' : 'error'}>
                        {ev.action}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-title text-xs font-semibold text-on-surface">{ev.actorName}</p>
                      <p className="font-mono text-[11px] text-on-surface-variant">{ev.actorRole}</p>
                    </td>
                    <td className="px-4 py-3 font-body text-xs text-on-surface">{ev.summary}</td>
                    <td className="px-4 py-3 font-mono text-xs text-on-surface-variant tabular-nums">
                      {ev.correlationId}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </PortalShell>
  );
}
