/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { apiRequest, setAuthToken, type SafeUser } from './lib/api';
import type { Organization, PublicAvailabilityResult } from './types';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { StorePortal } from './pages/store/StorePortal';
import { PatientPortal } from './pages/PatientPortal';
import { WholesalerPortal } from './pages/WholesalerPortal';
import { AdminPortal } from './pages/AdminPortal';

type AppView = 'landing' | 'auth' | 'portal';

export default function App() {
  const [view, setView] = useState<AppView>('landing');
  const [authMode, setAuthMode] = useState<'signin' | 'register' | 'onboarding'>('signin');
  const [user, setUser] = useState<SafeUser | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [pendingReserveTarget, setPendingReserveTarget] = useState<PublicAvailabilityResult | null>(
    null
  );

  function handleAuthenticated(nextUser: SafeUser, nextOrg: Organization | null) {
    setUser(nextUser);
    setOrganization(nextOrg);
    setView('portal');
  }

  async function handleSignOut() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Session already invalidated or expired
    }
    setAuthToken(null);
    setUser(null);
    setOrganization(null);
    setPendingReserveTarget(null);
    setView('landing');
  }

  function handleSelectMedicineForReserve(item: PublicAvailabilityResult) {
    setPendingReserveTarget(item);
    if (user && user.role === 'patient') {
      setView('portal');
    } else {
      setAuthMode('signin');
      setView('auth');
    }
  }

  if (view === 'auth') {
    return (
      <AuthPage
        initialMode={authMode}
        currentUser={user}
        currentOrg={organization}
        onAuthenticated={handleAuthenticated}
        onOrgUpdated={(updatedOrg) => {
          setOrganization(updatedOrg);
          if (user) {
            setView('portal');
          }
        }}
        onBackToLanding={() => setView('landing')}
      />
    );
  }

  if (view === 'portal' && user) {
    if (
      user.role === 'store_owner' ||
      user.role === 'pharmacist' ||
      user.role === 'counter_staff'
    ) {
      return (
        <StorePortal
          user={user}
          organization={organization}
          onProfileUpdated={setUser}
          onOpenOnboarding={() => {
            setAuthMode('onboarding');
            setView('auth');
          }}
          onOpenLanding={() => setView('landing')}
          onSignOut={handleSignOut}
        />
      );
    }

    if (user.role === 'patient') {
      return (
        <PatientPortal
          user={user}
          initialReserveTarget={pendingReserveTarget}
          onClearInitialTarget={() => setPendingReserveTarget(null)}
          onProfileUpdated={setUser}
          onOpenLanding={() => setView('landing')}
          onSignOut={handleSignOut}
        />
      );
    }

    if (user.role === 'wholesaler') {
      return (
        <WholesalerPortal
          user={user}
          organization={organization}
          onProfileUpdated={setUser}
          onOpenOnboarding={() => {
            setAuthMode('onboarding');
            setView('auth');
          }}
          onOpenLanding={() => setView('landing')}
          onSignOut={handleSignOut}
        />
      );
    }

    if (user.role === 'admin') {
      return (
        <AdminPortal
          user={user}
          onOpenLanding={() => setView('landing')}
          onSignOut={handleSignOut}
        />
      );
    }
  }

  return (
    <LandingPage
      user={user}
      onNavigateAuth={(mode = 'signin') => {
        setAuthMode(mode);
        setView('auth');
      }}
      onOpenPortal={() => setView('portal')}
      onSelectMedicineForReserve={handleSelectMedicineForReserve}
    />
  );
}
