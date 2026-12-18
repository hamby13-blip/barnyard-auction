import { createHmac, timingSafeEqual } from 'node:crypto';

const STRIPE_API = 'https://api.stripe.com';
const WEBHOOK_TOLERANCE_SEC = 300;

let transportOverride = null;

export function stripeSecretKey() {
  return String(process.env.STRIPE_SECRET_KEY || '').trim();
}

export function stripeWebhookSecret() {
  return String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
}

export function stripePriceId() {
  return String(process.env.STRIPE_PRICE_ID || '').trim();
}

export function stripeCheckoutConfigured() {
  return Boolean(stripeSecretKey() && stripePriceId());
}

export function stripeWebhookConfigured() {
  return Boolean(stripeSecretKey() && stripeWebhookSecret());
}

export function setStripeTransport(fn) {
  transportOverride = typeof fn === 'function' ? fn : null;
}

export function resetStripeTransport() {
  transportOverride = null;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function encodeForm(value, prefix, out) {
  if (value == null) return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => encodeForm(item, `${prefix}[${i}]`, out));
    return;
  }
  if (typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      const next = prefix ? `${prefix}[${key}]` : key;
      encodeForm(nested, next, out);
    }
    return;
  }
  out.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(value))}`);
}

export function formBody(params) {
  const out = [];
  encodeForm(params || {}, '', out);
  return out.join('&');
}

async function defaultTransport(method, path, params) {
  const secret = stripeSecretKey();
  if (!secret) throw httpError(503, 'Paid sign-up is not available on this deployment yet. You can still try the demo.');
  const headers = {
    Authorization: `Bearer ${secret}`,
    Accept: 'application/json'
  };
  let url = `${STRIPE_API}${path}`;
  const init = { method, headers };
  if (method === 'GET' || method === 'DELETE') {
    if (params && Object.keys(params).length) {
      url += `?${formBody(params)}`;
    }
  } else {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    init.body = formBody(params);
  }
  const res = await fetch(url, init);
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: { message: 'Stripe returned an unreadable response.' } }; }
  if (!res.ok) {
    const message = data && data.error && data.error.message
      ? 'Could not reach Stripe. Try again in a few minutes.'
      : 'Could not reach Stripe. Try again in a few minutes.';
    const err = httpError(502, message);
    err.stripeStatus = res.status;
    throw err;
  }
  return data;
}

export async function stripeRequest(method, path, params) {
  const transport = transportOverride || defaultTransport;
  return transport(method, path, params);
}

export async function createCheckoutSession(params) {
  return stripeRequest('POST', '/v1/checkout/sessions', params);
}

export async function retrieveCheckoutSession(sessionId) {
  return stripeRequest('GET', `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`);
}

export async function retrieveSubscription(subscriptionId) {
  return stripeRequest('GET', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`);
}

export async function createPortalSession(params) {
  return stripeRequest('POST', '/v1/billing_portal/sessions', params);
}

function parseSignatureHeader(header) {
  const timestamp = [];
  const signatures = [];
  String(header || '').split(',').forEach((part) => {
    const i = part.indexOf('=');
    if (i === -1) return;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (key === 't') timestamp.push(value);
    if (key === 'v1') signatures.push(value);
  });
  return { timestamp: timestamp[0] || '', signatures };
}

function safeEqualHex(a, b) {
  try {
    const left = Buffer.from(String(a), 'hex');
    const right = Buffer.from(String(b), 'hex');
    if (!left.length || left.length !== right.length) return false;
    return timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

export function signWebhookPayload(payload, secret, timestamp = Math.floor(Date.now() / 1000)) {
  const body = Buffer.isBuffer(payload) ? payload.toString('utf8') : String(payload);
  const signed = `${timestamp}.${body}`;
  const v1 = createHmac('sha256', secret).update(signed, 'utf8').digest('hex');
  return `t=${timestamp},v1=${v1}`;
}

export function constructWebhookEvent(rawBody, signatureHeader, secret = stripeWebhookSecret()) {
  if (!secret) throw httpError(503, 'Stripe webhooks are not configured on this deployment.');
  const payload = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const { timestamp, signatures } = parseSignatureHeader(signatureHeader);
  if (!timestamp || !signatures.length) throw httpError(400, 'Missing Stripe signature.');
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > WEBHOOK_TOLERANCE_SEC) {
    throw httpError(400, 'Stripe signature timestamp is too old.');
  }
  const expected = createHmac('sha256', secret).update(`${timestamp}.${payload}`, 'utf8').digest('hex');
  const matched = signatures.some((sig) => safeEqualHex(sig, expected));
  if (!matched) throw httpError(400, 'Stripe signature is invalid.');
  try {
    return JSON.parse(payload);
  } catch {
    throw httpError(400, 'Stripe webhook payload is invalid.');
  }
}
