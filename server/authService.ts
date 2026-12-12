import crypto from 'crypto';
import type {
  BiometricAuthenticatorMode,
  BiometricProfileStatus,
  UserProfile,
  UserRole
} from '../src/types/index.js';

interface InternalProfileRecord extends UserProfile {
  pinHash: string;
  demoPin: string;
}

interface BiometricCredentialRecord {
  credentialId: string;
  role: UserRole;
  mode: BiometricAuthenticatorMode;
  publicKeySpkiBase64: string;
  alg: number; // -7 = ES256 (P-256), -257 = RS256
  signCount: number;
  deviceLabel: string;
  enrolledAt: string;
  lastUsedAt: string | null;
}

interface BiometricChallengeRecord {
  challengeId: string;
  challengeBase64Url: string;
  role: UserRole;
  purpose: 'register' | 'login';
  rpId: string;
  expiresAt: number;
}

const TOKEN_SECRET = process.env.AUTH_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function hashPin(pin: string): string {
  return crypto.createHash('sha256').update(`mudalali_salt_${pin}`).digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// Profiles ordered strictly as: 1. Accountant, 2. Mudalali
const PROFILE_RECORDS: InternalProfileRecord[] = [
  {
    id: 'profile-accountant',
    role: 'accountant',
    displayName: 'Accountant',
    sinhalaTitle: 'ගණකාධිකාරී',
    tamilTitle: 'கணக்காளர்',
    subtitle: 'Ledger Audit, Tax / VAT, PDC Reconciliation & Payables',
    sinhalaSubtitle: 'ගිණුම් පරීක්ෂාව, බදු, චෙක්පත් සහ සැපයුම්කරු ගෙවීම්',
    tamilSubtitle: 'கணக்கு தணிக்கை, வரி, காசோலை & சப்ளையர் கொடுப்பனவு',
    accessScope: [
      'Trial Balance & Working Capital Audit',
      'Cheque / PDC Clearing & Dishonor Tracking',
      'Supplier Invoices, Deadlines & Settlements',
      'Podi Potha Drawer Discrepancy Reconciliation',
      'Naya & Wara Ledger Compliance'
    ],
    permissions: {
      canViewExecutiveAnalytics: true,
      canApproveCreditOverrides: false,
      canEditAccountingAudits: true,
      canCloseDrawer: true,
      canResetSystemData: false,
      canManageSuppliers: true
    },
    demoPin: '1234',
    pinHash: hashPin('1234')
  },
  {
    id: 'profile-mudalali',
    role: 'mudalali',
    displayName: 'Mudalali',
    sinhalaTitle: 'මුදලාලි (හිමිකරු)',
    tamilTitle: 'முதலாளி (உரிமையாளர்)',
    subtitle: 'Executive Proprietor, Multi-Branch Command & Strategic AI',
    sinhalaSubtitle: 'ව්‍යාපාර හිමිකරු, ශාඛා පාලනය සහ විධායක තීරණ',
    tamilSubtitle: 'வணிக உரிமையாளர், கிளை நிர்வாகம் & மூலோபாய ஆலோசனை',
    accessScope: [
      'Full Multi-Branch Command Center',
      'Purchase Affordability & Cash Stress Testing',
      'Executive AI Advisor & Margin Strategy',
      'Credit Limit Overrides & POS Billing',
      'Inter-Branch Transfers & System Controls'
    ],
    permissions: {
      canViewExecutiveAnalytics: true,
      canApproveCreditOverrides: true,
      canEditAccountingAudits: true,
      canCloseDrawer: true,
      canResetSystemData: true,
      canManageSuppliers: true
    },
    demoPin: '8888',
    pinHash: hashPin('8888')
  }
];

const biometricCredentials = new Map<string, BiometricCredentialRecord>();
const biometricChallenges = new Map<string, BiometricChallengeRecord>();
const biometricTwoFactorByRole = new Map<UserRole, boolean>([
  ['accountant', false],
  ['mudalali', true] // Executive Mudalali defaults to 2FA enforcement once biometric is enrolled
]);

function pruneExpiredChallenges(): void {
  const now = Date.now();
  for (const [id, rec] of biometricChallenges.entries()) {
    if (now > rec.expiresAt) {
      biometricChallenges.delete(id);
    }
  }
}

function toPublicProfile(record: InternalProfileRecord): UserProfile {
  const { pinHash: _pinHash, demoPin: _demoPin, ...publicProfile } = record;
  return publicProfile;
}

export function getPublicProfiles(): { profile: UserProfile; defaultPinHint: string }[] {
  return PROFILE_RECORDS.map(record => ({
    profile: toPublicProfile(record),
    defaultPinHint: record.demoPin
  }));
}

export function signSessionToken(profile: UserProfile): string {
  const payload = {
    sub: profile.id,
    role: profile.role,
    displayName: profile.displayName,
    iat: Date.now(),
    exp: Date.now() + 24 * 60 * 60 * 1000 // 24 hours
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token: string): UserProfile | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encodedPayload, signature] = parts;
    const expectedSig = crypto
      .createHmac('sha256', TOKEN_SECRET)
      .update(encodedPayload)
      .digest('base64url');

    const sigBuf = Buffer.from(signature);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    if (!payload.exp || Date.now() > payload.exp) return null;

    const match = PROFILE_RECORDS.find(r => r.role === payload.role);
    return match ? toPublicProfile(match) : null;
  } catch {
    return null;
  }
}

