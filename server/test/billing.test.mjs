import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, resetData, resetRateLimits } from '../index.mjs';
import { createOwnerAccount } from './account.mjs';
import { resetStripeTransport, setStripeTransport, signWebhookPayload } from '../stripe.mjs';
import { DEMO_ORG_ID } from '../demo.mjs';

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret-0123456789';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://ubuntu:barnyard@127.0.0.1:5432/barnyard_test';
process.env.DEMO_ACCESS_CODE = process.env.DEMO_ACCESS_CODE || 'unit-test-demo-access-1';

const WEBHOOK_SECRET = 'whsec_test_billing_secret';
const sessions = new Map();
let sessionSeq = 0;
let subscriptionStatus = 'active';

function mockStripe() {
  setStripeTransport(async (method, path, params) => {
    if (method === 'POST' && path === '/v1/checkout/sessions') {
      sessionSeq += 1;
      const id = `cs_test_${sessionSeq}`;
      const session = {
        id,
        url: `https://checkout.stripe.test/${id}`,
        payment_status: 'unpaid',
        status: 'open',
        customer: `cus_test_${sessionSeq}`,
        subscription: `sub_test_${sessionSeq}`,
        client_reference_id: params.client_reference_id,
        metadata: params.metadata || {},
        customer_email: params.customer_email || null
      };
      sessions.set(id, session);
      return session;
    }
    if (method === 'GET' && path.startsWith('/v1/checkout/sessions/')) {
      const id = decodeURIComponent(path.slice('/v1/checkout/sessions/'.length));
      const session = sessions.get(id);
      if (!session) {
        const err = new Error('No such checkout session');
        err.status = 502;
        throw err;
      }
      return session;
    }
    if (method === 'GET' && path.startsWith('/v1/subscriptions/')) {
      const id = decodeURIComponent(path.slice('/v1/subscriptions/'.length));
      return {
        id,
        status: subscriptionStatus,
        customer: id.replace('sub_', 'cus_'),
        current_period_end: Math.floor(Date.now() / 1000) + 86400 * 365,
        cancel_at_period_end: false,
        items: { data: [{ price: { id: process.env.STRIPE_PRICE_ID } }] }
      };
    }
    if (method === 'POST' && path === '/v1/billing_portal/sessions') {
      return { id: 'bps_test_1', url: 'https://billing.stripe.test/session' };
    }
    throw new Error(`unexpected Stripe call ${method} ${path}`);
  });
}

let app;

before(async () => {
  app = await createApp({
    host: '127.0.0.1',
    port: 0,
    databaseUrl: process.env.DATABASE_URL,
    connectAttempts: 5
  });
});

after(async () => {
  resetStripeTransport();
  if (app) await app.close();
});

function jar() {
  return { cookie: '' };
}

function takeCookie(res, cookieJar) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const raw = list.length ? list : [];
  if (!raw.length && res.headers.get('set-cookie')) raw.push(res.headers.get('set-cookie'));
  for (const cookie of raw) {
    const pair = cookie.split(';')[0];
    if (pair.startsWith('ba_session=')) cookieJar.cookie = pair;
  }
}

async function req(method, path, { body, cookieJar, headers, raw } = {}) {
  const res = await fetch(app.url + path, {
    method,
    headers: {
      ...(body !== undefined && raw === undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(method !== 'GET' && method !== 'HEAD' && path !== '/api/billing/webhook' ? { 'X-Barnyard': '1' } : {}),
      ...(method !== 'GET' && method !== 'HEAD' && path !== '/api/billing/webhook'
        ? { Origin: new URL(app.url).origin }
        : {}),
      ...(cookieJar && cookieJar.cookie ? { Cookie: cookieJar.cookie } : {}),
      ...(headers || {})
    },
    body: raw !== undefined ? raw : (body !== undefined ? JSON.stringify(body) : undefined)
  });
  if (cookieJar) takeCookie(res, cookieJar);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, data };
}

async function postWebhook(event) {
  const payload = JSON.stringify(event);
  return req('POST', '/api/billing/webhook', {
    raw: payload,
    headers: {
      'Content-Type': 'application/json',
      'stripe-signature': signWebhookPayload(payload, WEBHOOK_SECRET)
    }
  });
}

