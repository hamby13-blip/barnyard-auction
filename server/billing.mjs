import { hashPassword } from './auth.mjs';
import { DEMO_ORG_ID } from './demo.mjs';
import {
  createCheckoutSession,
  createPortalSession,
  retrieveCheckoutSession,
  retrieveSubscription,
  stripeCheckoutConfigured,
  stripePriceId
} from './stripe.mjs';

export const PAID_ACCESS_STATUSES = new Set(['active', 'trialing', 'past_due', 'legacy', 'demo']);

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export function billingPublic(row) {
  const demo = row.org_id === DEMO_ORG_ID || row.billing_status === 'demo';
  const status = demo ? 'demo' : (row.billing_status || 'unpaid');
  const access = demo || PAID_ACCESS_STATUSES.has(status);
  return {
    status,
    access,
    demo,
    currentPeriodEnd: row.billing_current_period_end
      ? new Date(row.billing_current_period_end).toISOString()
      : null,
    cancelAtPeriodEnd: !!row.billing_cancel_at_period_end,
    canManage: !demo && row.role === 'owner' && !!row.stripe_customer_id,
    checkoutEnabled: stripeCheckoutConfigured()
  };
}

export function orgHasPaidAccess(row) {
  return billingPublic(row).access;
}

export function requirePaidAccess(row) {
  if (!orgHasPaidAccess(row)) {
    throw httpError(402, 'An active annual subscription is required to use this organization.');
  }
}

export function appBaseUrl(req) {
  const configured = String(
    process.env.PUBLIC_APP_URL || process.env.APP_BASE_URL || process.env.APP_URL || ''
  ).trim();
  if (configured) {
    try { return new URL(configured).origin; } catch { /* fall through */ }
  }
  if (process.env.RAILWAY_PUBLIC_DOMAIN) {
    return `https://${String(process.env.RAILWAY_PUBLIC_DOMAIN).replace(/\/$/, '')}`;
  }
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
  const protoHeader = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = protoHeader || (process.env.NODE_ENV === 'production' || process.env.RAILWAY_ENVIRONMENT ? 'https' : 'http');
  return `${proto}://${host}`;
}

function periodEndFromSubscription(subscription) {
  const unix = subscription && (subscription.current_period_end || subscription.currentPeriodEnd);
  if (!unix) return null;
  return new Date(Number(unix) * 1000);
}

function mapStripeStatus(status) {
  const value = String(status || '').trim();
  if (value === 'unpaid') return 'unpaid_invoice';
  if ([
    'incomplete', 'incomplete_expired', 'trialing', 'active',
    'past_due', 'canceled', 'paused'
  ].includes(value)) return value;
  return 'unpaid';
}

async function loadSubscription(subscriptionId) {
  if (!subscriptionId) return null;
  try {
    return await retrieveSubscription(subscriptionId);
  } catch {
    return null;
  }
}

export async function applySubscriptionToOrg(pool, orgId, subscription, extras = {}) {
  const status = mapStripeStatus(subscription && subscription.status);
  const customerId = extras.customerId
    || (subscription && (typeof subscription.customer === 'string' ? subscription.customer : subscription.customer && subscription.customer.id))
    || null;
  const subscriptionId = (subscription && subscription.id) || extras.subscriptionId || null;
  const priceId = extras.priceId
    || (subscription && subscription.items && subscription.items.data && subscription.items.data[0]
      && subscription.items.data[0].price && subscription.items.data[0].price.id)
    || stripePriceId()
    || null;
  await pool.query(
    `UPDATE organizations
     SET stripe_customer_id = COALESCE($2, stripe_customer_id),
         stripe_subscription_id = COALESCE($3, stripe_subscription_id),
         billing_status = $4,
         billing_price_id = COALESCE($5, billing_price_id),
         billing_current_period_end = COALESCE($6, billing_current_period_end),
         billing_cancel_at_period_end = $7
     WHERE id = $1`,
    [
      orgId,
      customerId,
      subscriptionId,
      status,
      priceId,
      periodEndFromSubscription(subscription),
      !!(subscription && subscription.cancel_at_period_end)
    ]
  );
}

