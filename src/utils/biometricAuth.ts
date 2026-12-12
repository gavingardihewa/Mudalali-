import {
  BiometricAuthenticatorMode,
  BiometricCapabilityInfo,
  BiometricProfileStatus,
  UserProfile,
  UserRole
} from '../types';

const PASSKEY_DB_NAME = 'mudalali_biometric_vault_db';
const PASSKEY_STORE = 'passkeys';
const PASSKEY_DB_VERSION = 1;

function bufferToBase64Url(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function bufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64UrlToUint8Array(base64Url: string): Uint8Array {
  const padded = base64Url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((base64Url.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

// -----------------------------------------------------------------------------
// IndexedDB Non-Extractable ECDSA P-256 Passkey Store (Fallback / Virtual Key)
// -----------------------------------------------------------------------------
function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB is unavailable.'));
      return;
    }
    const req = window.indexedDB.open(PASSKEY_DB_NAME, PASSKEY_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PASSKEY_STORE)) {
        db.createObjectStore(PASSKEY_STORE, { keyPath: 'credentialId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open biometric vault database.'));
  });
}

async function storeVaultKey(record: {
  credentialId: string;
  role: UserRole;
  privateKey: CryptoKey;
  createdAt: string;
}): Promise<void> {
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PASSKEY_STORE, 'readwrite');
    tx.objectStore(PASSKEY_STORE).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to store biometric vault key.'));
    };
  });
}

async function loadVaultKey(credentialId: string): Promise<{ credentialId: string; role: UserRole; privateKey: CryptoKey } | null> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PASSKEY_STORE, 'readonly');
    const req = tx.objectStore(PASSKEY_STORE).get(credentialId);
    req.onsuccess = () => {
      db.close();
      resolve(req.result || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('Failed to read biometric vault key.'));
    };
  });
}

// -----------------------------------------------------------------------------
// Hardware / Platform Biometric Detection (Apple FaceID/TouchID & Android)
// -----------------------------------------------------------------------------
export function detectDeviceBiometricLabel(): {
  label: string;
  kind: BiometricCapabilityInfo['platformKind'];
  deviceLabel: string;
} {
  if (typeof navigator === 'undefined') {
    return { label: 'Biometric Passkey', kind: 'biometric', deviceLabel: 'Browser Passkey' };
  }
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isMac = /Macintosh|Mac OS X/i.test(ua) && !isIOS;
  const isAndroid = /Android/i.test(ua);

  if (isIOS) {
    return { label: 'Face ID / Touch ID', kind: 'faceid', deviceLabel: 'Apple Face ID / Touch ID' };
  }
  if (isMac) {
    return { label: 'Touch ID / Passkey', kind: 'touchid', deviceLabel: 'macOS Touch ID' };
  }
  if (isAndroid) {
    return { label: 'Fingerprint / Face Unlock', kind: 'biometric', deviceLabel: 'Android Biometrics' };
  }
  return { label: 'Biometric / Windows Hello', kind: 'biometric', deviceLabel: 'Device Biometric Passkey' };
}

