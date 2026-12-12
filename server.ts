import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import {
  authenticateProfile,
  createBiometricLoginOptions,
  createBiometricRegisterOptions,
  getAllBiometricStatuses,
  getPublicProfiles,
  revokeBiometricCredentials,
  setBiometricTwoFactor,
  verifyBiometricLogin,
  verifyBiometricRegistration,
  verifySessionToken
} from './server/authService.js';
import {
  calculateHirePurchaseSchedule,
  calculatePosBill,
  computeBusinessAnalytics
} from './server/analyticsEngine.js';
import {
  dispatchWhatsAppMessage,
  getWhatsAppServiceStatus
} from './server/whatsappService.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '10mb' }));

// Return clean JSON error on malformed JSON request bodies (prevents HTML 400 stack traces)
app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ ok: false, error: 'Invalid JSON request body' });
  }
  return next(err);
});

// Initialize GoogleGenAI server-side with telemetry header
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build'
    }
  }
});

// -----------------------------------------------------------------------------
// Authentication & Profile Endpoints (Accountant & Mudalali)
// -----------------------------------------------------------------------------
app.get('/api/auth/profiles', (_req, res) => {
  res.status(200).json({ profiles: getPublicProfiles() });
});

app.post('/api/auth/login', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const { role, pin, quickDemoLogin } = body;
  const result = authenticateProfile(role, pin, Boolean(quickDemoLogin));
  if (!result.success) {
    return res.status(401).json(result);
  }
  return res.status(200).json(result);
});

app.get('/api/auth/verify', (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const profile = token ? verifySessionToken(token) : null;
  if (!profile) {
    return res.status(401).json({ valid: false, profile: null });
  }
  return res.status(200).json({ valid: true, profile });
});

app.get('/api/auth/biometric/status', (_req, res) => {
  return res.status(200).json({ statuses: getAllBiometricStatuses() });
});

app.post('/api/auth/biometric/register/options', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const role = body.role === 'accountant' || body.role === 'mudalali' ? body.role : null;
  if (!role) {
    return res.status(400).json({ success: false, error: 'Valid profile role is required.' });
  }
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const rpId = typeof body.rpId === 'string' && body.rpId.trim() ? body.rpId.trim() : req.hostname;
  const result = createBiometricRegisterOptions(
    role,
    { pin: typeof body.pin === 'string' ? body.pin : undefined, bearerToken },
    rpId
  );
  if (!result.success) {
    return res.status(401).json(result);
  }
  return res.status(200).json(result);
});

app.post('/api/auth/biometric/register/verify', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const role = body.role === 'accountant' || body.role === 'mudalali' ? body.role : null;
  if (!role) {
    return res.status(400).json({ success: false, error: 'Valid profile role is required.' });
  }
  const result = verifyBiometricRegistration({
    role,
    challengeId: String(body.challengeId || ''),
    credentialId: String(body.credentialId || ''),
    mode: body.mode === 'webauthn' ? 'webauthn' : 'passkey-vault',
    publicKeySpkiBase64: String(body.publicKeySpkiBase64 || ''),
    alg: typeof body.alg === 'number' ? body.alg : -7,
    clientDataJSONBase64: typeof body.clientDataJSONBase64 === 'string' ? body.clientDataJSONBase64 : undefined,
    deviceLabel: typeof body.deviceLabel === 'string' ? body.deviceLabel : undefined
  });
  if (!result.success) {
    return res.status(400).json(result);
  }
  return res.status(200).json(result);
});

app.post('/api/auth/biometric/login/options', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const role = body.role === 'accountant' || body.role === 'mudalali' ? body.role : null;
  if (!role) {
    return res.status(400).json({ success: false, error: 'Valid profile role is required.' });
  }
  const rpId = typeof body.rpId === 'string' && body.rpId.trim() ? body.rpId.trim() : req.hostname;
  const result = createBiometricLoginOptions(role, rpId);
  if (!result.success) {
    return res.status(400).json(result);
  }
  return res.status(200).json(result);
});

app.post('/api/auth/biometric/login/verify', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const role = body.role === 'accountant' || body.role === 'mudalali' ? body.role : null;
  if (!role) {
    return res.status(400).json({ success: false, error: 'Valid profile role is required.' });
  }
  const result = verifyBiometricLogin({
    role,
    challengeId: String(body.challengeId || ''),
    credentialId: String(body.credentialId || ''),
    mode: body.mode === 'webauthn' ? 'webauthn' : 'passkey-vault',
    clientDataJSONBase64: typeof body.clientDataJSONBase64 === 'string' ? body.clientDataJSONBase64 : undefined,
    authenticatorDataBase64: typeof body.authenticatorDataBase64 === 'string' ? body.authenticatorDataBase64 : undefined,
    signatureBase64: String(body.signatureBase64 || ''),
    secondFactorPin: typeof body.secondFactorPin === 'string' ? body.secondFactorPin : undefined
  });
  if (!result.success) {
    return res.status(result.requiresSecondFactorPin ? 403 : 401).json(result);
  }
  return res.status(200).json(result);
});

