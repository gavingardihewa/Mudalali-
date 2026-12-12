import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  cleanPhoneForWhatsApp,
  copyTextToClipboard,
  getCustomerReminderText,
  getPaymentReceiptText
} from '../utils/formatters';
import {
  fetchWhatsAppStatus,
  sendWhatsAppBatchApi,
  sendWhatsAppMessageApi,
  WhatsAppClientDispatchResult
} from '../utils/whatsappClient';
import {
  MessageCircle,
  Send,
  Receipt,
  BellRing,
  CheckCircle2,
  ExternalLink,
  Copy,
  X,
  AlertTriangle
} from 'lucide-react';

export interface WhatsAppTargetPayload {
  contextModule: 'naya' | 'wara';
  customerName: string;
  customerPhone: string;
  initialMode: 'reminder' | 'receipt';
  storeName: string;
  // Reminder parameters
  dueAmount: number;
  dueDate: string;
  // Receipt parameters (optional if customer has a payment receipt)
  receiptNo?: string;
  amountPaid?: number;
  remainingBalance?: number;
  paidDate?: string;
  itemOrNote?: string;
}

export interface WhatsAppBatchRecipient {
  customerName: string;
  phone: string;
  dueAmount: number;
  dueDate: string;
  referenceNo?: string;
  itemOrNote?: string;
}

interface WhatsAppDispatchModalProps {
  isOpen: boolean;
  onClose: () => void;
  target: WhatsAppTargetPayload | null;
  batchRecipients?: WhatsAppBatchRecipient[] | null;
  contextModule: 'naya' | 'wara';
  storeName: string;
}