export async function detectBiometricCapabilities(): Promise<BiometricCapabilityInfo> {
  const { label, kind } = detectDeviceBiometricLabel();
  const inEmbeddedFrame = (() => {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const webAuthnSupported =
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.credentials?.create);

  let platformAuthenticatorAvailable = false;
  if (webAuthnSupported && typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
    try {
      platformAuthenticatorAvailable = await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch {
      platformAuthenticatorAvailable = false;
    }
  }

  return {
    webAuthnSupported,
    platformAuthenticatorAvailable,
    inEmbeddedFrame,
    biometricLabel: label,
    platformKind: platformAuthenticatorAvailable ? kind : 'passkey'
  };
}

// -----------------------------------------------------------------------------
// API Helpers
// -----------------------------------------------------------------------------
export async function fetchBiometricStatuses(): Promise<Record<UserRole, BiometricProfileStatus> | null> {
  try {
    const res = await fetch('/api/auth/biometric/status');
    if (!res.ok) return null;
    const data = await res.json();
    return data.statuses || null;
  } catch {
    return null;
  }
}

export async function enrollBiometricForProfile(
  role: UserRole,
  options: { pin?: string; authToken?: string | null }
): Promise<{
  success: boolean;
  status?: BiometricProfileStatus;
  modeUsed?: BiometricAuthenticatorMode;
  error?: string;
}> {
  const { deviceLabel } = detectDeviceBiometricLabel();
  const rpId = typeof window !== 'undefined' ? window.location.hostname : 'localhost';

  const optRes = await fetch('/api/auth/biometric/register/options', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(options.authToken ? { Authorization: `Bearer ${options.authToken}` } : {})
    },
    body: JSON.stringify({ role, pin: options.pin, rpId })
  });
  const optData = await optRes.json();
  if (!optRes.ok || !optData.success) {
    return { success: false, error: optData.error || 'Unable to authorize biometric enrollment.' };
  }

  const capabilities = await detectBiometricCapabilities();
  let modeUsed: BiometricAuthenticatorMode = 'passkey-vault';
  let credentialId = '';
  let publicKeySpkiBase64 = '';
  let alg = -7;
  let clientDataJSONBase64: string | undefined;

  // Attempt native WebAuthn Platform Authenticator (FaceID / TouchID) when available
  if (capabilities.webAuthnSupported && capabilities.platformAuthenticatorAvailable && !capabilities.inEmbeddedFrame) {
    try {
      const excludeCredentials: PublicKeyCredentialDescriptor[] = Array.isArray(optData.excludeCredentialIds)
        ? optData.excludeCredentialIds.map((id: string) => ({
            id: toArrayBuffer(base64UrlToUint8Array(id)),
            type: 'public-key',
            transports: ['internal']
          }))
        : [];

      const created = (await navigator.credentials.create({
        publicKey: {
          challenge: toArrayBuffer(base64UrlToUint8Array(optData.challenge)),
          rp: { name: 'Mudalali SME OS', id: rpId },
          user: {
            id: toArrayBuffer(base64UrlToUint8Array(optData.userId)),
            name: optData.userName,
            displayName: optData.userDisplayName
          },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 }
          ],
          excludeCredentials,
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'preferred'
          },
          timeout: 60000,
          attestation: 'none'
        }
      })) as PublicKeyCredential | null;

      if (created && created.response) {
        const attestation = created.response as AuthenticatorAttestationResponse;
        const spki = typeof attestation.getPublicKey === 'function' ? attestation.getPublicKey() : null;
        if (spki) {
          credentialId = created.id || bufferToBase64Url(created.rawId);
          publicKeySpkiBase64 = bufferToBase64(spki);
          alg = typeof attestation.getPublicKeyAlgorithm === 'function' ? attestation.getPublicKeyAlgorithm() : -7;
          clientDataJSONBase64 = bufferToBase64Url(attestation.clientDataJSON);
          modeUsed = 'webauthn';
        }
      }
    } catch (err) {
      // If user explicitly cancelled hardware prompt, abort cleanly rather than silently falling back
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { success: false, error: 'Biometric prompt was cancelled.' };
      }
      // Fall through to Device Passkey Vault when embedded iframe / WebAuthn platform fails
    }
  }

  // Cryptographic Device Passkey Vault (ECDSA P-256 non-extractable key inside IndexedDB)
  if (!credentialId || !publicKeySpkiBase64) {
    if (!globalThis.crypto?.subtle) {
      return { success: false, error: 'Browser WebCrypto security module is unavailable.' };
    }
    const keyPair = await globalThis.crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false, // Non-extractable private key
      ['sign', 'verify']
    );
    const spkiBuffer = await globalThis.crypto.subtle.exportKey('spki', keyPair.publicKey);
    const randomBytes = globalThis.crypto.getRandomValues(new Uint8Array(24));
    credentialId = `vlt_${role}_${bufferToBase64Url(randomBytes)}`;
    publicKeySpkiBase64 = bufferToBase64(spkiBuffer);
    alg = -7;
    modeUsed = 'passkey-vault';

    await storeVaultKey({
      credentialId,
      role,
      privateKey: keyPair.privateKey,
      createdAt: new Date().toISOString()
    });
  }

  const verifyRes = await fetch('/api/auth/biometric/register/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      role,
      challengeId: optData.challengeId,
      credentialId,
      mode: modeUsed,
      publicKeySpkiBase64,
      alg,
      clientDataJSONBase64,
      deviceLabel: modeUsed === 'webauthn' ? deviceLabel : `${deviceLabel} (Vault Key)`
    })
  });
  const verifyData = await verifyRes.json();
  if (!verifyRes.ok || !verifyData.success) {
    return { success: false, error: verifyData.error || 'Biometric registration verification failed.' };
  }

  return {
    success: true,
    status: verifyData.status,
    modeUsed
  };
}

