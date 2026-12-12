export interface WhatsAppClientDispatchResult {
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

export interface WhatsAppStatusResponse {
  ok: boolean;
  cloudApiConfigured: boolean;
  recentDispatches: WhatsAppClientDispatchResult[];
}

export async function fetchWhatsAppStatus(): Promise<WhatsAppStatusResponse | null> {
  try {
    const res = await fetch('/api/whatsapp/status');
    if (!res.ok) return null;
    return (await res.json()) as WhatsAppStatusResponse;
  } catch {
    return null;
  }
}

export async function sendWhatsAppMessageApi(
  payload: {
    toPhone: string;
    customerName: string;
    messageType: 'reminder' | 'receipt';
    messageText: string;
    language?: string;
    referenceNo?: string;
    amount?: number;
    remainingBalance?: number;
    contextModule: 'naya' | 'wara';
  },
  authToken: string | null
): Promise<{ ok: boolean; dispatch?: WhatsAppClientDispatchResult; cloudApiConfigured?: boolean; error?: string }> {
  try {
    const res = await fetch('/api/whatsapp/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
      },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'WhatsApp dispatch failed', dispatch: data.dispatch };
    }
    return {
      ok: true,
      dispatch: data.dispatch,
      cloudApiConfigured: Boolean(data.cloudApiConfigured)
    };
  } catch {
    return { ok: false, error: 'Unable to reach WhatsApp dispatch service.' };
  }
}

export async function sendWhatsAppBatchApi(
  recipients: {
    toPhone: string;
    customerName: string;
    messageType: 'reminder' | 'receipt';
    messageText: string;
    referenceNo?: string;
    amount?: number;
    contextModule: 'naya' | 'wara';
  }[],
  authToken: string | null
): Promise<{
  ok: boolean;
  deliveredCount: number;
  queuedCount: number;
  failedCount: number;
  cloudApiConfigured?: boolean;
  results?: { ok: boolean; dispatch?: WhatsAppClientDispatchResult; customerName?: string; error?: string }[];
  error?: string;
}> {
  try {
    const res = await fetch('/api/whatsapp/send-batch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
      },
      body: JSON.stringify({ recipients })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        deliveredCount: 0,
        queuedCount: 0,
        failedCount: recipients.length,
        error: data.error || 'Batch WhatsApp dispatch failed'
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      deliveredCount: 0,
      queuedCount: 0,
      failedCount: recipients.length,
      error: 'Unable to reach WhatsApp batch service.'
    };
  }
}