export function authenticateProfile(
  role: UserRole,
  pin?: string,
  quickDemoLogin?: boolean
): { success: boolean; profile?: UserProfile; token?: string; error?: string } {
  const record = PROFILE_RECORDS.find(p => p.role === role);
  if (!record) {
    return { success: false, error: 'Selected login profile does not exist.' };
  }

  if (quickDemoLogin) {
    const profile = toPublicProfile(record);
    return {
      success: true,
      profile,
      token: signSessionToken(profile)
    };
  }

  if (!pin || typeof pin !== 'string') {
    return { success: false, error: 'Please enter the profile PIN code.' };
  }

  const incomingHash = hashPin(pin.trim());
  if (!timingSafeHexEqual(incomingHash, record.pinHash)) {
    return {
      success: false,
      error: `Invalid PIN for ${record.displayName}. Please check your passcode.`
    };
  }

  const profile = toPublicProfile(record);
  return {
    success: true,
    profile,
    token: signSessionToken(profile)
  };
}

// -----------------------------------------------------------------------------
// Biometric Authentication Layer (FaceID / TouchID WebAuthn + ECDSA Passkey)
// -----------------------------------------------------------------------------
function verifyCallerIdentity(
  role: UserRole,
  auth: { pin?: string; bearerToken?: string }
): { ok: boolean; error?: string } {
  const record = PROFILE_RECORDS.find(p => p.role === role);
  if (!record) {
    return { ok: false, error: 'Invalid profile role.' };
  }

  if (auth.bearerToken) {
    const verified = verifySessionToken(auth.bearerToken);
    if (verified && verified.role === role) {
      return { ok: true };
    }
  }

  if (typeof auth.pin === 'string' && auth.pin.trim().length > 0) {
    const incomingHash = hashPin(auth.pin.trim());
    if (timingSafeHexEqual(incomingHash, record.pinHash)) {
      return { ok: true };
    }
    return { ok: false, error: `Invalid PIN for ${record.displayName}.` };
  }

  return {
    ok: false,
    error: `Verify ${record.displayName} PIN first to modify biometric security.`
  };
}

function getRoleCredentials(role: UserRole): BiometricCredentialRecord[] {
  const out: BiometricCredentialRecord[] = [];
  for (const cred of biometricCredentials.values()) {
    if (cred.role === role) out.push(cred);
  }
  return out;
}

export function getBiometricStatus(role: UserRole): BiometricProfileStatus {
  const creds = getRoleCredentials(role).sort(
    (a, b) => Date.parse(b.enrolledAt) - Date.parse(a.enrolledAt)
  );
  const latest = creds[0] || null;
  return {
    role,
    enrolled: creds.length > 0,
    credentialCount: creds.length,
    deviceLabel: latest?.deviceLabel || null,
    mode: latest?.mode || null,
    enrolledAt: latest?.enrolledAt || null,
    lastUsedAt: latest?.lastUsedAt || null,
    requireTwoFactor: Boolean(biometricTwoFactorByRole.get(role))
  };
}

export function getAllBiometricStatuses(): Record<UserRole, BiometricProfileStatus> {
  return {
    accountant: getBiometricStatus('accountant'),
    mudalali: getBiometricStatus('mudalali')
  };
}

