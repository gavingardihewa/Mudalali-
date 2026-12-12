import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  BackupCacheEntryMeta,
  BusinessDataSnapshot,
  MudalaliBackupEnvelope
} from '../types';
import {
  computeSnapshotCounts,
  createBackupEnvelope,
  deleteCachedBackup,
  downloadBackupJsonFile,
  extractSnapshotFromEnvelope,
  formatBackupBytes,
  listCachedBackups,
  loadCachedBackupEnvelope,
  parseBackupJsonFileText,
  saveBackupToLocalCache
} from '../utils/cloudBackup';
import {
  Cloud,
  Download,
  Upload,
  HardDrive,
  Lock,
  ShieldCheck,
  Trash2,
  RotateCcw,
  X,
  Eye,
  EyeOff,
  FileJson,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';

interface PendingRestorePreview {
  source: 'file' | 'cache';
  fileName?: string;
  cacheBackupId?: string;
  label: string;
  createdAt: string;
  createdBy: string;
  encrypted: boolean;
  checksumSha256?: string;
  envelope: MudalaliBackupEnvelope | BusinessDataSnapshot;
}

export const CloudBackupModal: React.FC = () => {
  const {
    isBackupModalOpen,
    setIsBackupModalOpen,
    language,
    currentUser,
    exportBusinessSnapshot,
    restoreBusinessSnapshot,
    showToast
  } = useApp();

  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [cachedBackups, setCachedBackups] = useState<BackupCacheEntryMeta[]>([]);
  const [isLoadingCache, setIsLoadingCache] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  // Inline recovery preview / decryption prompt (never uses window.prompt/confirm)
  const [pendingRestore, setPendingRestore] = useState<PendingRestorePreview | null>(null);
  const [decryptPassphrase, setDecryptPassphrase] = useState('');
  const [showDecryptPassphrase, setShowDecryptPassphrase] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshCacheList = async () => {
    setIsLoadingCache(true);
    try {
      const items = await listCachedBackups();
      setCachedBackups(items);
    } catch {
      setCachedBackups([]);
    } finally {
      setIsLoadingCache(false);
    }
  };

  useEffect(() => {
    if (isBackupModalOpen) {
      refreshCacheList();
      setRestoreError(null);
      setPendingRestore(null);
      setDecryptPassphrase('');
      setConfirmDeleteId(null);
    }
  }, [isBackupModalOpen]);

  if (!isBackupModalOpen) return null;

  const currentSnapshot = exportBusinessSnapshot();
  const currentCounts = computeSnapshotCounts(currentSnapshot);
  const totalCurrentRecords =
    currentCounts.products +
    currentCounts.creditCustomers +
    currentCounts.instalmentPlans +
    currentCounts.cheques +
    currentCounts.sales +
    currentCounts.suppliers +
    currentCounts.dailyExpenses +
    currentCounts.stockTransfers;

  const t = {
    title:
      language === 'si'
        ? 'වලාකුළු උපස්ථය සහ ප්‍රතිසාධනය'
        : language === 'ta'
        ? 'கிளவுட் காப்புப்பிரதி & மீட்பு'
        : 'Cloud Backup & Local Vault',
    subtitle:
      language === 'si'
        ? 'ඔබේ ව්‍යාපාර දත්ත JSON ගොනුවක් ලෙස නිර්යාත කර බ්‍රව්සර් ගොනු හැඹිලියේ ආරක්ෂිතව සුරකින්න'
        : language === 'ta'
        ? 'வணிகத் தரவை JSON கோப்பாக ஏற்றுமதி செய்து உலாவி தற்காலிக சேமிப்பில் பாதுகாப்பாக சேமிக்கவும்'
        : 'Export store ledger as JSON & store securely in browser local file cache for instant recovery',
    saveCacheBtn:
      language === 'si'
        ? 'බ්‍රව්සර් හැඹිලියට සුරකින්න'
        : language === 'ta'
        ? 'உலாவி சேமிப்பில் சேமிக்கவும்'
        : 'Save to Local Cache',
    exportJsonBtn:
      language === 'si'
        ? 'JSON ගොනුව බාගන්න'
        : language === 'ta'
        ? 'JSON கோப்பைப் பதிவிறக்கவும்'
        : 'Export JSON File',
    importJsonBtn:
      language === 'si'
        ? 'JSON ගොනුවකින් ප්‍රතිසාධනය කරන්න'
        : language === 'ta'
        ? 'JSON கோப்பிலிருந்து மீட்டெடுக்கவும்'
        : 'Import .json Backup File'
  };

  const handleCreateBackup = async (mode: 'cache' | 'export') => {
    setIsBusy(true);
    setRestoreError(null);
    try {
      const envelope = await createBackupEnvelope(currentSnapshot, {
        label: snapshotLabel.trim() || undefined,
        createdBy: currentUser?.displayName || 'Mudalali Stores',
        passphrase: passphrase.trim() || undefined
      });

      const meta = await saveBackupToLocalCache(envelope);
      await refreshCacheList();

      if (mode === 'export') {
        const filename = downloadBackupJsonFile(envelope);
        showToast(
          envelope.encrypted
            ? `Encrypted JSON exported (${filename}) & cached locally`
            : `JSON exported (${filename}) & cached locally`,
          'success'
        );
      } else {
        showToast(
          envelope.encrypted
            ? `Encrypted snapshot cached (${meta.storageEngine})`
            : `Snapshot saved to local file cache (${formatBackupBytes(meta.sizeBytes)})`,
          'success'
        );
      }
      setSnapshotLabel('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create backup.';
      showToast(msg, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDownloadCached = async (backupId: string) => {
    setIsBusy(true);
    try {
      const env = await loadCachedBackupEnvelope(backupId);
      if (!env) {
        showToast('Cached snapshot could not be loaded.', 'error');
        return;
      }
      const filename = downloadBackupJsonFile(env);
      showToast(`Exported ${filename}`, 'success');
    } catch {
      showToast('Failed to export cached JSON file.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleStageCacheRestore = async (meta: BackupCacheEntryMeta) => {
    setRestoreError(null);
    setDecryptPassphrase('');
    setIsBusy(true);
    try {
      const env = await loadCachedBackupEnvelope(meta.backupId);
      if (!env) {
        showToast('Snapshot not found in local browser cache.', 'error');
        await refreshCacheList();
        return;
      }
      setPendingRestore({
        source: 'cache',
        cacheBackupId: meta.backupId,
        label: env.label,
        createdAt: env.createdAt,
        createdBy: env.createdBy,
        encrypted: Boolean(env.encrypted),
        checksumSha256: env.checksumSha256,
        envelope: env
      });
    } catch {
      showToast('Unable to read snapshot from browser cache.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setRestoreError(null);
    setDecryptPassphrase('');
    setIsBusy(true);
    try {
      const rawText = await file.text();
      const parsed = parseBackupJsonFileText(rawText);

      if ('schemaVersion' in parsed && parsed.schemaVersion === 'mudalali-backup-v1') {
        setPendingRestore({
          source: 'file',
          fileName: file.name,
          label: parsed.label,
          createdAt: parsed.createdAt,
          createdBy: parsed.createdBy,
          encrypted: Boolean(parsed.encrypted),
          checksumSha256: parsed.checksumSha256,
          envelope: parsed
        });
      } else {
        setPendingRestore({
          source: 'file',
          fileName: file.name,
          label: file.name.replace(/\.json$/i, ''),
          createdAt: new Date(file.lastModified || Date.now()).toISOString(),
          createdBy: 'Imported JSON Snapshot',
          encrypted: false,
          envelope: parsed
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to parse backup JSON file.';
      setRestoreError(msg);
      showToast(msg, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    setRestoreError(null);
    setIsBusy(true);
    try {
      const restoredSnapshot = await extractSnapshotFromEnvelope(
        pendingRestore.envelope,
        pendingRestore.encrypted ? decryptPassphrase : undefined
      );

      // If imported from external file cleanly, also offer/store a copy in local cache if it's a valid envelope
      if (
        pendingRestore.source === 'file' &&
        'schemaVersion' in pendingRestore.envelope &&
        pendingRestore.envelope.schemaVersion === 'mudalali-backup-v1'
      ) {
        try {
          await saveBackupToLocalCache(pendingRestore.envelope);
          await refreshCacheList();
        } catch {
          // Non-fatal if cache write fails on restricted storage
        }
      }

      restoreBusinessSnapshot(restoredSnapshot);
      setPendingRestore(null);
      setDecryptPassphrase('');
      setIsBackupModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Recovery failed.';
      setRestoreError(msg);
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeleteCached = async (backupId: string) => {
    setIsBusy(true);
    try {
      await deleteCachedBackup(backupId);
      setConfirmDeleteId(null);
      if (pendingRestore?.cacheBackupId === backupId) {
        setPendingRestore(null);
      }
      await refreshCacheList();
      showToast('Cached backup deleted from browser storage.', 'info');
    } catch {
      showToast('Failed to delete cached backup.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const formatTimestamp = (iso: string) => {
    const parsed = Date.parse(iso);
    if (!Number.isFinite(parsed)) return iso;
    return new Date(parsed).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const engineLabel = (engine: BackupCacheEntryMeta['storageEngine']) => {
    if (engine === 'cache-api') return 'Browser Cache API';
    if (engine === 'indexeddb') return 'IndexedDB Cache';
    return 'Local Storage';
  };

  const pendingCounts =
    pendingRestore && 'schemaVersion' in pendingRestore.envelope && pendingRestore.envelope.counts
      ? pendingRestore.envelope.counts
      : pendingRestore && !('schemaVersion' in pendingRestore.envelope)
      ? computeSnapshotCounts(pendingRestore.envelope)
      : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 pt-safe pb-safe animate-in fade-in duration-150"
      onClick={() => setIsBackupModalOpen(false)}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl max-w-2xl w-full max-h-[90dvh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Cloud className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                {t.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                {t.subtitle}
              </p>
            </div>
          </div>
          <button
            onClick={() => setIsBackupModalOpen(false)}
            className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer shrink-0"
            aria-label="Close backup modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-slate-200 dark:divide-slate-800">
          {/* Section 1: Create Backup & Export JSON */}
          <div className="p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  1. Create Snapshot & Export JSON
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {totalCurrentRecords} total records · {currentCounts.products} products · {currentCounts.creditCustomers} debtors · {currentCounts.instalmentPlans} wara plans · {currentCounts.cheques} cheques · {currentCounts.sales} sales
                </p>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5" />
                SHA-256 Verified
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Snapshot Label (Optional)
                </label>
                <input
                  type="text"
                  value={snapshotLabel}
                  onChange={e => setSnapshotLabel(e.target.value)}
                  placeholder="e.g. End of Day Closing"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Vault Passphrase (Optional · AES-256-GCM)
                </label>
                <div className="relative">
                  <input
                    type={showPassphrase ? 'text' : 'password'}
                    value={passphrase}
                    onChange={e => setPassphrase(e.target.value)}
                    placeholder="Leave blank for plain JSON"
                    className="w-full pl-3 pr-9 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassphrase(v => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                  >
                    {showPassphrase ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => handleCreateBackup('cache')}
                className="flex-1 py-2.5 px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 text-xs font-bold flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
              >
                <HardDrive className="w-4 h-4 shrink-0" />
                <span>{t.saveCacheBtn}</span>
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => handleCreateBackup('export')}
                className="flex-1 py-2.5 px-4 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold flex items-center justify-center gap-2 hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>{t.exportJsonBtn}</span>
              </button>
            </div>
          </div>

          {/* Section 2: Import / Recover from JSON File */}
          <div className="p-4 sm:p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  2. Recover from Backup File
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Load a previously exported <span className="font-mono">.json</span> backup file from your phone or computer.
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleFileSelected}
                className="hidden"
              />
              <button
                type="button"
                disabled={isBusy}
                onClick={() => fileInputRef.current?.click()}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-bold flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span>{t.importJsonBtn}</span>
              </button>
            </div>

            {restoreError && (
              <div className="p-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{restoreError}</span>
              </div>
            )}

            {/* Pending Recovery Confirmation Panel */}
            {pendingRestore && (
              <div className="p-3.5 rounded-2xl border border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                      <FileJson className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span className="truncate">
                        Ready to Restore: {pendingRestore.label}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 tabular-nums">
                      {formatTimestamp(pendingRestore.createdAt)} · By {pendingRestore.createdBy}
                      {pendingRestore.fileName ? ` · File: ${pendingRestore.fileName}` : ''}
                    </div>
                    {pendingCounts && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 tabular-nums">
                        {pendingCounts.products} products · {pendingCounts.creditCustomers} debtors · {pendingCounts.instalmentPlans} wara plans · {pendingCounts.cheques} cheques · {pendingCounts.sales} sales · {pendingCounts.suppliers} suppliers
                      </div>
                    )}
                    {pendingRestore.checksumSha256 && (
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                        SHA-256: {pendingRestore.checksumSha256.slice(0, 16)}…
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingRestore(null);
                      setDecryptPassphrase('');
                      setRestoreError(null);
                    }}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer shrink-0"
                  >
                    Cancel
                  </button>
                </div>

                {pendingRestore.encrypted && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Enter Vault Passphrase to Decrypt & Verify
                    </label>
                    <div className="relative">
                      <input
                        type={showDecryptPassphrase ? 'text' : 'password'}
                        value={decryptPassphrase}
                        onChange={e => setDecryptPassphrase(e.target.value)}
                        placeholder="Passphrase required"
                        className="w-full pl-3 pr-9 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowDecryptPassphrase(v => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        aria-label={showDecryptPassphrase ? 'Hide decrypt passphrase' : 'Show decrypt passphrase'}
                      >
                        {showDecryptPassphrase ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    Restoring replaces the current active store state.
                  </span>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleConfirmRestore}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors cursor-pointer shrink-0"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Confirm & Restore Store Data</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Section 3: Browser Local File Cache Vault */}
          <div className="p-4 sm:p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  3. Browser Local File Cache ({cachedBackups.length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Cached offline inside Cache Storage & IndexedDB for rapid one-tap recovery.
                </p>
              </div>
              <button
                type="button"
                onClick={refreshCacheList}
                disabled={isLoadingCache}
                className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer disabled:opacity-50"
              >
                {isLoadingCache ? 'Scanning…' : 'Refresh'}
              </button>
            </div>

            {cachedBackups.length === 0 ? (
              <div className="py-8 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl text-xs text-slate-500 dark:text-slate-400">
                No snapshots stored in local browser file cache yet. Create a snapshot above to protect your data.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                {cachedBackups.map(entry => {
                  const isDeleting = confirmDeleteId === entry.backupId;
                  return (
                    <div
                      key={entry.backupId}
                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 min-w-0">
                          {entry.encrypted ? (
                            <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          ) : (
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          )}
                          <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                            {entry.label}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatTimestamp(entry.createdAt)} · {formatBackupBytes(entry.sizeBytes)} · {engineLabel(entry.storageEngine)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          By {entry.createdBy} · SHA-256:{' '}
                          <span className="font-mono">{entry.checksumSha256.slice(0, 10)}</span>
                          {entry.encrypted ? ' · AES-256-GCM Locked' : ' · Verified'}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleStageCacheRestore(entry)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 text-[11px] font-bold flex items-center gap-1 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Recover</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDownloadCached(entry.backupId)}
                          className="min-h-[32px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-semibold flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                          title="Download JSON file"
                        >
                          <Download className="w-3 h-3" />
                          <span>JSON</span>
                        </button>

                        {isDeleting ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeleteCached(entry.backupId)}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-[11px] font-bold hover:bg-rose-500 cursor-pointer"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1.5 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(entry.backupId)}
                            className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-800 flex items-center justify-center cursor-pointer"
                            title="Delete cached snapshot"
                            aria-label="Delete cached snapshot"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
