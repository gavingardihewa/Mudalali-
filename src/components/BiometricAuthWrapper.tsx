import React, { useEffect, useState } from 'react';
import {
  BiometricCapabilityInfo,
  BiometricProfileStatus,
  Language,
  UserProfile,
  UserRole
} from '../types';
import {
  authenticateWithBiometric,
  detectBiometricCapabilities,
  enrollBiometricForProfile,
  fetchBiometricStatuses,
  revokeBiometricForRole,
  toggleBiometric2FA
} from '../utils/biometricAuth';
import {
  ScanFace,
  Fingerprint,
  ShieldCheck,
  KeyRound,
  Lock,
  CheckCircle2,
  X,
  Trash2,
  AlertTriangle
} from 'lucide-react';

export interface BiometricWrapperContextValue {
  capabilities: BiometricCapabilityInfo;
  statuses: Record<UserRole, BiometricProfileStatus>;
  isBusy: boolean;
  openEnrollForRole: (role: UserRole, prefilledPin?: string) => void;
  openUnlockForRole: (role: UserRole) => void;
  openManageForRole: (role: UserRole) => void;
}

interface BiometricAuthWrapperProps {
  language: Language;
  currentUser: UserProfile | null;
  authToken: string | null;
  selectedRole: UserRole;
  onAuthenticated: (profile: UserProfile, token: string, label: string) => void;
  children: (ctx: BiometricWrapperContextValue) => React.ReactNode;
}

type OverlayMode = 'enroll' | 'unlock' | 'manage' | null;

const DEFAULT_STATUS = (role: UserRole): BiometricProfileStatus => ({
  role,
  enrolled: false,
  credentialCount: 0,
  deviceLabel: null,
  mode: null,
  enrolledAt: null,
  lastUsedAt: null,
  requireTwoFactor: role === 'mudalali'
});