export async function authenticateWithBiometric(
  role: UserRole,
  secondFactorPin?: string
): Promise<{
  success: boolean;
  profile?: UserProfile;
  token?: string;
  status?: BiometricProfileStatus;
  requiresSecondFactorPin?: boolean;
  error?: string;
}> {
  const rpId = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
  const optRes = await fetch('/api/auth/biometric/login/options', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, rpId })
  });
  const optData = await optRes.json();
  if (!optRes.ok || !optData.success) {
    return { success: false, error: optData.error || 'Biometric login challenge failed.' };
  }

  const allowList: { id: string; mode: BiometricAuthenticatorMode }[] = Array.isArray(optData.allowCredentials)
    ? optData.allowCredentials
    : [];

  const webauthnCreds = allowList.filter(c => c.mode === 'webauthn');
  const vaultCreds = allowList.filter(c => c.mode === 'passkey-vault');

  let selectedMode: BiometricAuthenticatorMode = 'passkey-vault';
  let credentialId = '';
  let clientDataJSONBase64: string | undefined;
  let authenticatorDataBase64: string | undefined;
  let signatureBase64 = '';

  const capabilities = await detectBiometricCapabilities();

  if (webauthnCreds.length > 0 && capabilities.webAuthnSupported) {
    try {
      const rpId = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
      const assertion = (await navigator.credentials.get({
        publicKey: {
          challenge: toArrayBuffer(base64UrlToUint8Array(optData.challenge)),
          rpId,
          allowCredentials: webauthnCreds.map(c => ({
            id: toArrayBuffer(base64UrlToUint8Array(c.id)),
            type: 'public-key',
            transports: ['internal']
          })),
          userVerification: 'required',
          timeout: 60000
        }
      })) as PublicKeyCredential | null;

      if (assertion && assertion.response) {
        const resp = assertion.response as AuthenticatorAssertionResponse;
        selectedMode = 'webauthn';
        credentialId = assertion.id || bufferToBase64Url(assertion.rawId);
        clientDataJSONBase64 = bufferToBase64Url(resp.clientDataJSON);
        authenticatorDataBase64 = bufferToBase64Url(resp.authenticatorData);
        signatureBase64 = bufferToBase64Url(resp.signature);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError' && vaultCreds.length === 0) {
        return { success: false, error: 'Face ID / Touch ID verification was cancelled or not permitted.' };
      }
    }
  }

  if (!signatureBase64 && vaultCreds.length > 0) {
    const targetCred = vaultCreds[0];
    const keyRecord = await loadVaultKey(targetCred.id);
    if (!keyRecord?.privateKey) {
      return {
        success: false,
        error: 'Device passkey key is missing on this browser. Please re-enable biometrics using your PIN.'
      };
    }
    const payload = new TextEncoder().encode(`mudalali-passkey-v1:${role}:${optData.challenge}`);
    const sigBuffer = await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      keyRecord.privateKey,
      toArrayBuffer(payload)
    );
    selectedMode = 'passkey-vault';
    credentialId = targetCred.id;
    signatureBase64 = bufferToBase64Url(sigBuffer);
  }

  if (!signatureBase64 || !credentialId) {
    return {
      success: false,
      error: 'Unable to obtain biometric assertion on this device. Please sign in with your PIN.'
    };
  }

  const verifyRes = await fetch('/api/auth/biometric/login/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      role,
      challengeId: optData.challengeId,
      credentialId,
      mode: selectedMode,
      clientDataJSONBase64,
      authenticatorDataBase64,
      signatureBase64,
      secondFactorPin
    })
  });
  const verifyData = await verifyRes.json();
  if (!verifyRes.ok || !verifyData.success) {
    return {
      success: false,
      requiresSecondFactorPin: Boolean(verifyData.requiresSecondFactorPin),
      error: verifyData.error || 'Biometric authentication rejected.'
    };
  }

  return {
    success: true,
    profile: verifyData.profile,
    token: verifyData.token,
    status: verifyData.status
  };
}

export async function toggleBiometric2FA(
  role: UserRole,
  requireTwoFactor: boolean,
  auth: { pin?: string; authToken?: string | null }
): Promise<{ success: boolean; status?: BiometricProfileStatus; error?: string }> {
  const res = await fetch('/api/auth/biometric/toggle-2fa', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(auth.authToken ? { Authorization: `Bearer ${auth.authToken}` } : {})
    },
    body: JSON.stringify({ role, requireTwoFactor, pin: auth.pin })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    return { success: false, error: data.error || 'Unable to update 2FA policy.' };
  }
  return { success: true, status: data.status };
}

export async function revokeBiometricForRole(
  role: UserRole,
  auth: { pin?: string; authToken?: string | null }
): Promise<{ success: boolean; status?: BiometricProfileStatus; error?: string }> {
  const res = await fetch('/api/auth/biometric/revoke', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(auth.authToken ? { Authorization: `Bearer ${auth.authToken}` } : {})
    },
    body: JSON.stringify({ role, pin: auth.pin })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    return { success: false, error: data.error || 'Unable to revoke biometric key.' };
  }
  return { success: true, status: data.status };
}
