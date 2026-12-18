import { hashPassword } from '../auth.mjs';

export async function createOwnerAccount(pool, extra = {}) {
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const name = extra.name || 'Ada Owner';
  const email = extra.email || `ada-${stamp}@example.com`;
  const password = extra.password || 'fair-week-1';
  const orgName = extra.orgName || 'Wilkes County 4-H';
  const billingStatus = extra.billingStatus || 'legacy';
  const passwordHash = await hashPassword(password);
  const org = await pool.query(
    `INSERT INTO organizations (
       name, billing_status, stripe_customer_id, stripe_subscription_id, billing_price_id
     ) VALUES ($1, $2, $3, $4, $5)
     RETURNING id, name`,
    [
      orgName,
      billingStatus,
      extra.customerId || null,
      extra.subscriptionId || null,
      extra.priceId || null
    ]
  );
  const user = await pool.query(
    `INSERT INTO users (org_id, email, name, password_hash, role)
     VALUES ($1, $2, $3, $4, 'owner')
     RETURNING id`,
    [org.rows[0].id, email, name, passwordHash]
  );
  return {
    id: user.rows[0].id,
    email,
    password,
    name,
    orgName,
    orgId: org.rows[0].id
  };
}