describe('billing', { concurrency: false }, () => {
  test('app stays up and paid signup is friendly when Stripe is unset', async () => {
    await resetData(app.pool);
    resetRateLimits();
    const saved = {
      key: process.env.STRIPE_SECRET_KEY,
      webhook: process.env.STRIPE_WEBHOOK_SECRET,
      price: process.env.STRIPE_PRICE_ID
    };
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.STRIPE_PRICE_ID;
    try {
      const health = await req('GET', '/health');
      assert.equal(health.status, 200);
      const cfg = await req('GET', '/api/billing/config');
      assert.equal(cfg.status, 200);
      assert.equal(cfg.data.checkoutEnabled, false);
      const checkout = await req('POST', '/api/billing/checkout', {
        body: {
          name: 'Ada Owner',
          email: 'nopay@example.com',
          password: 'fair-week-1',
          orgName: 'No Stripe Fair'
        }
      });
      assert.equal(checkout.status, 503);
      assert.match(checkout.data.error, /demo/i);

      const demoJar = jar();
      const demo = await req('POST', '/api/auth/demo', {
        cookieJar: demoJar,
        body: { code: process.env.DEMO_ACCESS_CODE }
      });
      assert.equal(demo.status, 200);
      assert.equal(demo.data.user.org.id, DEMO_ORG_ID);
      const sales = await req('GET', '/api/sales', { cookieJar: demoJar });
      assert.equal(sales.status, 200);
    } finally {
      if (saved.key) process.env.STRIPE_SECRET_KEY = saved.key;
      if (saved.webhook) process.env.STRIPE_WEBHOOK_SECRET = saved.webhook;
      if (saved.price) process.env.STRIPE_PRICE_ID = saved.price;
    }
  });

  test('checkout, complete, portal, gating, and webhooks', async () => {
    await resetData(app.pool);
    resetRateLimits();
    process.env.STRIPE_SECRET_KEY = 'sk_test_billing';
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.STRIPE_PRICE_ID = 'price_annual_49';
    process.env.PUBLIC_APP_URL = app.url;
    mockStripe();
    subscriptionStatus = 'active';

    const cfg = await req('GET', '/api/billing/config');
    assert.equal(cfg.data.checkoutEnabled, true);

    const checkout = await req('POST', '/api/billing/checkout', {
      body: {
        name: 'Paid Owner',
        email: 'paid-owner@example.com',
        password: 'fair-week-1',
        orgName: 'Paid Fair'
      }
    });
    assert.equal(checkout.status, 200);
    assert.match(checkout.data.checkoutUrl, /checkout\.stripe\.test/);
    const sessionId = checkout.data.sessionId;
    assert.ok(sessionId);

    const unpaidLogin = jar();
    const missing = await req('POST', '/api/auth/login', {
      cookieJar: unpaidLogin,
      body: { email: 'paid-owner@example.com', password: 'fair-week-1' }
    });
    assert.equal(missing.status, 401);

    sessions.get(sessionId).payment_status = 'paid';
    sessions.get(sessionId).status = 'complete';

    const completeJar = jar();
    const completed = await req('POST', '/api/billing/complete', {
      cookieJar: completeJar,
      body: { sessionId }
    });
    assert.equal(completed.status, 200);
    assert.equal(completed.data.user.email, 'paid-owner@example.com');
    assert.equal(completed.data.user.billing.access, true);
    assert.equal(completed.data.user.billing.status, 'active');

    const sales = await req('GET', '/api/sales', { cookieJar: completeJar });
    assert.equal(sales.status, 200);

    const portal = await req('POST', '/api/billing/portal', { cookieJar: completeJar, body: {} });
    assert.equal(portal.status, 200);
    assert.equal(portal.data.portalUrl, 'https://billing.stripe.test/session');

    const webhookCheckout = await postWebhook({
      id: 'evt_checkout_1',
      type: 'checkout.session.completed',
      data: { object: sessions.get(sessionId) }
    });
    assert.equal(webhookCheckout.status, 200);
    const duplicate = await postWebhook({
      id: 'evt_checkout_1',
      type: 'checkout.session.completed',
      data: { object: sessions.get(sessionId) }
    });
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.data.duplicate, true);

    const badSig = await req('POST', '/api/billing/webhook', {
      raw: JSON.stringify({ id: 'evt_bad', type: 'ping', data: { object: {} } }),
      headers: { 'Content-Type': 'application/json', 'stripe-signature': 't=1,v1=deadbeef' }
    });
    assert.equal(badSig.status, 400);

    const org = await app.pool.query(
      'SELECT id, stripe_customer_id, stripe_subscription_id FROM organizations WHERE stripe_customer_id = $1',
      [sessions.get(sessionId).customer]
    );
    assert.equal(org.rowCount, 1);

    subscriptionStatus = 'past_due';
    const failed = await postWebhook({
      id: 'evt_fail_1',
      type: 'invoice.payment_failed',
      data: {
        object: {
          customer: org.rows[0].stripe_customer_id,
          subscription: org.rows[0].stripe_subscription_id
        }
      }
    });
    assert.equal(failed.status, 200);
    const pastDue = await req('GET', '/api/auth/me', { cookieJar: completeJar });
    assert.equal(pastDue.data.user.billing.status, 'past_due');
    assert.equal(pastDue.data.user.billing.access, true);

    const canceled = await postWebhook({
      id: 'evt_cancel_1',
      type: 'customer.subscription.deleted',
      data: {
        object: {
          id: org.rows[0].stripe_subscription_id,
          customer: org.rows[0].stripe_customer_id,
          status: 'canceled',
          cancel_at_period_end: false
        }
      }
    });
    assert.equal(canceled.status, 200);
    const gated = await req('GET', '/api/sales', { cookieJar: completeJar });
    assert.equal(gated.status, 402);
    const me = await req('GET', '/api/auth/me', { cookieJar: completeJar });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.billing.access, false);

    const unpaid = await createOwnerAccount(app.pool, {
      email: 'unpaid@example.com',
      billingStatus: 'unpaid',
      orgName: 'Unpaid Fair'
    });
    const unpaidJar = jar();
    const unpaidSigned = await req('POST', '/api/auth/login', {
      cookieJar: unpaidJar,
      body: { email: unpaid.email, password: unpaid.password }
    });
    assert.equal(unpaidSigned.status, 200);
    assert.equal(unpaidSigned.data.user.billing.access, false);
    const blocked = await req('GET', '/api/sales', { cookieJar: unpaidJar });
    assert.equal(blocked.status, 402);

    const renew = await req('POST', '/api/billing/checkout', { cookieJar: unpaidJar, body: {} });
    assert.equal(renew.status, 200);
    assert.match(renew.data.checkoutUrl, /checkout\.stripe\.test/);
  });
});