app.post('/api/auth/biometric/toggle-2fa', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const role = body.role === 'accountant' || body.role === 'mudalali' ? body.role : null;
  if (!role) {
    return res.status(400).json({ success: false, error: 'Valid profile role is required.' });
  }
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const result = setBiometricTwoFactor(role, Boolean(body.requireTwoFactor), {
    pin: typeof body.pin === 'string' ? body.pin : undefined,
    bearerToken
  });
  if (!result.success) {
    return res.status(401).json(result);
  }
  return res.status(200).json(result);
});

app.post('/api/auth/biometric/revoke', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const role = body.role === 'accountant' || body.role === 'mudalali' ? body.role : null;
  if (!role) {
    return res.status(400).json({ success: false, error: 'Valid profile role is required.' });
  }
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const result = revokeBiometricCredentials(role, {
    pin: typeof body.pin === 'string' ? body.pin : undefined,
    bearerToken
  });
  if (!result.success) {
    return res.status(401).json(result);
  }
  return res.status(200).json(result);
});

// -----------------------------------------------------------------------------
// WhatsApp Cloud API Triggers (Reminders & Receipts for Naya / Wara)
// -----------------------------------------------------------------------------
app.get('/api/whatsapp/status', (_req, res) => {
  return res.status(200).json({ ok: true, ...getWhatsAppServiceStatus() });
});

app.post('/api/whatsapp/send', async (req, res) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const operator = token ? verifySessionToken(token) : null;
    if (!operator) {
      return res.status(401).json({ ok: false, error: 'Sign in as Accountant or Mudalali to dispatch WhatsApp messages.' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const record = await dispatchWhatsAppMessage(
      {
        toPhone: String(body.toPhone || ''),
        customerName: String(body.customerName || 'Customer'),
        messageType: body.messageType === 'receipt' ? 'receipt' : 'reminder',
        messageText: String(body.messageText || ''),
        language: typeof body.language === 'string' ? body.language : undefined,
        referenceNo: typeof body.referenceNo === 'string' ? body.referenceNo : undefined,
        amount: typeof body.amount === 'number' ? body.amount : undefined,
        remainingBalance: typeof body.remainingBalance === 'number' ? body.remainingBalance : undefined,
        contextModule: body.contextModule === 'wara' ? 'wara' : 'naya'
      },
      operator.displayName
    );

    if (record.status === 'failed') {
      return res.status(502).json({ ok: false, error: record.error || 'WhatsApp delivery failed', dispatch: record });
    }

    return res.status(200).json({
      ok: true,
      dispatch: record,
      ...getWhatsAppServiceStatus()
    });
  } catch (error: any) {
    return res.status(400).json({ ok: false, error: error?.message || 'Invalid WhatsApp request' });
  }
});

app.post('/api/whatsapp/send-batch', async (req, res) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const operator = token ? verifySessionToken(token) : null;
    if (!operator) {
      return res.status(401).json({ ok: false, error: 'Sign in as Accountant or Mudalali to send batch WhatsApp notices.' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const items = Array.isArray(body.recipients) ? body.recipients.slice(0, 50) : [];
    if (items.length === 0) {
      return res.status(400).json({ ok: false, error: 'At least one customer recipient is required.' });
    }

    const results = [];
    for (const item of items) {
      try {
        const rec = await dispatchWhatsAppMessage(
          {
            toPhone: String(item.toPhone || ''),
            customerName: String(item.customerName || 'Customer'),
            messageType: item.messageType === 'receipt' ? 'receipt' : 'reminder',
            messageText: String(item.messageText || ''),
            referenceNo: typeof item.referenceNo === 'string' ? item.referenceNo : undefined,
            amount: typeof item.amount === 'number' ? item.amount : undefined,
            contextModule: item.contextModule === 'wara' ? 'wara' : 'naya'
          },
          operator.displayName
        );
        results.push({ ok: rec.status !== 'failed', dispatch: rec });
      } catch (err: any) {
        results.push({
          ok: false,
          customerName: String(item.customerName || 'Customer'),
          error: err?.message || 'Invalid recipient'
        });
      }
    }

    const deliveredCount = results.filter(r => r.ok && r.dispatch?.deliveryChannel === 'cloud-api').length;
    const queuedCount = results.filter(r => r.ok && r.dispatch?.deliveryChannel === 'wa-deep-link').length;
    const failedCount = results.filter(r => !r.ok).length;

    return res.status(200).json({
      ok: true,
      deliveredCount,
      queuedCount,
      failedCount,
      results,
      ...getWhatsAppServiceStatus()
    });
  } catch (error: any) {
    return res.status(400).json({ ok: false, error: error?.message || 'Batch WhatsApp dispatch failed' });
  }
});

// -----------------------------------------------------------------------------
// Backend Calculations & Algorithms Endpoints
// -----------------------------------------------------------------------------
app.post('/api/analytics/compute', (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ ok: false, error: 'Request body must be a JSON object' });
    }
    const report = computeBusinessAnalytics(req.body);
    return res.status(200).json({ ok: true, report });
  } catch (error: any) {
    console.error('Error in /api/analytics/compute:', error);
    return res.status(500).json({ ok: false, error: error?.message || 'Analytics calculation failed' });
  }
});