export const BiometricAuthWrapper: React.FC<BiometricAuthWrapperProps> = ({
  language,
  currentUser,
  authToken,
  selectedRole,
  onAuthenticated,
  children
}) => {
  const [capabilities, setCapabilities] = useState<BiometricCapabilityInfo>({
    webAuthnSupported: false,
    platformAuthenticatorAvailable: false,
    inEmbeddedFrame: false,
    biometricLabel: 'Face ID / Touch ID',
    platformKind: 'faceid'
  });

  const [statuses, setStatuses] = useState<Record<UserRole, BiometricProfileStatus>>({
    accountant: DEFAULT_STATUS('accountant'),
    mudalali: DEFAULT_STATUS('mudalali')
  });

  const [overlayMode, setOverlayMode] = useState<OverlayMode>(null);
  const [targetRole, setTargetRole] = useState<UserRole>(selectedRole);
  const [pinInput, setPinInput] = useState('');
  const [scanStage, setScanStage] = useState<'idle' | 'scanning' | 'verified' | 'error'>('idle');
  const [modalError, setModalError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const refreshStatuses = async () => {
    const remote = await fetchBiometricStatuses();
    if (remote) {
      setStatuses(remote);
    }
  };

  useEffect(() => {
    detectBiometricCapabilities().then(setCapabilities);
    refreshStatuses();
  }, []);

  const roleDisplayName = targetRole === 'accountant' ? 'Accountant' : 'Mudalali';
  const targetStatus = statuses[targetRole];
  const hasActiveSessionForTarget = Boolean(authToken && currentUser?.role === targetRole);

  const openEnrollForRole = (role: UserRole, prefilledPin = '') => {
    setTargetRole(role);
    setPinInput(prefilledPin);
    setModalError(null);
    setScanStage('idle');
    setOverlayMode('enroll');
  };

  const openUnlockForRole = (role: UserRole) => {
    setTargetRole(role);
    setPinInput('');
    setModalError(null);
    setScanStage('idle');
    setOverlayMode('unlock');
  };

  const openManageForRole = (role: UserRole) => {
    setTargetRole(role);
    setPinInput('');
    setModalError(null);
    setScanStage('idle');
    setOverlayMode('manage');
  };

  const closeOverlay = () => {
    if (isBusy) return;
    setOverlayMode(null);
    setModalError(null);
    setPinInput('');
    setScanStage('idle');
  };

  const handleEnrollSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    setScanStage('scanning');
    setIsBusy(true);

    const res = await enrollBiometricForProfile(targetRole, {
      pin: pinInput.trim() || undefined,
      authToken: hasActiveSessionForTarget ? authToken : undefined
    });

    setIsBusy(false);
    if (!res.success) {
      setScanStage('error');
      setModalError(res.error || 'Biometric enrollment failed.');
      return;
    }

    if (res.status) {
      setStatuses(prev => ({ ...prev, [targetRole]: res.status! }));
    } else {
      await refreshStatuses();
    }
    setScanStage('verified');
    setTimeout(() => {
      setOverlayMode(null);
      setPinInput('');
      setScanStage('idle');
    }, 550);
  };

  const runBiometricUnlock = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setModalError(null);

    if (targetStatus.requireTwoFactor && !pinInput.trim()) {
      setScanStage('error');
      setModalError(`Two-factor protection is active. Enter ${roleDisplayName} PIN before scanning.`);
      return;
    }

    setScanStage('scanning');
    setIsBusy(true);

    const res = await authenticateWithBiometric(
      targetRole,
      targetStatus.requireTwoFactor ? pinInput.trim() : undefined
    );

    setIsBusy(false);
    if (!res.success || !res.profile || !res.token) {
      setScanStage('error');
      setModalError(res.error || 'Biometric verification failed.');
      return;
    }

    if (res.status) {
      setStatuses(prev => ({ ...prev, [targetRole]: res.status! }));
    }
    setScanStage('verified');
    const authLabel = targetStatus.requireTwoFactor
      ? `${capabilities.biometricLabel} + PIN 2FA`
      : capabilities.biometricLabel;

    setTimeout(() => {
      setOverlayMode(null);
      setPinInput('');
      setScanStage('idle');
      onAuthenticated(res.profile!, res.token!, authLabel);
    }, 450);
  };

  const handleToggle2FA = async (nextVal: boolean) => {
    setModalError(null);
    setIsBusy(true);
    const res = await toggleBiometric2FA(targetRole, nextVal, {
      pin: pinInput.trim() || undefined,
      authToken: hasActiveSessionForTarget ? authToken : undefined
    });
    setIsBusy(false);
    if (!res.success) {
      setModalError(res.error || 'Could not update 2FA policy.');
      return;
    }
    if (res.status) {
      setStatuses(prev => ({ ...prev, [targetRole]: res.status! }));
    }
  };

  const handleRevoke = async () => {
    setModalError(null);
    setIsBusy(true);
    const res = await revokeBiometricForRole(targetRole, {
      pin: pinInput.trim() || undefined,
      authToken: hasActiveSessionForTarget ? authToken : undefined
    });
    setIsBusy(false);
    if (!res.success) {
      setModalError(res.error || 'Could not remove biometric lock.');
      return;
    }
    if (res.status) {
      setStatuses(prev => ({ ...prev, [targetRole]: res.status! }));
    }
    setOverlayMode(null);
    setPinInput('');
  };

  const BiometricGlyph =
    capabilities.platformKind === 'faceid' ? ScanFace : Fingerprint;

  return (
    <>
      {children({
        capabilities,
        statuses,
        isBusy,
        openEnrollForRole,
        openUnlockForRole,
        openManageForRole
      })}

      {/* Apple FaceID / TouchID Wrapper Overlay Sheet */}
      {overlayMode && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 pt-safe pb-safe"
          onClick={closeOverlay}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <BiometricGlyph className="w-5 h-5 text-amber-500 shrink-0" />
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {overlayMode === 'enroll'
                      ? `Enable ${capabilities.biometricLabel}`
                      : overlayMode === 'unlock'
                      ? `${capabilities.biometricLabel} Verification`
                      : `${roleDisplayName} Security Policy`}
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {roleDisplayName} Profile
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    {capabilities.platformAuthenticatorAvailable && !capabilities.inEmbeddedFrame
                      ? 'Hardware WebAuthn'
                      : 'ECDSA P-256 Passkey Vault'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeOverlay}
                disabled={isBusy}
                className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer shrink-0"
                aria-label="Close biometric verification"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 space-y-4">
              {/* Visual Biometric Verification Ring */}
              <div className="flex flex-col items-center text-center py-2">
                <div
                  className={`w-20 h-20 rounded-full border-2 flex items-center justify-center transition-all duration-200 ${
                    scanStage === 'verified'
                      ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 scale-105'
                      : scanStage === 'scanning'
                      ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 scale-105'
                      : scanStage === 'error'
                      ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {scanStage === 'verified' ? (
                    <CheckCircle2 className="w-9 h-9" />
                  ) : (
                    <BiometricGlyph className="w-9 h-9" />
                  )}
                </div>

                <div className="mt-3 text-sm font-bold text-slate-900 dark:text-white">
                  {scanStage === 'verified'
                    ? language === 'si'
                      ? 'සත්‍යාපනය සාර්ථකයි!'
                      : language === 'ta'
                      ? 'சரிபார்ப்பு வெற்றி!'
                      : 'Biometric Identity Confirmed'
                    : scanStage === 'scanning'
                    ? language === 'si'
                      ? 'ජෛවමිතික අත්සන පරීක්ෂා කරමින්...'
                      : language === 'ta'
                      ? 'உயிரியல் அடையாளம் சரிபார்க்கப்படுகிறது...'
                      : `Authenticating ${roleDisplayName}...`
                    : overlayMode === 'enroll'
                    ? `Bind ${capabilities.biometricLabel} to ${roleDisplayName}`
                    : overlayMode === 'unlock'
                    ? `Unlock ${roleDisplayName} Profile`
                    : `Manage ${roleDisplayName} Biometric Lock`}
                </div>

                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs">
                  {overlayMode === 'enroll'
                    ? 'Generates a hardware-backed or browser-isolated ECDSA keypair verified by the server.'
                    : overlayMode === 'unlock'
                    ? targetStatus.requireTwoFactor
                      ? 'Two-factor mode is active: verify both your profile PIN and biometric passkey.'
                      : 'Single-use cryptographic challenge verified against the server public key.'
                    : `Enrolled on ${targetStatus.deviceLabel || 'this device'}.`}
                </p>
              </div>

              {/* Form / Actions */}
              {overlayMode === 'enroll' && (
                <form onSubmit={handleEnrollSubmit} className="space-y-3">
                  {!hasActiveSessionForTarget && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Verify {roleDisplayName} PIN to authorize setup (Hint: {targetRole === 'accountant' ? '1234' : '8888'})
                      </label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={8}
                          value={pinInput}
                          onChange={e => setPinInput(e.target.value)}
                          placeholder="Enter PIN"
                          className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                          required
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isBusy || (!hasActiveSessionForTarget && !pinInput.trim())}
                    className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-bold flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-45 transition-opacity cursor-pointer"
                  >
                    <BiometricGlyph className="w-4 h-4 shrink-0" />
                    <span>{isBusy ? 'Enrolling Passkey…' : `Activate ${capabilities.biometricLabel}`}</span>
                  </button>
                </form>
              )}

              {overlayMode === 'unlock' && (
                <form onSubmit={runBiometricUnlock} className="space-y-3">
                  {targetStatus.requireTwoFactor && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Step 1 · Enter {roleDisplayName} PIN (2FA Required)
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={8}
                          value={pinInput}
                          onChange={e => setPinInput(e.target.value)}
                          placeholder={`PIN (${targetRole === 'accountant' ? '1234' : '8888'})`}
                          className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                          required
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isBusy || (targetStatus.requireTwoFactor && !pinInput.trim())}
                    className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-bold flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-45 transition-opacity cursor-pointer"
                  >
                    <BiometricGlyph className="w-4 h-4 shrink-0" />
                    <span>
                      {isBusy
                        ? 'Verifying Signature…'
                        : targetStatus.requireTwoFactor
                        ? `Verify ${capabilities.biometricLabel} + Unlock`
                        : `Scan ${capabilities.biometricLabel}`}
                    </span>
                  </button>
                </form>
              )}

              {overlayMode === 'manage' && (
                <div className="space-y-3">
                  {!hasActiveSessionForTarget && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Enter {roleDisplayName} PIN to modify security policy
                      </label>
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={8}
                        value={pinInput}
                        onChange={e => setPinInput(e.target.value)}
                        placeholder={`PIN (${targetRole === 'accountant' ? '1234' : '8888'})`}
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                    </div>
                  )}

                  <div className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        Require Biometric + PIN (2FA)
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Enforces both passcode & biometric scan at unlock
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy || (!hasActiveSessionForTarget && !pinInput.trim())}
                      onClick={() => handleToggle2FA(!targetStatus.requireTwoFactor)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer shrink-0 disabled:opacity-40 ${
                        targetStatus.requireTwoFactor
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {targetStatus.requireTwoFactor ? '2FA On' : 'Fast Unlock'}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy || (!hasActiveSessionForTarget && !pinInput.trim())}
                    onClick={handleRevoke}
                    className="w-full min-h-[40px] py-2 px-4 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Disable Biometric Lock for {roleDisplayName}</span>
                  </button>
                </div>
              )}

              {modalError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{modalError}</span>
                </div>
              )}

              <div className="pt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                  Challenge-response ECDSA P-256
                </span>
                {overlayMode !== 'enroll' && (
                  <button
                    type="button"
                    onClick={closeOverlay}
                    className="font-semibold text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                  >
                    Use PIN instead
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