export function createBiometricRegisterOptions(
  role: UserRole,
  auth: { pin?: string; bearerToken?: string },
  rpId: string
): {
  success: boolean;
  challengeId?: string;
  challenge?: string;
  userId?: string;
  userName?: string;
  userDisplayName?: string;
  excludeCredentialIds?: string[];
  error?: string;
} {
  const identity = verifyCallerIdentity(role, auth);
  if (!identity.ok) {
    return { success: false, error: identity.error };
  }
  const record = PROFILE_RECORDS.find(p => p.role === role)!;
  pruneExpiredChallenges();

  const challengeId = crypto.randomUUID();
  const challengeBase64Url = crypto.randomBytes(32).toString('base64url');
  biometricChallenges.set(challengeId, {
    challengeId,
    challengeBase64Url,
    role,
    purpose: 'register',
    rpId: rpId || 'localhost',
    expiresAt: Date.now() + CHALLENGE_TTL_MS
  });

  return {
    success: true,
    challengeId,
    challenge: challengeBase64Url,
    userId: Buffer.from(record.id, 'utf8').toString('base64url'),
    userName: `${record.role}@mudalali.lk`,
    userDisplayName: `${record.displayName} — Mudalali SME OS`,
    excludeCredentialIds: getRoleCredentials(role).map(c => c.credentialId)
  };
}

function validateSpkiPublicKey(spkiBase64: string, alg: number): crypto.KeyObject {
  const derBuf = Buffer.from(spkiBase64, 'base64');
  if (derBuf.length < 32 || derBuf.length > 1024) {
    throw new Error('Malformed biometric public key length.');
  }
  const keyObj = crypto.createPublicKey({
    key: derBuf,
    format: 'der',
    type: 'spki'
  });
  if (alg === -7 && keyObj.asymmetricKeyType !== 'ec') {
    throw new Error('Expected ECDSA P-256 public key for ES256 credential.');
  }
  if (alg === -257 && keyObj.asymmetricKeyType !== 'rsa') {
    throw new Error('Expected RSA public key for RS256 credential.');
  }
  if (keyObj.asymmetricKeyType !== 'ec' && keyObj.asymmetricKeyType !== 'rsa') {
    throw new Error('Unsupported biometric key algorithm.');
  }
  return keyObj;
}

export function verifyBiometricRegistration(params: {
  role: UserRole;
  challengeId: string;
  credentialId: string;
  mode: BiometricAuthenticatorMode;
  publicKeySpkiBase64: string;
  alg?: number;
  clientDataJSONBase64?: string;
  deviceLabel?: string;
}): {
  success: boolean;
  status?: BiometricProfileStatus;
  error?: string;
} {
  pruneExpiredChallenges();
  const challengeRec = biometricChallenges.get(params.challengeId);
  if (!challengeRec || challengeRec.purpose !== 'register' || challengeRec.role !== params.role) {
    return { success: false, error: 'Registration challenge expired or invalid.' };
  }
  // Consume challenge atomically
  biometricChallenges.delete(params.challengeId);

  if (!params.credentialId || typeof params.credentialId !== 'string' || params.credentialId.length < 8) {
    return { success: false, error: 'Invalid credential identifier.' };
  }

  if (params.mode === 'webauthn') {
    if (!params.clientDataJSONBase64) {
      return { success: false, error: 'Missing WebAuthn clientDataJSON.' };
    }
    try {
      const clientData = JSON.parse(
        Buffer.from(params.clientDataJSONBase64, 'base64url').toString('utf8')
      );
      if (clientData.type !== 'webauthn.create') {
        return { success: false, error: 'Unexpected WebAuthn ceremony type.' };
      }
      if (clientData.challenge !== challengeRec.challengeBase64Url) {
        return { success: false, error: 'WebAuthn registration challenge mismatch.' };
      }
    } catch {
      return { success: false, error: 'Malformed WebAuthn clientDataJSON.' };
    }
  }

  const alg = Number(params.alg) === -257 ? -257 : -7;
  try {
    validateSpkiPublicKey(params.publicKeySpkiBase64, alg);
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Invalid biometric public key.'
    };
  }

  const enrolledAt = new Date().toISOString();
  biometricCredentials.set(params.credentialId, {
    credentialId: params.credentialId,
    role: params.role,
    mode: params.mode,
    publicKeySpkiBase64: params.publicKeySpkiBase64,
    alg,
    signCount: 0,
    deviceLabel: (params.deviceLabel || 'Biometric Authenticator').slice(0, 64),
    enrolledAt,
    lastUsedAt: null
  });

  return {
    success: true,
    status: getBiometricStatus(params.role)
  };
}

