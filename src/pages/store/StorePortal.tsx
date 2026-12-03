import React, { useEffect, useState } from 'react';
import { apiRequest, type SafeUser } from '../../lib/api';
import type { Organization, Reservation } from '../../types';
import { FeedbackBanner, PortalShell, StatusBadge, type NavItem } from '../../components/UiPrimitives';
import {
  StoreDashboardView,
  type ReorderSuggestion,
  type StoreDashboardData,
} from './StoreDashboardView';
import { StoreInventoryViews } from './StoreInventoryViews';
import { StorePosViews } from './StorePosViews';
import { StoreProcurementView } from './StoreProcurementView';
import { StoreRxQueueView } from './StoreRxQueueView';
import { StoreReportsAndStaffView, SupportAlertsView } from './StoreReportsStaffAlertsView';

type StoreTab = 'dashboard' | 'inventory' | 'pos' | 'procurement' | 'rx' | 'reports' | 'alerts';

export function StorePortal({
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
  const [activeTab, setActiveTab] = useState<StoreTab>('dashboard');
  const [dashboardData, setDashboardData] = useState<StoreDashboardData | null>(null);
  const [loadingDash, setLoadingDash] = useState(true);
  const [dashError, setDashError] = useState<string | null>(null);

  const [preloadedReservation, setPreloadedReservation] = useState<Reservation | null>(null);
  const [pendingSuggestion, setPendingSuggestion] = useState<ReorderSuggestion | null>(null);

  const isOwner = user.role === 'store_owner';
  const canVerifyRx = Boolean(user.rxAuthorized);
  const activeOrg = dashboardData?.organization || organization;

  async function loadDashboard() {
    setLoadingDash(true);
    setDashError(null);
    try {
      const res = await apiRequest<StoreDashboardData>('/api/store/dashboard');
      setDashboardData(res);
    } catch (err) {
      setDashError(err instanceof Error ? err.message : 'Unable to load store workspace.');
    } finally {
      setLoadingDash(false);
    }
  }

  useEffect(() => {
    loadDashboard();
  }, [activeTab]);

  const unreadAlerts = dashboardData ? dashboardData.alerts.filter((a) => !a.read).length : 0;
  const pendingRxCount = dashboardData?.kpis.awaitingRxCount || 0;

  const navItems: NavItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
    { id: 'inventory', label: 'Inventory', icon: 'inventory_2' },
    { id: 'pos', label: 'Sales & POS', icon: 'point_of_sale' },
    ...(isOwner || user.role === 'pharmacist'
      ? [{ id: 'procurement', label: 'Procurement', icon: 'local_shipping' }]
      : []),
    {
      id: 'rx',
      label: 'Rx Queue',
      icon: 'prescriptions',
      badgeCount: canVerifyRx ? pendingRxCount : undefined,
    },
    ...(isOwner || user.role === 'pharmacist'
      ? [{ id: 'reports', label: 'Reports & Staff', icon: 'monitoring' }]
      : []),
    {
      id: 'alerts',
      label: 'Alerts & Settings',
      icon: 'notifications',
      badgeCount: unreadAlerts,
    },
  ];

  const pageTitles: Record<StoreTab, string> = {
    dashboard: activeOrg?.name || 'Store Dashboard',
    inventory: 'Inventory, Batches & Ledger',
    pos: 'Counter POS & Invoices',
    procurement: 'Procurement & Verified Receipt',
    rx: 'Pharmacist Rx Verification Queue',
    reports: 'Reports, Expenses & Staff',
    alerts: 'Alerts, License & Support',
  };

  const statusBadge = activeOrg ? (
    <StatusBadge
      variant={
        activeOrg.status === 'verified'
          ? 'success'
          : activeOrg.status === 'pending'
          ? 'warning'
          : 'error'
      }
    >
      {activeOrg.status === 'verified'
        ? `Verified · ${activeOrg.area.replace('Pune · ', '')}`
        : `Status: ${activeOrg.status}`}
    </StatusBadge>
  ) : null;

  return (
    <PortalShell
      portalLabel="Store Portal"
      pageTitle={pageTitles[activeTab]}
      headerBadge={statusBadge}
      headerRight={
        <div className="flex items-center gap-2.5">
          {activeTab !== 'pos' && (
            <button
              type="button"
              onClick={() => setActiveTab('pos')}
              className="px-4 py-2 rounded-full bg-primary text-on-primary font-label text-xs sm:text-sm font-semibold hover:bg-primary-container transition-colors whitespace-nowrap"
            >
              New counter sale
            </button>
          )}
        </div>
      }
      navItems={navItems}
      activeNav={activeTab}
      onSelectNav={(id) => setActiveTab(id as StoreTab)}
      user={user}
      organization={activeOrg}
      onSignOut={onSignOut}
      onOpenLanding={onOpenLanding}
      accentTone="primary"
    >
      {activeOrg && activeOrg.status !== 'verified' && (
        <div className="bg-warning-container text-on-warning-container rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span className="material-symbols-outlined text-[20px] shrink-0 mt-0.5" aria-hidden="true">
              verified_user
            </span>
            <div>
              <p className="font-title text-sm font-semibold">
                Partner status: {activeOrg.status} — Store transactions are restricted
              </p>
              <p className="font-body text-xs mt-0.5">
                {activeOrg.rejectionReason
                  ? `Review note: ${activeOrg.rejectionReason}. Update and resubmit your eligibility documents.`
                  : 'Admin license review must pass before POS sales, PO approvals, and verified receipts are enabled.'}
              </p>
            </div>
          </div>
          {isOwner && (
            <button
              type="button"
              onClick={onOpenOnboarding}
              className="px-4 py-2 rounded-full bg-on-warning-container text-surface font-label text-xs font-semibold shrink-0"
            >
              Review onboarding
            </button>
          )}
        </div>
      )}

      {dashError && <FeedbackBanner type="error" message={dashError} onDismiss={() => setDashError(null)} />}

      {activeTab === 'dashboard' && (
        loadingDash && !dashboardData ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-32 rounded-2xl bg-surface-container animate-pulse" />
            ))}
          </div>
        ) : dashboardData ? (
          <StoreDashboardView
            data={dashboardData}
            canVerifyRx={canVerifyRx}
            onNavigate={(tab) => setActiveTab(tab as StoreTab)}
            onOpenPosWithReservation={(rsv) => {
              setPreloadedReservation(rsv);
              setActiveTab('pos');
            }}
            onDraftPoFromSuggestion={(suggestion) => {
              setPendingSuggestion(suggestion);
              setActiveTab('procurement');
            }}
          />
        ) : null
      )}

      {activeTab === 'inventory' && <StoreInventoryViews isOwner={isOwner} />}

      {activeTab === 'pos' && (
        <StorePosViews
          isOwner={isOwner}
          canVerifyRx={canVerifyRx}
          preloadedReservation={preloadedReservation}
          onClearPreloadedReservation={() => setPreloadedReservation(null)}
        />
      )}

      {activeTab === 'procurement' && (
        <StoreProcurementView
          isOwner={isOwner}
          pendingSuggestion={pendingSuggestion}
          onClearSuggestion={() => setPendingSuggestion(null)}
        />
      )}

      {activeTab === 'rx' && <StoreRxQueueView canVerifyRx={canVerifyRx} />}

      {activeTab === 'reports' && <StoreReportsAndStaffView isOwner={isOwner} />}

      {activeTab === 'alerts' && (
        <SupportAlertsView
          organization={activeOrg}
          user={user}
          onProfileUpdated={onProfileUpdated}
        />
      )}
    </PortalShell>
  );
}
