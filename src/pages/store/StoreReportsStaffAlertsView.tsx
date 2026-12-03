import React, { useEffect, useState } from 'react';
import { apiRequest, type SafeUser } from '../../lib/api';
import { formatDateShort, formatDateTimeIst, formatInr } from '../../lib/format';
import type { AlertNotification, OperatingExpense, Organization, SupportTicket } from '../../types';
import { FeedbackBanner, StatusBadge } from '../../components/UiPrimitives';

interface ReportsResponse {
  summary: {
    committedCount: number;
    reversedCount: number;
    totalRevenueInr: number;
    totalBatchCostInr: number;
    grossMarginInr: number;
    marginPercent: number;
    activeExpensesInr: number;
    netOperatingEstimateInr: number;
  };
  expenses: OperatingExpense[];
  staff: SafeUser[];
}

export function StoreReportsAndStaffView({ isOwner }: { isOwner: boolean }) {
  const [data, setData] = useState<ReportsResponse | null>(null);
  const [expCategory, setExpCategory] = useState('Cold chain & utilities');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');

  // Invite staff state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState<'pharmacist' | 'counter_staff'>('counter_staff');
  const [staffRegNo, setStaffRegNo] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function loadReports() {
    try {
      const res = await apiRequest<ReportsResponse>('/api/store/reports');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load reports.');
    }
  }

  useEffect(() => {
    loadReports();
  }, []);

  async function addExpense(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiRequest('/api/store/expenses', {
        method: 'POST',
        body: JSON.stringify({
          category: expCategory,
          description: expDesc,
          amountInr: Number(expAmount),
        }),
      });
      setExpDesc('');
      setExpAmount('');
      setSuccess('Operating expense recorded.');
      await loadReports();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record expense.');
    }
  }

  async function inviteStaff(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiRequest('/api/store/staff/invite', {
        method: 'POST',
        body: JSON.stringify({
          name: staffName,
          email: staffEmail,
          role: staffRole,
          registrationNumber: staffRegNo,
        }),
      });
      setStaffName('');
      setStaffEmail('');
      setStaffRegNo('');
      setInviteOpen(false);
      setSuccess('Staff member invited to store scope.');
      await loadReports();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invite failed.');
    }
  }

  async function toggleStaffActive(member: SafeUser) {
    setError(null);
    try {
      await apiRequest(`/api/store/staff/${member.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !member.isActive }),
      });
      setSuccess(`${member.name} access ${member.isActive ? 'revoked' : 'restored'}.`);
      await loadReports();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    }
  }

  if (!data) {
    return <p className="text-sm text-on-surface-variant">Loading sales, margin &amp; staff reports...</p>;
  }

  return (
    <div className="flex flex-col gap-6">
      {error && <FeedbackBanner type="error" message={error} onDismiss={() => setError(null)} />}
      {success && <FeedbackBanner type="success" message={success} onDismiss={() => setSuccess(null)} />}

      {/* Reconciled Financial Summary */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
        <article className="h-full bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col justify-between gap-2">
          <h2 className="font-title text-sm font-semibold text-on-surface-variant">Reconciled sales</h2>
          <div>
            <p className="font-mono text-2xl font-semibold text-on-surface tabular-nums">
              {formatInr(data.summary.totalRevenueInr)}
            </p>
            <p className="font-body text-xs text-on-surface-variant mt-1">
              {data.summary.committedCount} committed sales · {data.summary.reversedCount} reversals
            </p>
          </div>
        </article>

        <article className="h-full bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col justify-between gap-2">
          <h2 className="font-title text-sm font-semibold text-on-surface-variant">Accepted batch cost</h2>
          <div>
            <p className="font-mono text-2xl font-semibold text-on-surface tabular-nums">
              {formatInr(data.summary.totalBatchCostInr)}
            </p>
            <p className="font-body text-xs text-on-surface-variant mt-1">100% matched to verified POs</p>
          </div>
        </article>

        <article className="h-full bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col justify-between gap-2">
          <h2 className="font-title text-sm font-semibold text-on-surface-variant">
            Gross margin &amp; net estimate
          </h2>
          <div>
            <p className="font-mono text-2xl font-semibold text-secondary tabular-nums">
              {formatInr(data.summary.grossMarginInr)}
            </p>
            <p className="font-body text-xs text-on-surface-variant mt-1">
              {data.summary.marginPercent}% margin · Net after expenses:{' '}
              <span className="font-mono">{formatInr(data.summary.netOperatingEstimateInr)}</span> (non-accounting estimate)
            </p>
          </div>
        </article>
      </section>

      {/* Operating Expenses (P1) */}
      <section className="bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-4">
        <div>
          <h2 className="font-headline text-lg font-semibold text-on-surface">
            Operating expenses (non-accounting tracker)
          </h2>
          <p className="font-body text-xs text-on-surface-variant">
            Deducted from gross margin for operational visibility.
          </p>
        </div>

        {isOwner && (
          <form onSubmit={addExpense} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <select
              value={expCategory}
              onChange={(e) => setExpCategory(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
            >
              <option>Cold chain &amp; utilities</option>
              <option>Counter supplies</option>
              <option>Shop rent &amp; upkeep</option>
            </select>
            <input
              type="text"
              required
              placeholder="Expense description"
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              className="sm:col-span-2 px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
            />
            <div className="flex items-center gap-2">
              <input
                type="number"
                required
                min={1}
                placeholder="₹ Amount"
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-full bg-secondary text-on-secondary font-label text-xs font-semibold shrink-0"
              >
                Add
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-surface-container">
          {data.expenses.map((exp) => (
            <div key={exp.id} className="py-2.5 flex items-center justify-between gap-4">
              <div>
                <p className="font-title text-sm font-semibold text-on-surface">{exp.description}</p>
                <p className="font-body text-xs text-on-surface-variant">
                  {exp.category} · {formatDateShort(exp.date)} · {exp.actorName}
                </p>
              </div>
              <span className="font-mono text-sm font-semibold tabular-nums">{formatInr(exp.amountInr)}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Staff Delegation & Role Controls */}
      <section className="bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-headline text-lg font-semibold text-on-surface">Store staff &amp; authorized roles</h2>
            <p className="font-body text-xs text-on-surface-variant">
              Only qualified, owner-authorized pharmacists can approve restricted prescriptions.
            </p>
          </div>
          {isOwner && (
            <button
              type="button"
              onClick={() => setInviteOpen(!inviteOpen)}
              className="px-5 py-2 rounded-full bg-secondary text-on-secondary font-label text-xs font-semibold hover:opacity-90 shrink-0"
            >
              {inviteOpen ? 'Cancel invite' : 'Invite staff'}
            </button>
          )}
        </div>

        {inviteOpen && isOwner && (
          <form onSubmit={inviteStaff} className="bg-surface-container-low rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              placeholder="Staff full name"
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant text-sm"
            />
            <input
              type="email"
              required
              placeholder="Staff email"
              value={staffEmail}
              onChange={(e) => setStaffEmail(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant text-sm"
            />
            <select
              value={staffRole}
              onChange={(e) => setStaffRole(e.target.value as 'pharmacist' | 'counter_staff')}
              className="px-3.5 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant text-sm"
            >
              <option value="counter_staff">Counter Operator (POS only)</option>
              <option value="pharmacist">Registered Pharmacist (Rx Verification)</option>
            </select>
            {staffRole === 'pharmacist' && (
              <input
                type="text"
                required
                placeholder="State Pharmacy Reg. No (e.g. MSC-PH-...)"
                value={staffRegNo}
                onChange={(e) => setStaffRegNo(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant font-mono text-sm"
              />
            )}
            <div className="sm:col-span-2 flex justify-end">
              <button
                type="submit"
                className="px-5 py-2 rounded-full bg-primary text-on-primary font-label text-xs font-semibold"
              >
                Send scoped invite
              </button>
            </div>
          </form>
        )}

        <div className="rounded-xl overflow-hidden border border-surface-container">
          <table className="w-full text-left border-collapse">
            <thead className="bg-surface-container-low">
              <tr>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Staff member</th>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Role</th>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Rx Verification</th>
                <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container">
              {data.staff.map((member) => (
                <tr key={member.id}>
                  <td className="px-4 py-3">
                    <p className="font-title text-sm font-semibold text-on-surface">{member.name}</p>
                    <p className="font-mono text-xs text-on-surface-variant">{member.email}</p>
                  </td>
                  <td className="px-4 py-3 font-body text-sm text-on-surface-variant">
                    {member.role === 'store_owner'
                      ? 'Store Owner'
                      : member.role === 'pharmacist'
                      ? 'Registered Pharmacist'
                      : 'Counter Operator'}
                  </td>
                  <td className="px-4 py-3">
                    {member.rxAuthorized ? (
                      <StatusBadge variant="success">Authorized ({member.registrationNumber})</StatusBadge>
                    ) : (
                      <span className="font-body text-xs text-on-surface-variant">
                        {member.role === 'store_owner' ? 'Owner only (no Rx)' : 'POS only'}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {member.role === 'store_owner' ? (
                      <StatusBadge variant="neutral">Owner</StatusBadge>
                    ) : isOwner ? (
                      <button
                        type="button"
                        onClick={() => toggleStaffActive(member)}
                        className="font-label text-xs font-semibold text-primary hover:underline"
                      >
                        {member.isActive ? 'Revoke' : 'Restore'}
                      </button>
                    ) : (
                      <StatusBadge variant={member.isActive ? 'success' : 'error'}>
                        {member.isActive ? 'Active' : 'Revoked'}
                      </StatusBadge>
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

export function SupportAlertsView({
  organization,
  user,
  onProfileUpdated,
}: {
  organization: Organization | null;
  user: SafeUser;
  onProfileUpdated: (u: SafeUser) => void;
}) {
  const [alerts, setAlerts] = useState<AlertNotification[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [category, setCategory] = useState('PO / Delivery discrepancy');
  const [referenceId, setReferenceId] = useState('');
  const [summary, setSummary] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function loadAlertsAndTickets() {
    try {
      const res = await apiRequest<{ alerts: AlertNotification[]; tickets: SupportTicket[] }>('/api/alerts');
      setAlerts(res.alerts);
      setTickets(res.tickets);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load alerts.');
    }
  }

  useEffect(() => {
    loadAlertsAndTickets();
  }, []);

  async function markRead(id: string) {
    await apiRequest(`/api/alerts/${id}/read`, { method: 'POST' });
    await loadAlertsAndTickets();
  }

  async function createTicket(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      const res = await apiRequest<{ ticket: SupportTicket }>('/api/tickets', {
        method: 'POST',
        body: JSON.stringify({ category, referenceId, summary }),
      });
      setReferenceId('');
      setSummary('');
      setSuccess(`Support ticket ${res.ticket.ticketCode} created.`);
      await loadAlertsAndTickets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create ticket.');
    }
  }

  async function togglePref(key: keyof SafeUser['notificationPrefs']) {
    const nextPrefs = { ...user.notificationPrefs, [key]: !user.notificationPrefs[key] };
    const res = await apiRequest<{ user: SafeUser }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({ notificationPrefs: nextPrefs }),
    });
    onProfileUpdated(res.user);
    setSuccess('Notification preferences saved.');
  }

  return (
    <div className="flex flex-col gap-6">
      {error && <FeedbackBanner type="error" message={error} onDismiss={() => setError(null)} />}
      {success && <FeedbackBanner type="success" message={success} onDismiss={() => setSuccess(null)} />}

      {/* License & Profile Summary if Store/Partner */}
      {organization && (
        <section className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-headline text-base font-semibold text-on-surface">
              Store license &amp; verification · {organization.name}
            </h2>
            <p className="font-body text-xs text-on-surface-variant mt-0.5">
              DL #{organization.drugLicenseNumber} · {organization.address} · One-time license:{' '}
              {formatInr(organization.licenseAmountInr)}{' '}
              {organization.licensePaymentRef ? `(Ref ${organization.licensePaymentRef})` : ''}
            </p>
          </div>
          <StatusBadge variant={organization.licenseStatus === 'paid' ? 'success' : 'warning'}>
            License {organization.licenseStatus}
          </StatusBadge>
        </section>
      )}

      {/* Alerts Feed */}
      {alerts.length > 0 && (
        <section className="bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-3">
          <h2 className="font-headline text-lg font-semibold text-on-surface">In-app operational alerts</h2>
          <div className="divide-y divide-surface-container">
            {alerts.map((al) => (
              <div key={al.id} className="py-3 flex items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      variant={
                        al.severity === 'error' ? 'error' : al.severity === 'warning' ? 'warning' : 'secondary'
                      }
                    >
                      {al.category.replace('_', ' ')}
                    </StatusBadge>
                    <span className="font-mono text-xs text-on-surface-variant">{formatDateTimeIst(al.createdAt)}</span>
                  </div>
                  <p className="font-title text-sm font-semibold text-on-surface mt-1">{al.title}</p>
                  <p className="font-body text-xs text-on-surface-variant">{al.detail}</p>
                </div>
                {!al.read ? (
                  <button
                    type="button"
                    onClick={() => markRead(al.id)}
                    className="px-3.5 py-1.5 rounded-full bg-surface-container text-on-surface font-label text-xs font-semibold shrink-0"
                  >
                    Acknowledge
                  </button>
                ) : (
                  <span className="font-body text-xs text-on-surface-variant">Read</span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 cols: Scoped Support Tickets */}
        <section className="lg:col-span-7 flex flex-col gap-3">
          <h2 className="font-headline text-lg font-semibold text-on-surface">Scoped support tickets</h2>
          <div className="bg-surface-container-lowest rounded-2xl border border-surface-container-high overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-container-low">
                <tr>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Ticket</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Issue</th>
                  <th className="px-4 py-3 font-label text-xs font-semibold text-on-surface-variant">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {tickets.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-4 py-8 text-center text-sm text-on-surface-variant">
                      No support tickets yet.
                    </td>
                  </tr>
                ) : (
                  tickets.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">{t.ticketCode}</td>
                      <td className="px-4 py-3">
                        <p className="font-title text-sm font-semibold text-on-surface">{t.summary}</p>
                        <p className="font-mono text-xs text-on-surface-variant">Ref: {t.referenceId}</p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          variant={t.status === 'resolved' ? 'success' : t.status === 'escalated' ? 'error' : 'warning'}
                        >
                          {t.status}
                        </StatusBadge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right 5 cols: Create Support Ticket + Notification Preferences */}
        <aside className="lg:col-span-5 flex flex-col gap-5">
          <form
            onSubmit={createTicket}
            className="bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-3.5"
          >
            <div>
              <h2 className="font-headline text-lg font-semibold text-on-surface">Submit support ticket</h2>
              <p className="font-body text-xs text-on-surface-variant mt-0.5">
                Do not include patient prescription content in support messages.
              </p>
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-body text-xs font-semibold text-on-surface">Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
              >
                <option>PO / Delivery discrepancy</option>
                <option>Invoice / POS retry</option>
                <option>Account or license</option>
                <option>Reservation pickup inquiry</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-body text-xs font-semibold text-on-surface">Correlation or reference ID</span>
              <input
                type="text"
                placeholder="e.g. PO-2026-0419 or corr_8f21a"
                value={referenceId}
                onChange={(e) => setReferenceId(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-body text-xs font-semibold text-on-surface">Issue summary</span>
              <textarea
                rows={2}
                required
                placeholder="Describe the operational discrepancy..."
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
              />
            </label>

            <button
              type="submit"
              className="w-full py-2.5 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-primary-container"
            >
              Create support ticket
            </button>
          </form>

          <div className="bg-surface-container-lowest rounded-2xl p-5 border border-surface-container-high flex flex-col gap-2.5">
            <h3 className="font-title text-sm font-semibold text-on-surface">Notification preferences</h3>
            {(
              [
                ['lowStock', 'Low stock alerts'],
                ['nearExpiry', 'Near-expiry alerts (30d)'],
                ['reservations', 'Patient reservation updates'],
                ['procurement', 'PO dispatch & status updates'],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="flex items-center justify-between text-sm cursor-pointer">
                <span className="text-on-surface-variant">{label}</span>
                <input
                  type="checkbox"
                  checked={user.notificationPrefs[k]}
                  onChange={() => togglePref(k)}
                  className="rounded border-outline text-primary focus:ring-primary"
                />
              </label>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