async function findOrgByStripe(pool, { customerId, subscriptionId }) {
  if (subscriptionId) {
    const bySub = await pool.query(
      'SELECT id FROM organizations WHERE stripe_subscription_id = $1',
      [subscriptionId]
    );
    if (bySub.rowCount) return bySub.rows[0].id;
  }
  if (customerId) {
    const byCustomer = await pool.query(
      'SELECT id FROM organizations WHERE stripe_customer_id = $1',
      [customerId]
    );
    if (byCustomer.rowCount) return byCustomer.rows[0].id;
  }
  return null;
}

async function pendingBySession(pool, sessionId) {
  const found = await pool.query(
    `SELECT * FROM pending_signups WHERE stripe_checkout_session_id = $1`,
    [sessionId]
  );
  return found.rows[0] || null;
}

async function pendingById(pool, id) {
  if (!id) return null;
  const found = await pool.query('SELECT * FROM pending_signups WHERE id = $1', [id]);
  return found.rows[0] || null;
}

export async function provisionPaidSignup(pool, session) {
  const sessionId = session && session.id;
  if (!sessionId) throw httpError(400, 'Checkout session is missing.');
  const paid = session.payment_status === 'paid' || session.status === 'complete';
  if (!paid) throw httpError(402, 'Payment is not complete yet.');

  const pending = (await pendingBySession(pool, sessionId))
    || (await pendingById(pool, session.client_reference_id || (session.metadata && session.metadata.pending_signup_id)));

  const customerId = typeof session.customer === 'string' ? session.customer : (session.customer && session.customer.id);
  const subscriptionId = typeof session.subscription === 'string'
    ? session.subscription
    : (session.subscription && session.subscription.id);
  const subscription = await loadSubscription(subscriptionId) || {
    id: subscriptionId,
    status: 'active',
    customer: customerId,
    cancel_at_period_end: false
  };

  if (pending && pending.completed_user_id) {
    const existing = await pool.query(
      `SELECT u.id, u.email, u.name, u.role, u.org_id, o.name AS org_name,
              o.billing_status, o.stripe_customer_id, o.stripe_subscription_id,
              o.billing_current_period_end, o.billing_cancel_at_period_end
       FROM users u JOIN organizations o ON o.id = u.org_id
       WHERE u.id = $1`,
      [pending.completed_user_id]
    );
    if (existing.rowCount) {
      await applySubscriptionToOrg(pool, existing.rows[0].org_id, subscription, { customerId, subscriptionId });
      return existing.rows[0];
    }
  }

  const renewalOrgId = session.metadata && session.metadata.org_id;
  if (renewalOrgId) {
    await applySubscriptionToOrg(pool, renewalOrgId, subscription, { customerId, subscriptionId });
    const owner = await pool.query(
      `SELECT u.id, u.email, u.name, u.role, u.org_id, o.name AS org_name,
              o.billing_status, o.stripe_customer_id, o.stripe_subscription_id,
              o.billing_current_period_end, o.billing_cancel_at_period_end
       FROM users u JOIN organizations o ON o.id = u.org_id
       WHERE o.id = $1 AND u.role = 'owner'
       ORDER BY u.created_at ASC LIMIT 1`,
      [renewalOrgId]
    );
    return owner.rows[0] || null;
  }

  if (!pending) {
    const orgId = await findOrgByStripe(pool, { customerId, subscriptionId });
    if (orgId) {
      await applySubscriptionToOrg(pool, orgId, subscription, { customerId, subscriptionId });
      const owner = await pool.query(
        `SELECT u.id, u.email, u.name, u.role, u.org_id, o.name AS org_name,
                o.billing_status, o.stripe_customer_id, o.stripe_subscription_id,
                o.billing_current_period_end, o.billing_cancel_at_period_end
         FROM users u JOIN organizations o ON o.id = u.org_id
         WHERE o.id = $1 AND u.role = 'owner'
         ORDER BY u.created_at ASC LIMIT 1`,
        [orgId]
      );
      return owner.rows[0] || null;
    }
    throw httpError(400, 'This checkout session is not linked to a sign-up.');
  }

  if (pending.expires_at && new Date(pending.expires_at).getTime() < Date.now() && !pending.completed_at) {
    throw httpError(400, 'This sign-up expired. Start again from Create account.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const taken = await client.query('SELECT id FROM users WHERE email = $1', [pending.email]);
    if (taken.rowCount) {
      await client.query('ROLLBACK');
      throw httpError(409, 'That email already has an account.');
    }
    const org = await client.query(
      `INSERT INTO organizations (
         name, stripe_customer_id, stripe_subscription_id, billing_status, billing_price_id,
         billing_current_period_end, billing_cancel_at_period_end
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, name`,
      [
        pending.org_name,
        customerId,
        subscriptionId,
        mapStripeStatus(subscription.status || 'active'),
        stripePriceId() || null,
        periodEndFromSubscription(subscription),
        !!subscription.cancel_at_period_end
      ]
    );
    const user = await client.query(
      `INSERT INTO users (org_id, email, name, password_hash, role)
       VALUES ($1, $2, $3, $4, 'owner')
       RETURNING id`,
      [org.rows[0].id, pending.email, pending.name, pending.password_hash]
    );
    await client.query(
      `UPDATE pending_signups
       SET completed_at = now(), completed_user_id = $2, stripe_checkout_session_id = COALESCE(stripe_checkout_session_id, $3)
       WHERE id = $1`,
      [pending.id, user.rows[0].id, sessionId]
    );
    await client.query('COMMIT');
    const row = await pool.query(
      `SELECT u.id, u.email, u.name, u.role, u.org_id, o.name AS org_name,
              o.billing_status, o.stripe_customer_id, o.stripe_subscription_id,
              o.billing_current_period_end, o.billing_cancel_at_period_end
       FROM users u JOIN organizations o ON o.id = u.org_id
       WHERE u.id = $1`,
      [user.rows[0].id]
    );
    return row.rows[0];
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    if (err.code === '23505') throw httpError(409, 'That email already has an account.');
    throw err;
  } finally {
    client.release();
  }
}

export async function startSignupCheckout(pool, req, fields) {
  const existing = await pool.query('SELECT 1 FROM users WHERE email = $1', [fields.email]);
  if (existing.rowCount) throw httpError(409, 'That email already has an account.');
  if (!stripeCheckoutConfigured()) {
    throw httpError(503, 'Paid sign-up is not available on this deployment yet. You can still try the demo.');
  }

  await pool.query('DELETE FROM pending_signups WHERE expires_at < now() AND completed_at IS NULL');
  const passwordHash = await hashPassword(fields.password);
  const pending = await pool.query(
    `INSERT INTO pending_signups (email, name, password_hash, org_name, expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '24 hours')
     RETURNING id`,
    [fields.email, fields.name, passwordHash, fields.orgName]
  );
  const pendingId = pending.rows[0].id;
  const base = appBaseUrl(req);
  const session = await createCheckoutSession({
    mode: 'subscription',
    success_url: `${base}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/?checkout=cancel`,
    customer_email: fields.email,
    client_reference_id: pendingId,
    line_items: [{ price: stripePriceId(), quantity: 1 }],
    metadata: {
      pending_signup_id: pendingId,
      org_name: fields.orgName
    },
    subscription_data: {
      metadata: { pending_signup_id: pendingId }
    }
  });
  if (!session || !session.url) throw httpError(502, 'Could not start Stripe Checkout. Try again in a few minutes.');
  await pool.query(
    'UPDATE pending_signups SET stripe_checkout_session_id = $2 WHERE id = $1',
    [pendingId, session.id]
  );
  return { checkoutUrl: session.url, sessionId: session.id };
}

export async function startRenewalCheckout(pool, req, user) {
  if (!stripeCheckoutConfigured()) {
    throw httpError(503, 'Paid sign-up is not available on this deployment yet. You can still try the demo.');
  }
  if (user.role !== 'owner') throw httpError(403, 'Only the organization owner can do that.');
  if (user.org.id === DEMO_ORG_ID) throw httpError(400, 'The demo organization does not use a paid subscription.');
  const org = await pool.query(
    `SELECT id, stripe_customer_id, billing_status FROM organizations WHERE id = $1`,
    [user.org.id]
  );
  if (!org.rowCount) throw httpError(404, 'Organization not found.');
  const base = appBaseUrl(req);
  const params = {
    mode: 'subscription',
    success_url: `${base}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/?checkout=cancel`,
    client_reference_id: user.org.id,
    line_items: [{ price: stripePriceId(), quantity: 1 }],
    metadata: { org_id: user.org.id }
  };
  if (org.rows[0].stripe_customer_id) params.customer = org.rows[0].stripe_customer_id;
  else params.customer_email = user.email;
  const session = await createCheckoutSession(params);
  if (!session || !session.url) throw httpError(502, 'Could not start Stripe Checkout. Try again in a few minutes.');
  return { checkoutUrl: session.url, sessionId: session.id };
}

export async function completeCheckoutSession(pool, sessionId) {
  if (!stripeCheckoutConfigured()) {
    throw httpError(503, 'Paid sign-up is not available on this deployment yet. You can still try the demo.');
  }
  const id = String(sessionId || '').trim();
  if (!/^cs_[A-Za-z0-9_]+$/.test(id)) throw httpError(400, 'Checkout session is missing.');
  const session = await retrieveCheckoutSession(id);
  return provisionPaidSignup(pool, session);
}

export async function startBillingPortal(pool, req, user) {
  if (!String(process.env.STRIPE_SECRET_KEY || '').trim()) {
    throw httpError(503, 'Billing management is not available on this deployment yet.');
  }
  if (user.role !== 'owner') throw httpError(403, 'Only the organization owner can do that.');
  if (user.org.id === DEMO_ORG_ID) throw httpError(400, 'The demo organization does not use a paid subscription.');
  const org = await pool.query(
    'SELECT stripe_customer_id FROM organizations WHERE id = $1',
    [user.org.id]
  );
  const customerId = org.rowCount ? org.rows[0].stripe_customer_id : null;
  if (!customerId) throw httpError(400, 'This organization does not have a Stripe billing account yet.');
  const session = await createPortalSession({
    customer: customerId,
    return_url: `${appBaseUrl(req)}/`
  });
  if (!session || !session.url) throw httpError(502, 'Could not open the billing portal. Try again in a few minutes.');
  return { portalUrl: session.url };
}

export async function handleStripeEvent(pool, event) {
  const type = event && event.type;
  const object = event && event.data && event.data.object;
  if (!type || !object) return { ignored: true };

  if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded') {
    await provisionPaidSignup(pool, object);
    return { ok: true };
  }

  if (type === 'customer.subscription.updated' || type === 'customer.subscription.created' || type === 'customer.subscription.deleted') {
    const customerId = typeof object.customer === 'string' ? object.customer : (object.customer && object.customer.id);
    const orgId = await findOrgByStripe(pool, { customerId, subscriptionId: object.id });
    if (!orgId) return { ignored: true };
    const subscription = type === 'customer.subscription.deleted'
      ? { ...object, status: 'canceled' }
      : object;
    await applySubscriptionToOrg(pool, orgId, subscription, { customerId, subscriptionId: object.id });
    return { ok: true };
  }

  if (type === 'invoice.payment_failed' || type === 'invoice.paid') {
    const subscriptionId = typeof object.subscription === 'string'
      ? object.subscription
      : (object.subscription && object.subscription.id);
    const customerId = typeof object.customer === 'string' ? object.customer : (object.customer && object.customer.id);
    const orgId = await findOrgByStripe(pool, { customerId, subscriptionId });
    if (!orgId) return { ignored: true };
    const subscription = await loadSubscription(subscriptionId);
    if (subscription) {
      await applySubscriptionToOrg(pool, orgId, subscription, { customerId, subscriptionId });
    } else if (type === 'invoice.payment_failed') {
      await pool.query(
        `UPDATE organizations SET billing_status = 'past_due' WHERE id = $1 AND billing_status NOT IN ('legacy', 'demo')`,
        [orgId]
      );
    } else {
      await pool.query(
        `UPDATE organizations SET billing_status = 'active' WHERE id = $1 AND billing_status NOT IN ('legacy', 'demo')`,
        [orgId]
      );
    }
    return { ok: true };
  }

  return { ignored: true };
}

export async function rememberStripeEvent(pool, event) {
  if (!event || !event.id) return false;
  try {
    await pool.query(
      'INSERT INTO stripe_events (id, type) VALUES ($1, $2)',
      [event.id, event.type || 'unknown']
    );
    return true;
  } catch (err) {
    if (err.code === '23505') return false;
    throw err;
  }
}