export function createBiometricLoginOptions(
  role: UserRole,
  rpId?: string
): {
  success: boolean;
  challengeId?: string;
  challenge?: string;
  allowCredentials?: { id: string; mode: BiometricAuthenticatorMode }[];
  requireTwoFactor?: boolean;
  error?: string;
} {
  const creds = getRoleCredentials(role);
  if (creds.length === 0) {
    return {
      success: false,
      error: 'No biometric passkey enrolled yet for this profile. Unlock with PIN to enable FaceID/TouchID.'
    };
  }

  pruneExpiredChallenges();
  const challengeId = crypto.randomUUID();
  const challengeBase64Url = crypto.randomBytes(32).toString('base64url');
  biometricChallenges.set(challengeId, {
    challengeId,
    challengeBase64Url,
    role,
    purpose: 'login',
    rpId: rpId || '',
    expiresAt: Date.now() + CHALLENGE_TTL_MS
  });

  return {
    success: true,
    challengeId,
    challenge: challengeBase64Url,
    allowCredentials: creds.map(c => ({ id: c.credentialId, mode: c.mode })),
    requireTwoFactor: Boolean(biometricTwoFactorByRole.get(role))
  };
}

export function verifyBiometricLogin(params: {
  role: UserRole;
  challengeId: string;
  credentialId: string;
  mode: BiometricAuthenticatorMode;
  clientDataJSONBase64?: string;
  authenticatorDataBase64?: string;
  signatureBase64: string;
  secondFactorPin?: string;
}): {
  success: boolean;
  profile?: UserProfile;
  token?: string;
  status?: BiometricProfileStatus;
  requiresSecondFactorPin?: boolean;
  error?: string;
} {
  pruneExpiredChallenges();
  const challengeRec = biometricChallenges.get(params.challengeId);
  if (!challengeRec || challengeRec.purpose !== 'login' || challengeRec.role !== params.role) {
    return { success: false, error: 'Biometric login challenge expired or invalid.' };
  }
  // Consume challenge atomically on verification attempt (prevents replay)
  biometricChallenges.delete(params.challengeId);

  const cred = biometricCredentials.get(params.credentialId);
  if (!cred || cred.role !== params.role) {
    return { success: false, error: 'Biometric credential not recognized for this profile.' };
  }

  const profileRecord = PROFILE_RECORDS.find(r => r.role === params.role);
  if (!profileRecord) {
    return { success: false, error: 'Profile record missing.' };
  }

  // Enforce optional 2FA (Biometric + Profile PIN) when enabled
  const requireTwoFactor = Boolean(biometricTwoFactorByRole.get(params.role));
  if (requireTwoFactor) {
    if (!params.secondFactorPin || !params.secondFactorPin.trim()) {
      return {
        success: false,
        requiresSecondFactorPin: true,
        error: `Two-factor protection is active. Enter ${profileRecord.displayName} PIN along with biometrics.`
      };
    }
    const pinHash = hashPin(params.secondFactorPin.trim());
    if (!timingSafeHexEqual(pinHash, profileRecord.pinHash)) {
      return {
        success: false,
        requiresSecondFactorPin: true,
        error: `Biometric verified, but second-factor PIN for ${profileRecord.displayName} was incorrect.`
      };
    }
  }

  let publicKeyObj: crypto.KeyObject;
  try {
    publicKeyObj = validateSpkiPublicKey(cred.publicKeySpkiBase64, cred.alg);
  } catch {
    return { success: false, error: 'Stored credential key is invalid.' };
  }

  if (params.mode === 'webauthn') {
    if (!params.clientDataJSONBase64 || !params.authenticatorDataBase64 || !params.signatureBase64) {
      return { success: false, error: 'Incomplete WebAuthn assertion payload.' };
    }
    try {
      const clientDataBytes = Buffer.from(params.clientDataJSONBase64, 'base64url');
      const clientData = JSON.parse(clientDataBytes.toString('utf8'));
      if (clientData.type !== 'webauthn.get') {
        return { success: false, error: 'Invalid WebAuthn assertion type.' };
      }
      if (clientData.challenge !== challengeRec.challengeBase64Url) {
        return { success: false, error: 'WebAuthn challenge mismatch.' };
      }
      if (challengeRec.rpId && typeof clientData.origin === 'string') {
        try {
          const parsedOrigin = new URL(clientData.origin);
          if (parsedOrigin.hostname !== challengeRec.rpId) {
            return { success: false, error: 'WebAuthn origin does not match Relying Party.' };
          }
        } catch {
          return { success: false, error: 'Invalid WebAuthn clientData origin.' };
        }
      }

      const authDataBytes = Buffer.from(params.authenticatorDataBase64, 'base64url');
      if (authDataBytes.length < 37) {
        return { success: false, error: 'Malformed authenticatorData.' };
      }

      if (challengeRec.rpId) {
        const expectedRpIdHash = crypto.createHash('sha256').update(challengeRec.rpId).digest();
        const receivedRpIdHash = authDataBytes.subarray(0, 32);
        if (!crypto.timingSafeEqual(expectedRpIdHash, receivedRpIdHash)) {
          return { success: false, error: 'WebAuthn RP ID hash mismatch.' };
        }
      }

      // Check User Present (bit 0 = 0x01) and User Verified (bit 2 = 0x04) flags
      const flags = authDataBytes[32];
      const userPresent = (flags & 0x01) !== 0;
      const userVerified = (flags & 0x04) !== 0;
      if (!userPresent || !userVerified) {
        return { success: false, error: 'Biometric user verification flag was not asserted by device.' };
      }

      // Anti-clone counter check when authenticator increments signCount
      const nextCount = authDataBytes.readUInt32BE(33);
      if (cred.signCount > 0 && nextCount > 0 && nextCount <= cred.signCount) {
        return { success: false, error: 'Authenticator signature counter anomaly detected.' };
      }

      const clientDataHash = crypto.createHash('sha256').update(clientDataBytes).digest();
      const signedPayload = Buffer.concat([authDataBytes, clientDataHash]);
      const sigBytes = Buffer.from(params.signatureBase64, 'base64url');

      const verified = crypto.verify('sha256', signedPayload, publicKeyObj, sigBytes);
      if (!verified) {
        return { success: false, error: 'Cryptographic biometric signature verification failed.' };
      }

      if (nextCount > cred.signCount) {
        cred.signCount = nextCount;
      }
    } catch {
      return { success: false, error: 'Unable to validate WebAuthn signature.' };
    }
  } else {
    // Device Passkey Vault (WebCrypto non-extractable ECDSA P-256 signature verification)
    if (!params.signatureBase64) {
      return { success: false, error: 'Missing passkey vault signature.' };
    }
    try {
      const challengePayload = Buffer.from(
        `mudalali-passkey-v1:${params.role}:${challengeRec.challengeBase64Url}`,
        'utf8'
      );
      const sigBytes = Buffer.from(params.signatureBase64, 'base64url');
      const verified = crypto.verify(
        'sha256',
        challengePayload,
        { key: publicKeyObj, dsaEncoding: 'ieee-p1363' },
        sigBytes
      );
      if (!verified) {
        return { success: false, error: 'Passkey vault cryptographic signature failed.' };
      }
    } catch {
      return { success: false, error: 'Passkey vault signature verification error.' };
    }
  }

  cred.lastUsedAt = new Date().toISOString();
  const profile = toPublicProfile(profileRecord);
  return {
    success: true,
    profile,
    token: signSessionToken(profile),
    status: getBiometricStatus(params.role)
  };
}

export function setBiometricTwoFactor(
  role: UserRole,
  requireTwoFactor: boolean,
  auth: { pin?: string; bearerToken?: string }
): { success: boolean; status?: BiometricProfileStatus; error?: string } {
  const identity = verifyCallerIdentity(role, auth);
  if (!identity.ok) {
    return { success: false, error: identity.error };
  }
  biometricTwoFactorByRole.set(role, Boolean(requireTwoFactor));
  return {
    success: true,
    status: getBiometricStatus(role)
  };
}

export function revokeBiometricCredentials(
  role: UserRole,
  auth: { pin?: string; bearerToken?: string }
): { success: boolean; status?: BiometricProfileStatus; error?: string } {
  const identity = verifyCallerIdentity(role, auth);
  if (!identity.ok) {
    return { success: false, error: identity.error };
  }
  for (const [id, cred] of biometricCredentials.entries()) {
    if (cred.role === role) {
      biometricCredentials.delete(id);
    }
  }
  return {
    success: true,
    status: getBiometricStatus(role)
  };
}
