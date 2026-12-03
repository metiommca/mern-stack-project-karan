import React, { useState } from 'react';
import { getInitials } from '../lib/format';
import type { SafeUser } from '../lib/api';
import type { Organization } from '../types';

export type BadgeVariant = 'success' | 'warning' | 'error' | 'neutral' | 'secondary';

export function StatusBadge({
  variant = 'neutral',
  children,
}: {
  variant?: BadgeVariant;
  children: React.ReactNode;
}) {
  const styles: Record<BadgeVariant, string> = {
    success: 'bg-success-container text-on-success-container',
    warning: 'bg-warning-container text-on-warning-container',
    error: 'bg-error-container text-on-error-container',
    secondary: 'bg-secondary-container text-on-secondary-container',
    neutral: 'bg-surface-container text-on-surface-variant',
  };

  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-body text-xs font-semibold whitespace-nowrap shrink-0 ${styles[variant]}`}
    >
      {children}
    </span>
  );
}

export interface NavItem {
  id: string;
  label: string;
  icon: string;
  badgeCount?: number;
}

export function PortalShell({
  portalLabel,
  pageTitle,
  headerBadge,
  headerRight,
  navItems,
  activeNav,
  onSelectNav,
  user,
  organization,
  onSignOut,
  onOpenLanding,
  accentTone = 'primary',
  children,
}: {
  portalLabel: string;
  pageTitle: string;
  headerBadge?: React.ReactNode;
  headerRight?: React.ReactNode;
  navItems: NavItem[];
  activeNav: string;
  onSelectNav: (id: string) => void;
  user: SafeUser;
  organization: Organization | null;
  onSignOut: () => void;
  onOpenLanding: () => void;
  accentTone?: 'primary' | 'secondary' | 'admin';
  children: React.ReactNode;
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const brandBg =
    accentTone === 'secondary'
      ? 'bg-secondary text-on-secondary'
      : accentTone === 'admin'
      ? 'bg-on-surface text-surface'
      : 'bg-primary text-on-primary';

  const activeBg =
    accentTone === 'secondary'
      ? 'bg-secondary-container text-on-secondary-container'
      : 'bg-surface-variant text-primary';

  const brandIcon =
    accentTone === 'secondary' ? 'local_shipping' : accentTone === 'admin' ? 'admin_panel_settings' : 'medication';

  const sidebarContent = (
    <div className="flex flex-col justify-between h-full p-4">
      <div className="flex flex-col gap-6">
        <button
          type="button"
          onClick={onOpenLanding}
          className="flex items-center gap-2.5 px-2 pt-1 text-left rounded-lg focus-visible:outline-2 focus-visible:outline-primary"
        >
          <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${brandBg}`}>
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              {brandIcon}
            </span>
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-headline text-base font-semibold text-on-surface leading-tight truncate">
              MediStock
            </span>
            <span className="font-body text-xs font-semibold text-on-surface-variant truncate">{portalLabel}</span>
          </div>
        </button>

        <nav aria-label={portalLabel} className="flex flex-col gap-1">
          {navItems.map((item) => {
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  onSelectNav(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex items-center justify-between px-3 py-2.5 rounded-full font-label text-sm font-semibold transition-colors duration-100 whitespace-nowrap ${
                  active
                    ? activeBg
                    : 'text-on-surface-variant hover:bg-surface-container hover:text-on-surface'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badgeCount !== undefined && item.badgeCount > 0 && (
                  <span className="inline-flex items-center justify-center min-w-6 h-6 px-1.5 rounded-full bg-primary text-on-primary font-mono text-xs font-medium tabular-nums">
                    {item.badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex flex-col gap-2 pt-4">
        <div className="bg-surface-container-lowest rounded-xl p-3 flex items-center gap-2.5 border border-surface-container-high">
          <div className="w-9 h-9 rounded-full bg-secondary text-on-secondary flex items-center justify-center font-label text-xs font-semibold shrink-0">
            {getInitials(user.name)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-label text-sm font-semibold text-on-surface truncate">{user.name}</p>
            <p className="font-body text-xs text-on-surface-variant truncate">
              {organization ? organization.name : user.role === 'admin' ? 'Admin · MFA active' : 'Patient'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="flex items-center justify-center gap-2 px-3 py-2 rounded-full text-on-surface-variant hover:bg-surface-container hover:text-on-surface font-label text-xs font-semibold transition-colors"
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            logout
          </span>
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-surface text-on-surface">
      {/* Desktop Left Rail */}
      <aside className="hidden lg:block w-60 shrink-0 min-h-screen bg-surface-container-low border-r border-surface-container-high no-print">
        <div className="sticky top-0 h-screen overflow-y-auto">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[80vw] h-full bg-surface-container-low border-r border-surface-container-high z-10 overflow-y-auto">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-surface border-b border-surface-container-high px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-full bg-surface-container text-on-surface hover:bg-surface-container-high"
            >
              <span className="material-symbols-outlined text-[20px]">menu</span>
            </button>
            <h1 className="font-headline text-xl sm:text-2xl font-semibold text-on-surface truncate">
              {pageTitle}
            </h1>
            {headerBadge}
          </div>

          <div className="flex items-center gap-3 shrink-0">{headerRight}</div>
        </header>

        <main className="p-4 sm:p-6 max-w-[1200px] w-full flex-1 flex flex-col gap-6">{children}</main>
      </div>
    </div>
  );
}

export function FeedbackBanner({
  type,
  message,
  onDismiss,
}: {
  type: 'error' | 'success' | 'warning';
  message: string;
  onDismiss?: () => void;
}) {
  const classes =
    type === 'error'
      ? 'bg-error-container text-on-error-container'
      : type === 'warning'
      ? 'bg-warning-container text-on-warning-container'
      : 'bg-success-container text-on-success-container';

  const icon = type === 'error' ? 'error' : type === 'warning' ? 'warning' : 'check_circle';

  return (
    <div
      role="alert"
      className={`rounded-xl px-4 py-3 flex items-center justify-between gap-3 ${classes}`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="material-symbols-outlined text-[20px] shrink-0" aria-hidden="true">
          {icon}
        </span>
        <p className="font-body text-sm font-semibold">{message}</p>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="p-1 rounded-full hover:bg-black/10 shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]">close</span>
        </button>
      )}
    </div>
  );
}