app.post('/api/pos/calculate-bill', (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ ok: false, error: 'Request body must be a JSON object' });
    }
    const calculation = calculatePosBill(req.body);
    return res.status(200).json({ ok: true, calculation });
  } catch (error: any) {
    return res.status(400).json({ ok: false, error: error?.message || 'POS bill calculation failed' });
  }
});

app.post('/api/wara/calculate-schedule', (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ ok: false, error: 'Request body must be a JSON object' });
    }
    const scheduleResult = calculateHirePurchaseSchedule(req.body);
    return res.status(200).json({ ok: true, result: scheduleResult });
  } catch (error: any) {
    return res.status(400).json({ ok: false, error: error?.message || 'Wara schedule calculation failed' });
  }
});

// Server-side AI Advisor endpoint for natural language Mudalali questions
app.post('/api/mudalali-advisor', async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { question, contextData } = body;

    if (typeof question !== 'string' || !question.trim()) {
      return res.status(400).json({ ok: false, usingFallback: true, error: 'Question string is required' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(200).json({
        usingFallback: true,
        answer: null,
        message: 'No GEMINI_API_KEY configured. Using deterministic SME calculations.'
      });
    }

    const systemPrompt = `You are "Senior Mudalali", an experienced, savvy, and realistic Sri Lankan business consultant advising an SME business owner.
The user runs a business with branches (Pettah, Kandy, Negombo, Galle), selling on credit (Naya Potha), instalment hire-purchase (Wara Potha), physical inventory, and cheques (PDCs).
You are given the business's live current financials:
- Current Cash in Drawer: LKR ${contextData?.cashInDrawer?.toLocaleString() || 0}
- Collections This Month: LKR ${contextData?.collectionsThisMonth?.toLocaleString() || 0}
- Total Outstanding Credit (Naya): LKR ${contextData?.totalCredit?.toLocaleString() || 0}
- Overdue Instalments (Wara): LKR ${contextData?.overdueInstalments?.toLocaleString() || 0}
- Supplier Cheques Owed: LKR ${contextData?.supplierLiabilities?.toLocaleString() || 0}
- Unpaid Debtors: ${JSON.stringify(contextData?.unpaidDebtors || [])}
- Highest Margin Items: ${JSON.stringify(contextData?.highMarginProducts || [])}
- Branch Metrics: ${JSON.stringify(contextData?.branchesSummary || [])}

Provide practical, direct, street-smart advice tailored specifically to the Sri Lankan business context.
Use LKR (Rs.), reference real locations/practices (e.g. Pettah trading, commercial bank cheques, route collectors, customer trust/vishwasa).
Format clearly with short bullet points, actionable next steps, and bold key numbers. Keep response concise, authoritative, and helpful.`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: question,
      config: {
        systemInstruction: systemPrompt
      }
    });

    return res.status(200).json({
      usingFallback: false,
      answer: response.text
    });
  } catch (error: any) {
    console.error('Gemini API Error in /api/mudalali-advisor:', error);
    return res.status(200).json({
      usingFallback: true,
      error: error?.message || 'Failed to generate AI response. Falling back to local calculations.'
    });
  }
});

// Setup Vite middlewares or static files
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, 'dist')));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(__dirname, 'dist', 'index.html'));
  });
} else {
  const { createServer: createViteServer } = await import('vite');

  const vite = await createViteServer({
    server: {
      middlewareMode: true,
      hmr: false,
      watch: null
    },
    appType: 'spa'
  });

  app.use(vite.middlewares);

  // Fallback for HTML entry point
  app.use('*', async (req, res, next) => {
    const url = req.originalUrl;
    try {
      let template = fs.readFileSync(path.resolve(__dirname, 'index.html'), 'utf-8');
      template = await vite.transformIndexHtml(url, template);
      // Suppress Vite HMR WebSocket errors before Vite client executes (per environment constraints)
      template = template.replace(
        '<head>',
        `<head><script>
          window.addEventListener('unhandledrejection', function(e) {
            if (e.reason && (e.reason.message?.includes('WebSocket') || e.reason.message?.includes('vite') || e.reason.stack?.includes('@vite/client'))) {
              e.preventDefault();
              e.stopImmediatePropagation?.();
            }
          }, true);
          window.addEventListener('error', function(e) {
            if (e.message && (e.message.includes('WebSocket') || e.filename?.includes('@vite/client'))) {
              e.preventDefault();
              e.stopImmediatePropagation?.();
            }
          }, true);
        </script>`
      );
      res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
    } catch (e: any) {
      vite.ssrFixStacktrace(e);
      next(e);
    }
  });
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Mudalali SME OS Server running on http://0.0.0.0:${PORT}`);
});
