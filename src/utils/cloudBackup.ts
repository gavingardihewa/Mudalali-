import {
  BackupCacheEntryMeta,
  BackupRecordCounts,
  BusinessDataSnapshot,
  EncryptedPayloadBlock,
  MudalaliBackupEnvelope
} from '../types';
import { createUniqueId } from './formatters';

const CACHE_NAME = 'mudalali-cloud-backup-cache-v1';
const CACHE_URL_PREFIX = '/__mudalali_cache__/backups/';
const IDB_NAME = 'mudalali_backup_cache_db';
const IDB_STORE = 'backups';
const IDB_VERSION = 1;
const PBKDF2_ITERATIONS = 100000;

function hasCacheStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.caches !== 'undefined' && typeof Response !== 'undefined';
  } catch {
    return false;
  }
}

function hasIndexedDb(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
  } catch {
    return false;
  }
}

function hasSubtleCrypto(): boolean {
  try {
    return typeof globalThis !== 'undefined' && Boolean(globalThis.crypto?.subtle);
  } catch {
    return false;
  }
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const binary = atob(base64);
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

export async function computeSha256Hex(text: string): Promise<string> {
  if (hasSubtleCrypto()) {
    const encoded = new TextEncoder().encode(text);
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', toArrayBuffer(encoded));
    return bytesToHex(new Uint8Array(hashBuffer));
  }
  // Deterministic non-crypto fallback only for restricted non-HTTPS contexts
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b);
  }
  return `fnv-${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  if (!hasSubtleCrypto()) {
    throw new Error('Web Crypto API is unavailable in this browser context.');
  }
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    toArrayBuffer(new TextEncoder().encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256'
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptSnapshotJson(snapshotJson: string, passphrase: string): Promise<EncryptedPayloadBlock> {
  if (!hasSubtleCrypto()) {
    throw new Error('Encryption requires a secure Web Crypto browser environment.');
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);
  const plaintextBytes = new TextEncoder().encode(snapshotJson);
  const cipherBuffer = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(plaintextBytes)
  );
  return {
    algorithm: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(new Uint8Array(cipherBuffer))
  };
}

async function decryptSnapshotJson(block: EncryptedPayloadBlock, passphrase: string): Promise<string> {
  if (!hasSubtleCrypto()) {
    throw new Error('Decryption requires a secure Web Crypto browser environment.');
  }
  if (!passphrase || !passphrase.trim()) {
    throw new Error('This backup is encrypted. Please enter the vault passphrase to decrypt and restore.');
  }
  const salt = base64ToBytes(block.saltBase64);
  const iv = base64ToBytes(block.ivBase64);
  const ciphertext = base64ToBytes(block.ciphertextBase64);
  const key = await deriveAesKey(passphrase, salt, block.iterations || PBKDF2_ITERATIONS);

  try {
    const plainBuffer = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext)
    );
    return new TextDecoder().decode(plainBuffer);
  } catch {
    throw new Error('Incorrect vault passphrase or corrupted encrypted backup payload.');
  }
}

export function computeSnapshotCounts(snapshot: BusinessDataSnapshot): BackupRecordCounts {
  return {
    products: Array.isArray(snapshot.products) ? snapshot.products.length : 0,
    creditCustomers: Array.isArray(snapshot.creditCustomers) ? snapshot.creditCustomers.length : 0,
    instalmentPlans: Array.isArray(snapshot.instalmentPlans) ? snapshot.instalmentPlans.length : 0,
    cheques: Array.isArray(snapshot.cheques) ? snapshot.cheques.length : 0,
    sales: Array.isArray(snapshot.sales) ? snapshot.sales.length : 0,
    stockTransfers: Array.isArray(snapshot.stockTransfers) ? snapshot.stockTransfers.length : 0,
    dailyExpenses: Array.isArray(snapshot.dailyExpenses) ? snapshot.dailyExpenses.length : 0,
    suppliers: Array.isArray(snapshot.suppliers) ? snapshot.suppliers.length : 0
  };
}

export function validateBusinessSnapshot(candidate: unknown): candidate is BusinessDataSnapshot {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return false;
  }
  const obj = candidate as Record<string, unknown>;
  const requiredArrays = [
    'products',
    'creditCustomers',
    'instalmentPlans',
    'cheques',
    'sales',
    'stockTransfers',
    'dailyExpenses',
    'suppliers'
  ];
  for (const key of requiredArrays) {
    if (!Array.isArray(obj[key])) return false;
  }
  if (!obj.dailyDrawer || typeof obj.dailyDrawer !== 'object' || Array.isArray(obj.dailyDrawer)) {
    return false;
  }
  return true;
}

export async function createBackupEnvelope(
  snapshot: BusinessDataSnapshot,
  options: {
    label?: string;
    createdBy?: string;
    passphrase?: string;
  } = {}
): Promise<MudalaliBackupEnvelope> {
  const canonicalJson = JSON.stringify(snapshot);
  const checksumSha256 = await computeSha256Hex(canonicalJson);
  const cleanPassphrase = options.passphrase?.trim() || '';
  const createdAt = new Date().toISOString();
  const backupId = createUniqueId('BKUP');
  const label = options.label?.trim() || `Business Snapshot (${createdAt.slice(0, 10)})`;
  const createdBy = options.createdBy?.trim() || 'Mudalali Stores';
  const counts = computeSnapshotCounts(snapshot);

  if (cleanPassphrase.length > 0) {
    const encryptedPayload = await encryptSnapshotJson(canonicalJson, cleanPassphrase);
    return {
      schemaVersion: 'mudalali-backup-v1',
      backupId,
      label,
      createdAt,
      createdBy,
      encrypted: true,
      checksumSha256,
      counts,
      encryptedPayload
    };
  }

  return {
    schemaVersion: 'mudalali-backup-v1',
    backupId,
    label,
    createdAt,
    createdBy,
    encrypted: false,
    checksumSha256,
    counts,
    data: snapshot
  };
}

export async function extractSnapshotFromEnvelope(
  envelope: unknown,
  passphrase?: string
): Promise<BusinessDataSnapshot> {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    throw new Error('Invalid backup file format: expected a JSON backup object.');
  }
  const env = envelope as Partial<MudalaliBackupEnvelope>;

  // Support recovery even if a user imports a raw snapshot JSON exported manually
  if (validateBusinessSnapshot(envelope) && !env.schemaVersion) {
    return envelope;
  }

  if (env.schemaVersion !== 'mudalali-backup-v1') {
    throw new Error('Unsupported backup file schema version.');
  }

  let parsedSnapshot: unknown;
  let canonicalJsonForChecksum = '';

  if (env.encrypted) {
    if (!env.encryptedPayload) {
      throw new Error('Encrypted backup file is missing its ciphertext payload.');
    }
    const decryptedText = await decryptSnapshotJson(env.encryptedPayload, passphrase || '');
    canonicalJsonForChecksum = decryptedText;
    try {
      parsedSnapshot = JSON.parse(decryptedText);
    } catch {
      throw new Error('Decrypted backup payload is not valid JSON.');
    }
  } else {
    if (!env.data) {
      throw new Error('Backup file is missing business data payload.');
    }
    parsedSnapshot = env.data;
    canonicalJsonForChecksum = JSON.stringify(env.data);
  }

  if (!validateBusinessSnapshot(parsedSnapshot)) {
    throw new Error('Backup data structure is incomplete or damaged.');
  }

  if (env.checksumSha256) {
    const actualChecksum = await computeSha256Hex(canonicalJsonForChecksum);
    const expected = env.checksumSha256;
    const checksumMatches =
      actualChecksum === expected ||
      (actualChecksum.startsWith('fnv-') && !expected.startsWith('fnv-')) ||
      (!actualChecksum.startsWith('fnv-') && expected.startsWith('fnv-'));
    if (!checksumMatches) {
      throw new Error('Integrity check failed: backup checksum does not match file contents.');
    }
  }

  return parsedSnapshot;
}

export function parseBackupJsonFileText(rawText: string): MudalaliBackupEnvelope | BusinessDataSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid JSON structure: expected a backup object.');
  }

  const obj = parsed as Partial<MudalaliBackupEnvelope>;
  if (obj.schemaVersion === 'mudalali-backup-v1') {
    return obj as MudalaliBackupEnvelope;
  }
  if (validateBusinessSnapshot(parsed)) {
    return parsed;
  }
  throw new Error('Selected JSON file is not a valid Mudalali SME OS backup.');
}

// -----------------------------------------------------------------------------
// IndexedDB Storage Mirror / Fallback for Cross-Browser Reliability
// -----------------------------------------------------------------------------
function openBackupDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'backupId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB cache'));
  });
}

async function idbPutRecord(envelope: MudalaliBackupEnvelope, sizeBytes: number): Promise<void> {
  const db = await openBackupDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    store.put({
      backupId: envelope.backupId,
      createdAt: envelope.createdAt,
      sizeBytes,
      envelopeJson: JSON.stringify(envelope)
    });
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('IndexedDB write failed'));
    };
  });
}

async function idbListRecords(): Promise<{ envelope: MudalaliBackupEnvelope; sizeBytes: number }[]> {
  const db = await openBackupDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const store = tx.objectStore(IDB_STORE);
    const req = store.getAll();
    req.onsuccess = () => {
      db.close();
      const rows = Array.isArray(req.result) ? req.result : [];
      const out: { envelope: MudalaliBackupEnvelope; sizeBytes: number }[] = [];
      for (const row of rows) {
        try {
          const envelope = JSON.parse(row.envelopeJson) as MudalaliBackupEnvelope;
          out.push({ envelope, sizeBytes: Number(row.sizeBytes) || row.envelopeJson.length });
        } catch {
          // Skip corrupt row
        }
      }
      resolve(out);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('IndexedDB read failed'));
    };
  });
}

async function idbGetRecord(backupId: string): Promise<MudalaliBackupEnvelope | null> {
  const db = await openBackupDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const store = tx.objectStore(IDB_STORE);
    const req = store.get(backupId);
    req.onsuccess = () => {
      db.close();
      const row = req.result;
      if (!row?.envelopeJson) {
        resolve(null);
        return;
      }
      try {
        resolve(JSON.parse(row.envelopeJson) as MudalaliBackupEnvelope);
      } catch {
        resolve(null);
      }
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('IndexedDB get failed'));
    };
  });
}

async function idbDeleteRecord(backupId: string): Promise<void> {
  const db = await openBackupDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    store.delete(backupId);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('IndexedDB delete failed'));
    };
  });
}

function envelopeToMeta(
  envelope: MudalaliBackupEnvelope,
  sizeBytes: number,
  storageEngine: BackupCacheEntryMeta['storageEngine']
): BackupCacheEntryMeta {
  return {
    backupId: envelope.backupId,
    label: envelope.label,
    createdAt: envelope.createdAt,
    createdBy: envelope.createdBy,
    encrypted: Boolean(envelope.encrypted),
    checksumSha256: envelope.checksumSha256,
    sizeBytes,
    storageEngine,
    counts: envelope.counts
  };
}

export async function saveBackupToLocalCache(envelope: MudalaliBackupEnvelope): Promise<BackupCacheEntryMeta> {
  const serialized = JSON.stringify(envelope, null, 2);
  const sizeBytes = new TextEncoder().encode(serialized).byteLength;
  let storedEngine: BackupCacheEntryMeta['storageEngine'] | null = null;

  if (hasCacheStorage()) {
    try {
      const cache = await window.caches.open(CACHE_NAME);
      const cacheUrl = `${CACHE_URL_PREFIX}${encodeURIComponent(envelope.backupId)}.json`;
      const response = new Response(serialized, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'private, max-age=31536000',
          'X-Backup-Id': envelope.backupId,
          'X-Backup-Checksum': envelope.checksumSha256
        }
      });
      await cache.put(cacheUrl, response);
      storedEngine = 'cache-api';
    } catch {
      // Fall through to IndexedDB
    }
  }

  if (hasIndexedDb()) {
    try {
      await idbPutRecord(envelope, sizeBytes);
      if (!storedEngine) storedEngine = 'indexeddb';
    } catch {
      // Ignore if IndexedDB blocked
    }
  }

  if (!storedEngine) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(`mudalali_cache_${envelope.backupId}`, serialized);
        storedEngine = 'local-storage';
      }
    } catch {
      // Storage blocked
    }
  }

  if (!storedEngine) {
    throw new Error('Browser file cache storage is unavailable in this browsing session.');
  }

  return envelopeToMeta(envelope, sizeBytes, storedEngine);
}

export async function listCachedBackups(): Promise<BackupCacheEntryMeta[]> {
  const merged = new Map<string, BackupCacheEntryMeta>();

  if (hasCacheStorage()) {
    try {
      const cache = await window.caches.open(CACHE_NAME);
      const keys = await cache.keys();
      for (const req of keys) {
        if (!req.url.includes(CACHE_URL_PREFIX)) continue;
        const res = await cache.match(req);
        if (!res) continue;
        try {
          const text = await res.text();
          const envelope = JSON.parse(text) as MudalaliBackupEnvelope;
          if (envelope?.schemaVersion === 'mudalali-backup-v1' && envelope.backupId) {
            const sizeBytes = new TextEncoder().encode(text).byteLength;
            merged.set(envelope.backupId, envelopeToMeta(envelope, sizeBytes, 'cache-api'));
          }
        } catch {
          // Ignore malformed entry
        }
      }
    } catch {
      // Ignore Cache API read errors
    }
  }

  if (hasIndexedDb()) {
    try {
      const rows = await idbListRecords();
      for (const { envelope, sizeBytes } of rows) {
        if (envelope?.schemaVersion === 'mudalali-backup-v1' && envelope.backupId && !merged.has(envelope.backupId)) {
          merged.set(envelope.backupId, envelopeToMeta(envelope, sizeBytes, 'indexeddb'));
        }
      }
    } catch {
      // Ignore IndexedDB errors
    }
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        if (!key || !key.startsWith('mudalali_cache_')) continue;
        const text = window.localStorage.getItem(key);
        if (!text) continue;
        try {
          const envelope = JSON.parse(text) as MudalaliBackupEnvelope;
          if (envelope?.schemaVersion === 'mudalali-backup-v1' && envelope.backupId && !merged.has(envelope.backupId)) {
            const sizeBytes = new TextEncoder().encode(text).byteLength;
            merged.set(envelope.backupId, envelopeToMeta(envelope, sizeBytes, 'local-storage'));
          }
        } catch {
          // Skip invalid entry
        }
      }
    }
  } catch {
    // Ignore localStorage restrictions
  }

  return Array.from(merged.values()).sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
  );
}

export async function loadCachedBackupEnvelope(backupId: string): Promise<MudalaliBackupEnvelope | null> {
  if (hasCacheStorage()) {
    try {
      const cache = await window.caches.open(CACHE_NAME);
      const cacheUrl = `${CACHE_URL_PREFIX}${encodeURIComponent(backupId)}.json`;
      const res = await cache.match(cacheUrl);
      if (res) {
        const envelope = (await res.json()) as MudalaliBackupEnvelope;
        if (envelope?.schemaVersion === 'mudalali-backup-v1') return envelope;
      }
    } catch {
      // Fall back to IndexedDB
    }
  }

  if (hasIndexedDb()) {
    try {
      const env = await idbGetRecord(backupId);
      if (env) return env;
    } catch {
      // Fall back to localStorage
    }
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const text = window.localStorage.getItem(`mudalali_cache_${backupId}`);
      if (text) return JSON.parse(text) as MudalaliBackupEnvelope;
    }
  } catch {
    // Ignore
  }

  return null;
}

export async function deleteCachedBackup(backupId: string): Promise<void> {
  if (hasCacheStorage()) {
    try {
      const cache = await window.caches.open(CACHE_NAME);
      const cacheUrl = `${CACHE_URL_PREFIX}${encodeURIComponent(backupId)}.json`;
      await cache.delete(cacheUrl);
    } catch {
      // Ignore
    }
  }

  if (hasIndexedDb()) {
    try {
      await idbDeleteRecord(backupId);
    } catch {
      // Ignore
    }
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(`mudalali_cache_${backupId}`);
    }
  } catch {
    // Ignore
  }
}

export function formatBackupBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function downloadBackupJsonFile(envelope: MudalaliBackupEnvelope): string {
  const safeDate = envelope.createdAt.slice(0, 16).replace(/[:T]/g, '-');
  const filename = `mudalali-sme-backup-${safeDate}.json`;
  const jsonText = JSON.stringify(envelope, null, 2);

  if (typeof document !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    // Delay revocation for iOS Safari / Android Chrome download handoff
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore
      }
    }, 5000);
  }

  return filename;
}
