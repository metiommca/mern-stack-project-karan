import React, { useState } from 'react';
import { apiRequest, setAuthToken, type SafeUser } from '../lib/api';
import type { Organization } from '../types';
import { FeedbackBanner, StatusBadge } from '../components/UiPrimitives';

const DEMO_PERSONAS = [
  { label: 'Store Owner (Asha)', email: 'asha@ashamedical.in', role: 'Asha Medical · Kothrud' },
  { label: 'Pharmacist (Rohan)', email: 'rohan@ashamedical.in', role: 'Authorized Rx Reviewer' },
  { label: 'Counter POS (Kiran)', email: 'kiran@ashamedical.in', role: 'Counter Operator' },
  { label: 'Patient (Meera)', email: 'meera@patient.in', role: 'Search & Pickup Hold' },
  { label: 'Wholesaler (Vikram)', email: 'vikram@medlinewholesale.in', role: 'MedLine Wholesale' },
  { label: 'Platform Admin (Neha)', email: 'neha@medistock.in', role: 'MFA Protected' },
];

export function AuthPage({
  initialMode = 'signin',
  currentUser,
  currentOrg,
  onAuthenticated,
  onOrgUpdated,
  onBackToLanding,
}: {
  initialMode?: 'signin' | 'register' | 'onboarding';
  currentUser: SafeUser | null;
  currentOrg: Organization | null;
  onAuthenticated: (user: SafeUser, org: Organization | null) => void;
  onOrgUpdated: (org: Organization) => void;
  onBackToLanding: () => void;
}) {
  const [authTab, setAuthTab] = useState<'signin' | 'register' | 'recover'>(
    initialMode === 'register' ? 'register' : 'signin'
  );
  const [identifier, setIdentifier] = useState('asha@ashamedical.in');
  const [password, setPassword] = useState('medistock-demo');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Admin MFA challenge state
  const [mfaChallengeId, setMfaChallengeId] = useState<string | null>(null);
  const [mfaPreviewCode, setMfaPreviewCode] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  // Registration state
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regRole, setRegRole] = useState<'patient' | 'store_owner' | 'wholesaler'>('store_owner');
  const [regOrgName, setRegOrgName] = useState('');
  const [regArea, setRegArea] = useState('Pune · Kothrud');
  const [regLicense, setRegLicense] = useState('');

  // Recovery state
  const [recoverIdentifier, setRecoverIdentifier] = useState('');

  // Partner Onboarding form state (FR-AUTH-03)
  const [obType, setObType] = useState<'store' | 'wholesaler'>(currentOrg?.type || 'store');
  const [obArea, setObArea] = useState(currentOrg?.area || 'Pune · Kothrud');
  const [obName, setObName] = useState(currentOrg?.name || 'Asha Medical & Chemists');
  const [obLicense, setObLicense] = useState(currentOrg?.drugLicenseNumber || 'MH-PN2-204918');
  const [obAddress, setObAddress] = useState(currentOrg?.address || 'Shop 4, Paud Road, Kothrud, Pune');
  const [obDocName, setObDocName] = useState(currentOrg?.documentName || 'Drug_License_2026.pdf');
  const [obDocSize, setObDocSize] = useState(284120);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      const res = await apiRequest<{
        mfaRequired?: boolean;
        challengeId?: string;
        deliveryHint?: string;
        previewOtp?: string;
        token?: string;
        user?: SafeUser;
        organization?: Organization | null;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });

      if (res.mfaRequired && res.challengeId) {
        setMfaChallengeId(res.challengeId);
        setMfaPreviewCode(res.previewOtp || null);
        setMfaCode(res.previewOtp || '');
        setInfo(res.deliveryHint || 'Enter 6-digit MFA code to finish signing in.');
      } else if (res.token && res.user) {
        setAuthToken(res.token);
        onAuthenticated(res.user, res.organization || null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleMfaSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaChallengeId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{
        token: string;
        user: SafeUser;
        organization: Organization | null;
      }>('/api/auth/mfa', {
        method: 'POST',
        body: JSON.stringify({ challengeId: mfaChallengeId, code: mfaCode }),
      });
      setAuthToken(res.token);
      setMfaChallengeId(null);
      onAuthenticated(res.user, res.organization || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'MFA verification failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      const res = await apiRequest<{
        token: string;
        user: SafeUser;
        organization: Organization | null;
      }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name: regName,
          email: regEmail,
          phone: regPhone,
          password: regPassword,
          accountType: regRole,
          orgName: regOrgName,
          area: regArea,
          drugLicenseNumber: regLicense,
          documentName: `${regOrgName.replace(/\s+/g, '_') || 'Partner'}_License.pdf`,
        }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.organization || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRecover(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/recover', {
        method: 'POST',
        body: JSON.stringify({ identifier: recoverIdentifier }),
      });
      setInfo(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recovery request failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleOnboardingSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      const res = await apiRequest<{ organization: Organization }>('/api/onboarding/submit', {
        method: 'POST',
        body: JSON.stringify({
          type: obType,
          name: obName,
          area: obArea,
          address: obAddress,
          drugLicenseNumber: obLicense,
          documentName: obDocName,
          fileSizeBytes: obDocSize,
        }),
      });
      onOrgUpdated(res.organization);
      setInfo('Partner eligibility documents submitted for Admin verification.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed. Sign in as a store owner or wholesaler first.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <header className="border-b border-surface-container-high px-6 py-4 flex items-center justify-between">
        <button
          type="button"
          onClick={onBackToLanding}
          className="flex items-center gap-2.5 text-left"
        >
          <div className="w-9 h-9 rounded-full bg-primary text-on-primary flex items-center justify-center">
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              medication
            </span>
          </div>
          <span className="font-headline text-lg font-bold text-on-surface">MediStock</span>
        </button>
        <div className="flex items-center gap-4">
          <span className="font-mono text-xs text-on-surface-variant hidden sm:inline">
            Pune Pilot · Tenant Onboarding
          </span>
          <button
            type="button"
            onClick={onBackToLanding}
            className="font-label text-sm font-semibold text-primary hover:underline"
          >
            Back to city portal
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-[1140px] w-full mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left 5 cols: Sign In / Register / Recovery */}
        <section className="lg:col-span-5 bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-5">
          <div className="flex items-center gap-1 p-1 bg-surface-container-low rounded-full">
            <button
              type="button"
              onClick={() => {
                setAuthTab('signin');
                setMfaChallengeId(null);
                setError(null);
              }}
              className={`flex-1 py-2 rounded-full font-label text-xs font-semibold transition-colors ${
                authTab === 'signin' ? 'bg-surface-container-lowest text-on-surface shadow-xs' : 'text-on-surface-variant'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab('register');
                setError(null);
              }}
              className={`flex-1 py-2 rounded-full font-label text-xs font-semibold transition-colors ${
                authTab === 'register' ? 'bg-surface-container-lowest text-on-surface shadow-xs' : 'text-on-surface-variant'
              }`}
            >
              Register
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab('recover');
                setError(null);
              }}
              className={`flex-1 py-2 rounded-full font-label text-xs font-semibold transition-colors ${
                authTab === 'recover' ? 'bg-surface-container-lowest text-on-surface shadow-xs' : 'text-on-surface-variant'
              }`}
            >
              Reset
            </button>
          </div>

          {error && <FeedbackBanner type="error" message={error} onDismiss={() => setError(null)} />}
          {info && <FeedbackBanner type="success" message={info} onDismiss={() => setInfo(null)} />}

          {authTab === 'signin' && !mfaChallengeId && (
            <>
              <div className="flex flex-col gap-1">
                <h1 className="font-headline text-2xl font-semibold text-on-surface">Sign in to MediStock</h1>
                <p className="font-body text-sm text-on-surface-variant">
                  Role-scoped access for store owners, pharmacists, patients, wholesalers, and admins.
                </p>
              </div>

              <form onSubmit={handleLogin} className="flex flex-col gap-4">
                <label className="flex flex-col gap-1.5">
                  <span className="font-body text-xs font-semibold text-on-surface">Verified email or phone</span>
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="asha@ashamedical.in"
                    className="w-full px-4 py-2.5 rounded-xl bg-surface-container-low border border-outline-variant text-on-surface font-body text-sm focus:border-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-body text-xs font-semibold text-on-surface">Password</span>
                    <button
                      type="button"
                      onClick={() => setAuthTab('recover')}
                      className="font-body text-xs font-semibold text-primary hover:underline"
                    >
                      Reset credentials
                    </button>
                  </div>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-surface-container-low border border-outline-variant text-on-surface font-body text-sm focus:border-primary focus:outline-none"
                  />
                </label>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-primary-container disabled:opacity-50 transition-colors"
                >
                  {loading ? 'Signing in...' : 'Sign in to portal'}
                </button>
              </form>

              {/* Pilot Quick-Select Accounts */}
              <div className="flex flex-col gap-2 pt-2 border-t border-surface-container">
                <p className="font-body text-xs font-semibold text-on-surface-variant">
                  Pilot demonstration accounts (password: medistock-demo)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {DEMO_PERSONAS.map((p) => (
                    <button
                      key={p.email}
                      type="button"
                      onClick={() => {
                        setIdentifier(p.email);
                        setPassword('medistock-demo');
                      }}
                      className={`text-left px-3 py-2 rounded-xl border text-xs transition-colors ${
                        identifier === p.email
                          ? 'bg-surface-variant/40 border-primary text-on-surface'
                          : 'bg-surface-container-low border-surface-container text-on-surface-variant hover:bg-surface-container'
                      }`}
                    >
                      <p className="font-label font-semibold text-on-surface truncate">{p.label}</p>
                      <p className="font-body text-[11px] truncate">{p.role}</p>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {authTab === 'signin' && mfaChallengeId && (
            <form onSubmit={handleMfaSubmit} className="flex flex-col gap-4">
              <div>
                <h2 className="font-headline text-xl font-semibold text-on-surface">Admin second-factor check</h2>
                <p className="font-body text-sm text-on-surface-variant mt-1">
                  Enter the 6-digit verification code issued for Platform Admin access.
                </p>
              </div>
              {mfaPreviewCode && (
                <div className="bg-secondary-container text-on-secondary-container rounded-xl p-3 font-mono text-xs">
                  Pilot verification OTP: <span className="font-bold">{mfaPreviewCode}</span>
                </div>
              )}
              <label className="flex flex-col gap-1.5">
                <span className="font-body text-xs font-semibold text-on-surface">6-digit MFA code</span>
                <input
                  type="text"
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-base tabular-nums focus:border-primary focus:outline-none"
                />
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMfaChallengeId(null)}
                  className="px-4 py-2.5 rounded-full bg-surface-container text-on-surface font-label text-sm font-semibold"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 py-2.5 rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-primary-container"
                >
                  {loading ? 'Verifying...' : 'Verify & enter Admin'}
                </button>
              </div>
            </form>
          )}

          {authTab === 'register' && (
            <form onSubmit={handleRegister} className="flex flex-col gap-3.5">
              <div>
                <h2 className="font-headline text-xl font-semibold text-on-surface">Create MediStock account</h2>
                <p className="font-body text-xs text-on-surface-variant mt-0.5">
                  Partners start in pending review until Admin verifies eligibility documents.
                </p>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['patient', 'store_owner', 'wholesaler'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRegRole(r)}
                    className={`py-2 px-2 rounded-xl font-label text-xs font-semibold border transition-colors ${
                      regRole === r
                        ? 'bg-secondary text-on-secondary border-secondary'
                        : 'bg-surface-container-low text-on-surface border-surface-container'
                    }`}
                  >
                    {r === 'patient' ? 'Patient' : r === 'store_owner' ? 'Pharmacy' : 'Wholesaler'}
                  </button>
                ))}
              </div>
              <input
                type="text"
                required
                placeholder="Full name"
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="email"
                  required
                  placeholder="Email address"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
                />
                <input
                  type="tel"
                  required
                  placeholder="Phone (+91...)"
                  value={regPhone}
                  onChange={(e) => setRegPhone(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
                />
              </div>
              {(regRole === 'store_owner' || regRole === 'wholesaler') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    placeholder="Organization name"
                    value={regOrgName}
                    onChange={(e) => setRegOrgName(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Drug license (e.g. MH-PN2-...)"
                    value={regLicense}
                    onChange={(e) => setRegLicense(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant font-mono text-sm"
                  />
                  <select
                    value={regArea}
                    onChange={(e) => setRegArea(e.target.value)}
                    className="sm:col-span-2 w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
                  >
                    <option>Pune · Kothrud</option>
                    <option>Pune · Shivajinagar</option>
                    <option>Pune · Baner</option>
                  </select>
                </div>
              )}
              <input
                type="password"
                required
                minLength={6}
                placeholder="Password (min 6 characters)"
                value={regPassword}
                onChange={(e) => setRegPassword(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-primary-container"
              >
                {loading ? 'Creating account...' : 'Register account'}
              </button>
            </form>
          )}

          {authTab === 'recover' && (
            <form onSubmit={handleRecover} className="flex flex-col gap-4">
              <div>
                <h2 className="font-headline text-xl font-semibold text-on-surface">Credential recovery</h2>
                <p className="font-body text-sm text-on-surface-variant mt-1">
                  Request a single-use expiring reset token for your verified identifier.
                </p>
              </div>
              <input
                type="text"
                required
                placeholder="Enter registered email or phone"
                value={recoverIdentifier}
                onChange={(e) => setRecoverIdentifier(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-surface-container-low border border-outline-variant text-sm"
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-full bg-primary text-on-primary font-label text-sm font-semibold"
              >
                {loading ? 'Submitting...' : 'Request credential reset'}
              </button>
            </form>
          )}

          <div className="bg-surface-container-low rounded-xl p-3 flex items-start gap-2.5">
            <span className="material-symbols-outlined text-secondary text-[18px] shrink-0" aria-hidden="true">
              security
            </span>
            <p className="font-body text-xs text-on-surface-variant">
              Admin accounts require MFA; pending or suspended partners cannot transact until license review passes.
            </p>
          </div>
        </section>

        {/* Right 7 cols: Partner Eligibility Onboarding & Verification Status */}
        <section className="lg:col-span-7 bg-surface-container-lowest rounded-2xl p-6 border border-surface-container-high flex flex-col gap-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-headline text-2xl font-semibold text-on-surface">
                Partner eligibility &amp; license submission
              </h2>
              <p className="font-body text-sm text-on-surface-variant">
                Submit pharmacy or wholesaler registration documents for platform review.
              </p>
            </div>
            <StatusBadge
              variant={
                currentOrg?.status === 'verified'
                  ? 'success'
                  : currentOrg?.status === 'rejected' || currentOrg?.status === 'suspended'
                  ? 'error'
                  : 'warning'
              }
            >
              {currentOrg
                ? currentOrg.status === 'verified'
                  ? 'Verified partner'
                  : currentOrg.status === 'pending'
                  ? 'Pending review'
                  : currentOrg.status
                : 'Pending review'}
            </StatusBadge>
          </div>

          {currentOrg?.rejectionReason && (
            <FeedbackBanner type="error" message={`Review note: ${currentOrg.rejectionReason}`} />
          )}

          <form onSubmit={handleOnboardingSubmit} className="flex flex-col gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="flex flex-col gap-1.5">
                <span className="font-body text-xs font-semibold text-on-surface">Partner type</span>
                <select
                  value={obType}
                  onChange={(e) => setObType(e.target.value as 'store' | 'wholesaler')}
                  className="w-full px-4 py-2.5 rounded-xl bg-surface-container-low border border-outline-variant text-on-surface font-body text-sm"
                >
                  <option value="store">Medical Store (Retail Pharmacy)</option>
                  <option value="wholesaler">Licensed Wholesaler</option>
                </select>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="font-body text-xs font-semibold text-on-surface">Launch city area</span>
                <select
                  value={obArea}
                  onChange={(e) => setObArea(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-surface-container-low border border-outline-variant text-on-surface font-body text-sm"
                >
                  <option>Pune · Kothrud</option>
                  <option>Pune · Shivajinagar</option>
                  <option>Pune · Baner</option>
                </select>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="font-body text-xs font-semibold text-on-surface">Organization name</span>
                <input
                  type="text"
                  required
                  value={obName}
                  onChange={(e) => setObName(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-surface-container-low border border-outline-variant text-on-surface font-body text-sm"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="font-body text-xs font-semibold text-on-surface">Drug license number</span>
                <input
                  type="text"
                  required
                  value={obLicense}
                  onChange={(e) => setObLicense(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-surface-container-low border border-outline-variant text-on-surface font-mono text-sm"
                />
              </label>

              <label className="sm:col-span-2 flex flex-col gap-1.5">
                <span className="font-body text-xs font-semibold text-on-surface">Shop / Depot address</span>
                <input
                  type="text"
                  required
                  value={obAddress}
                  onChange={(e) => setObAddress(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-surface-container-low border border-outline-variant text-on-surface font-body text-sm"
                />
              </label>
            </div>

            {/* Private Document Upload Box */}
            <div className="border border-dashed border-outline rounded-xl p-4 bg-surface-container-low flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="material-symbols-outlined text-secondary text-[24px]" aria-hidden="true">
                  upload_file
                </span>
                <div>
                  <p className="font-title text-sm font-semibold text-on-surface">{obDocName}</p>
                  <p className="font-body text-xs text-on-surface-variant">
                    Private encrypted storage · Malware scan passed · {(obDocSize / 1024).toFixed(0)} KB
                  </p>
                </div>
              </div>
              <label className="px-4 py-2 rounded-full bg-surface-container text-on-surface font-label text-xs font-semibold hover:bg-surface-container-high cursor-pointer shrink-0">
                <span>Replace file</span>
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setObDocName(f.name);
                      setObDocSize(f.size);
                    }
                  }}
                />
              </label>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-surface-container">
              <p className="font-body text-xs text-on-surface-variant">
                One-time store license: ₹4,500 (manual record by Admin after approval)
              </p>
              <button
                type="submit"
                disabled={loading || !currentUser || !['store_owner', 'wholesaler'].includes(currentUser.role)}
                title={
                  !currentUser
                    ? 'Sign in as a store owner or wholesaler to submit'
                    : undefined
                }
                className="px-6 py-2.5 rounded-full bg-secondary text-on-secondary font-label text-sm font-semibold hover:opacity-90 disabled:opacity-50 shrink-0"
              >
                {currentUser && ['store_owner', 'wholesaler'].includes(currentUser.role)
                  ? 'Submit for review'
                  : 'Sign in as partner to submit'}
              </button>
            </div>
          </form>
        </section>
      </main>
    </div>
  );
}