export const WhatsAppDispatchModal: React.FC<WhatsAppDispatchModalProps> = ({
  isOpen,
  onClose,
  target,
  batchRecipients,
  contextModule,
  storeName
}) => {
  const { language, authToken, showToast } = useApp();

  const [msgLang, setMsgLang] = useState<'si' | 'ta' | 'en' | 'singlish'>(
    language === 'ta' ? 'ta' : language === 'si' ? 'si' : 'en'
  );
  const [mode, setMode] = useState<'reminder' | 'receipt'>('reminder');
  const [customBody, setCustomBody] = useState('');
  const [cloudApiConfigured, setCloudApiConfigured] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [dispatchResult, setDispatchResult] = useState<WhatsAppClientDispatchResult | null>(null);
  const [batchResults, setBatchResults] = useState<
    { ok: boolean; dispatch?: WhatsAppClientDispatchResult; customerName?: string; error?: string }[] | null
  >(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const isBatchMode = Boolean(batchRecipients && batchRecipients.length > 0 && !target);

  useEffect(() => {
    if (!isOpen) return;
    setDispatchResult(null);
    setBatchResults(null);
    setSendError(null);
    fetchWhatsAppStatus().then(st => {
      if (st) setCloudApiConfigured(st.cloudApiConfigured);
    });
    if (target) {
      setMode(target.initialMode);
    } else {
      setMode('reminder');
    }
  }, [isOpen, target]);

  const generatedMessage = useMemo(() => {
    if (!target) return '';
    if (mode === 'receipt' && typeof target.amountPaid === 'number' && target.receiptNo) {
      return getPaymentReceiptText({
        lang: msgLang,
        customerName: target.customerName,
        amountPaid: target.amountPaid,
        remainingBalance: target.remainingBalance ?? target.dueAmount,
        receiptNo: target.receiptNo,
        paidDate: target.paidDate || new Date().toISOString().split('T')[0],
        storeName: target.storeName,
        itemOrNote: target.itemOrNote
      });
    }
    return getCustomerReminderText(
      msgLang,
      target.customerName,
      target.dueAmount,
      target.dueDate,
      target.storeName
    );
  }, [target, mode, msgLang]);

  useEffect(() => {
    setCustomBody(generatedMessage);
  }, [generatedMessage]);

  if (!isOpen || (!target && !isBatchMode)) return null;

  const canSendReceipt = Boolean(target && typeof target.amountPaid === 'number' && target.receiptNo);

  const handleApiSendSingle = async () => {
    if (!target) return;
    setIsSending(true);
    setSendError(null);
    const res = await sendWhatsAppMessageApi(
      {
        toPhone: target.customerPhone,
        customerName: target.customerName,
        messageType: mode,
        messageText: customBody,
        language: msgLang,
        referenceNo: mode === 'receipt' ? target.receiptNo : undefined,
        amount: mode === 'receipt' ? target.amountPaid : target.dueAmount,
        remainingBalance: target.remainingBalance,
        contextModule
      },
      authToken
    );
    setIsSending(false);
    if (!res.ok || !res.dispatch) {
      setSendError(res.error || 'Failed to dispatch WhatsApp notification.');
      showToast(res.error || 'WhatsApp dispatch failed', 'error');
      return;
    }

    setDispatchResult(res.dispatch);
    if (res.dispatch.deliveryChannel === 'cloud-api') {
      showToast(`WhatsApp ${mode} delivered via Cloud API to ${target.customerName}`, 'success');
    } else {
      showToast(
        `WhatsApp ${mode} prepared (${res.dispatch.dispatchId}). Tap Open WhatsApp App or configure API tokens.`,
        'info'
      );
    }
  };

  const handleApiSendBatch = async () => {
    if (!batchRecipients || batchRecipients.length === 0) return;
    setIsSending(true);
    setSendError(null);

    const payloadRecipients = batchRecipients.map(r => ({
      toPhone: r.phone,
      customerName: r.customerName,
      messageType: 'reminder' as const,
      messageText: getCustomerReminderText(msgLang, r.customerName, r.dueAmount, r.dueDate, storeName),
      referenceNo: r.referenceNo,
      amount: r.dueAmount,
      contextModule
    }));

    const res = await sendWhatsAppBatchApi(payloadRecipients, authToken);
    setIsSending(false);
    if (!res.ok) {
      setSendError(res.error || 'Batch WhatsApp dispatch failed.');
      showToast(res.error || 'Batch WhatsApp dispatch failed', 'error');
      return;
    }

    setBatchResults(res.results || []);
    if (res.deliveredCount > 0) {
      showToast(`Delivered ${res.deliveredCount} automated WhatsApp reminders via Cloud API!`, 'success');
    } else {
      showToast(`Prepared ${res.queuedCount} customer reminders for instant WhatsApp handoff.`, 'info');
    }
  };

  const safeDirectUrl = target
    ? dispatchResult?.waMeUrl ||
      `https://wa.me/${cleanPhoneForWhatsApp(target.customerPhone)}?text=${encodeURIComponent(customBody)}`
    : '#';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 pt-safe pb-safe"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <MessageCircle className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {isBatchMode
                  ? `Automated WhatsApp Batch Reminders (${batchRecipients?.length})`
                  : mode === 'receipt'
                  ? 'Send WhatsApp Payment Receipt'
                  : 'Send WhatsApp Payment Reminder'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {isBatchMode
                  ? `${contextModule === 'wara' ? 'Wara Potha Overdue Queue' : 'Naya Potha Watchlist & Balances'}`
                  : `${target?.customerName} · ${target?.customerPhone}`}
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>{cloudApiConfigured ? 'Meta Cloud API Live' : 'API Gateway + WhatsApp App Handoff'}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer shrink-0"
            aria-label="Close WhatsApp modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 space-y-4 overflow-y-auto overscroll-contain">
          {/* Type Switcher (Reminder vs Receipt) for single customer */}
          {!isBatchMode && canSendReceipt && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-semibold">
              <button
                type="button"
                onClick={() => setMode('reminder')}
                className={`flex-1 py-1.5 px-3 rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  mode === 'reminder'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>Payment Reminder</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('receipt')}
                className={`flex-1 py-1.5 px-3 rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  mode === 'receipt'
                    ? 'bg-white dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>Payment Receipt</span>
              </button>
            </div>
          )}

          {/* Language Selector */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-semibold">
            {(['si', 'ta', 'en', 'singlish'] as const).map(langCode => (
              <button
                key={langCode}
                type="button"
                onClick={() => setMsgLang(langCode)}
                className={`flex-1 py-1.5 rounded-lg transition-colors cursor-pointer ${
                  msgLang === langCode
                    ? 'bg-amber-500 text-slate-950 font-bold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {langCode === 'si' ? 'සිංහල' : langCode === 'ta' ? 'தமிழ்' : langCode === 'en' ? 'English' : 'Singlish'}
              </button>
            ))}
          </div>

          {/* Single Customer Message Composer */}
          {!isBatchMode && target && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>Editable WhatsApp Message</span>
                <span className="tabular-nums font-mono">{customBody.length} / 2000 chars</span>
              </div>
              <textarea
                rows={6}
                value={customBody}
                onChange={e => setCustomBody(e.target.value)}
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          )}

          {/* Batch Queue Preview */}
          {isBatchMode && batchRecipients && !batchResults && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-200 dark:divide-slate-800 max-h-56 overflow-y-auto">
              {batchRecipients.map((rec, i) => (
                <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{rec.customerName}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      {rec.phone} · Due {rec.dueDate}
                    </div>
                  </div>
                  <div className="font-extrabold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                    Rs. {rec.dueAmount.toLocaleString('en-US')}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Batch Results */}
          {isBatchMode && batchResults && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-200 dark:divide-slate-800 max-h-60 overflow-y-auto">
              {batchResults.map((item, idx) => (
                <div key={idx} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                      {item.dispatch?.customerName || item.customerName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {item.ok
                        ? item.dispatch?.deliveryChannel === 'cloud-api'
                          ? `Sent via Cloud API (${item.dispatch.externalMessageId})`
                          : `Prepared (${item.dispatch?.dispatchId})`
                        : item.error}
                    </div>
                  </div>
                  {item.ok && item.dispatch?.waMeUrl && item.dispatch.deliveryChannel !== 'cloud-api' && (
                    <a
                      href={item.dispatch.waMeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold flex items-center gap-1 shrink-0"
                    >
                      <span>Open</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Error Banner */}
          {sendError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{sendError}</span>
            </div>
          )}

          {/* Single Dispatch Confirmation Banner */}
          {dispatchResult && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>
                  {dispatchResult.deliveryChannel === 'cloud-api'
                    ? `Delivered via WhatsApp Cloud API (${dispatchResult.externalMessageId})`
                    : `API Dispatch Staged (${dispatchResult.dispatchId})`}
                </span>
              </div>
              <p className="text-[11px] text-emerald-800 dark:text-emerald-300">
                {dispatchResult.deliveryChannel === 'cloud-api'
                  ? `Message sent automatically to +${dispatchResult.normalizedPhone}.`
                  : `Cloud API tokens are not configured in server secrets yet—use "Open WhatsApp" below to hand off cleanly to WhatsApp on this device.`}
              </p>
            </div>
          )}

          {/* Action Buttons */}
          {!isBatchMode ? (
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={isSending || !customBody.trim()}
                onClick={handleApiSendSingle}
                className="flex-1 min-h-[42px] py-2.5 px-4 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-bold flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-45 transition-opacity cursor-pointer"
              >
                <Send className="w-3.5 h-3.5 shrink-0" />
                <span>{isSending ? 'Sending…' : `Trigger WhatsApp ${mode === 'receipt' ? 'Receipt' : 'API'}`}</span>
              </button>

              <a
                href={safeDirectUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[42px] py-2.5 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0"
              >
                <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Open WhatsApp</span>
              </a>

              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextToClipboard(customBody);
                  showToast(ok ? 'Message copied!' : 'Copy unavailable on this browser', ok ? 'success' : 'error');
                }}
                className="min-h-[42px] px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer shrink-0"
                title="Copy message"
              >
                <Copy className="w-3.5 h-3.5" />
                <span className="sm:hidden">Copy</span>
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                disabled={isSending || !batchRecipients?.length}
                onClick={handleApiSendBatch}
                className="flex-1 min-h-[42px] py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-45 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {isSending
                    ? 'Dispatching Batch…'
                    : `Send All ${batchRecipients?.length || 0} Reminders via WhatsApp API`}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
