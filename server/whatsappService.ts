import crypto from 'crypto';

export interface WhatsAppSendRequest {
  toPhone: string;
  customerName: string;
  messageType: 'reminder' | 'receipt';
  messageText: string;
  language?: string;
  referenceNo?: string;
  amount?: number;
  remainingBalance?: number;
  contextModule?: 'naya' | 'wara';
}

export interface WhatsAppDispatchRecord {
  dispatchId: string;
  toPhone: string;
  normalizedPhone: string;
  customerName: string;
  messageType: 'reminder' | 'receipt';
  contextModule: 'naya' | 'wara';
  referenceNo?: string;
  amount?: number;
  deliveryChannel: 'cloud-api' | 'wa-deep-link';
  status: 'delivered' | 'queued-for-app' | 'failed';
  externalMessageId?: string;
  waMeUrl: string;
  sentAt: string;
  sentBy: string;
  error?: string;
}

const MAX_HISTORY = 100;
const dispatchHistory: WhatsAppDispatchRecord[] = [];

export function normalizeWhatsAppPhone(rawPhone: string): string | null {
  if (typeof rawPhone !== 'string') return null;
  const digits = rawPhone.replace(/\D/g, '');
  if (!digits) return null;

  let normalized = digits;
  if (digits.startsWith('0') && digits.length === 10) {
    normalized = `94${digits.slice(1)}`;
  } else if (!digits.startsWith('94') && digits.length === 9 && digits.startsWith('7')) {
    normalized = `94${digits}`;
  }

  if (!/^\d{9,15}$/.test(normalized)) {
    return null;
  }
  return normalized;
}

export function buildSafeWaMeUrl(normalizedPhone: string, messageText: string): string {
  const safeDigits = normalizedPhone.replace(/\D/g, '');
  return `https://wa.me/${safeDigits}?text=${encodeURIComponent(messageText)}`;
}

export function isWhatsAppCloudApiConfigured(): boolean {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  return Boolean(token && phoneId && /^\d{5,32}$/.test(phoneId));
}

export function getWhatsAppServiceStatus(): {
  cloudApiConfigured: boolean;
  recentDispatches: WhatsAppDispatchRecord[];
} {
  return {
    cloudApiConfigured: isWhatsAppCloudApiConfigured(),
    recentDispatches: dispatchHistory.slice(0, 25)
  };
}

function recordDispatch(entry: WhatsAppDispatchRecord): void {
  dispatchHistory.unshift(entry);
  if (dispatchHistory.length > MAX_HISTORY) {
    dispatchHistory.length = MAX_HISTORY;
  }
}

export async function dispatchWhatsAppMessage(
  req: WhatsAppSendRequest,
  sentBy: string
): Promise<WhatsAppDispatchRecord> {
  const normalizedPhone = normalizeWhatsAppPhone(req.toPhone);
  if (!normalizedPhone) {
    throw new Error(`Invalid customer phone number: "${req.toPhone}". Provide a valid mobile number (e.g. 077-1234567).`);
  }

  const trimmedText = typeof req.messageText === 'string' ? req.messageText.trim() : '';
  if (!trimmedText || trimmedText.length > 2000) {
    throw new Error('WhatsApp message body must be between 1 and 2000 characters.');
  }

  const customerName = (req.customerName || 'Customer').trim().slice(0, 120);
  const messageType = req.messageType === 'receipt' ? 'receipt' : 'reminder';
  const contextModule = req.contextModule === 'wara' ? 'wara' : 'naya';
  const waMeUrl = buildSafeWaMeUrl(normalizedPhone, trimmedText);
  const dispatchId = `WA-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const sentAt = new Date().toISOString();

  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();

  if (token && phoneId && /^\d{5,32}$/.test(phoneId)) {
    const endpoint = `https://graph.facebook.com/v21.0/${phoneId}/messages`;
    try {
      const apiRes = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: normalizedPhone,
          type: 'text',
          text: {
            preview_url: false,
            body: trimmedText
          }
        })
      });

      const data = (await apiRes.json().catch(() => ({}))) as {
        messages?: { id?: string }[];
        error?: { message?: string };
      };

      if (apiRes.ok && data?.messages?.[0]?.id) {
        const entry: WhatsAppDispatchRecord = {
          dispatchId,
          toPhone: req.toPhone,
          normalizedPhone,
          customerName,
          messageType,
          contextModule,
          referenceNo: req.referenceNo,
          amount: typeof req.amount === 'number' && Number.isFinite(req.amount) ? req.amount : undefined,
          deliveryChannel: 'cloud-api',
          status: 'delivered',
          externalMessageId: data.messages[0].id,
          waMeUrl,
          sentAt,
          sentBy
        };
        recordDispatch(entry);
        return entry;
      }

      const failEntry: WhatsAppDispatchRecord = {
        dispatchId,
        toPhone: req.toPhone,
        normalizedPhone,
        customerName,
        messageType,
        contextModule,
        referenceNo: req.referenceNo,
        amount: typeof req.amount === 'number' && Number.isFinite(req.amount) ? req.amount : undefined,
        deliveryChannel: 'cloud-api',
        status: 'failed',
        waMeUrl,
        sentAt,
        sentBy,
        error: data?.error?.message || `Meta WhatsApp API returned HTTP ${apiRes.status}`
      };
      recordDispatch(failEntry);
      return failEntry;
    } catch (err) {
      const failEntry: WhatsAppDispatchRecord = {
        dispatchId,
        toPhone: req.toPhone,
        normalizedPhone,
        customerName,
        messageType,
        contextModule,
        referenceNo: req.referenceNo,
        amount: typeof req.amount === 'number' && Number.isFinite(req.amount) ? req.amount : undefined,
        deliveryChannel: 'cloud-api',
        status: 'failed',
        waMeUrl,
        sentAt,
        sentBy,
        error: err instanceof Error ? err.message : 'Network error calling WhatsApp Cloud API'
      };
      recordDispatch(failEntry);
      return failEntry;
    }
  }

  // Interactive WhatsApp App/Web Handoff when Meta Cloud API tokens are not yet set in Secrets
  const queuedEntry: WhatsAppDispatchRecord = {
    dispatchId,
    toPhone: req.toPhone,
    normalizedPhone,
    customerName,
    messageType,
    contextModule,
    referenceNo: req.referenceNo,
    amount: typeof req.amount === 'number' && Number.isFinite(req.amount) ? req.amount : undefined,
    deliveryChannel: 'wa-deep-link',
    status: 'queued-for-app',
    waMeUrl,
    sentAt,
    sentBy
  };
  recordDispatch(queuedEntry);
  return queuedEntry;
}
