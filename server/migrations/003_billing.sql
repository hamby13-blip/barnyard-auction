-- Paid organization billing (Stripe Checkout subscriptions).
-- Safe to re-run: columns, indexes, and tables use IF NOT EXISTS.

ALTER TABLE organizations ADD COLUMN IF NOT EXISTS stripe_customer_id text;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS stripe_subscription_id text;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS billing_status text;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS billing_price_id text;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS billing_current_period_end timestamptz;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS billing_cancel_at_period_end boolean;

UPDATE organizations
SET billing_status = 'legacy'
WHERE billing_status IS NULL;

ALTER TABLE organizations ALTER COLUMN billing_status SET DEFAULT 'unpaid';
ALTER TABLE organizations ALTER COLUMN billing_status SET NOT NULL;

UPDATE organizations
SET billing_cancel_at_period_end = false
WHERE billing_cancel_at_period_end IS NULL;

ALTER TABLE organizations ALTER COLUMN billing_cancel_at_period_end SET DEFAULT false;
ALTER TABLE organizations ALTER COLUMN billing_cancel_at_period_end SET NOT NULL;

DO $$
BEGIN
  ALTER TABLE organizations
    ADD CONSTRAINT organizations_billing_status_check
    CHECK (billing_status IN (
      'unpaid', 'incomplete', 'incomplete_expired', 'trialing', 'active',
      'past_due', 'canceled', 'unpaid_invoice', 'paused', 'legacy', 'demo'
    ));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS organizations_stripe_customer_uidx
  ON organizations (stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS organizations_stripe_subscription_uidx
  ON organizations (stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS pending_signups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  password_hash text NOT NULL,
  org_name text NOT NULL CHECK (char_length(org_name) BETWEEN 1 AND 120),
  stripe_checkout_session_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  completed_user_id uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS pending_signups_email_idx ON pending_signups (email);
CREATE INDEX IF NOT EXISTS pending_signups_expires_idx ON pending_signups (expires_at);

CREATE TABLE IF NOT EXISTS stripe_events (
  id text PRIMARY KEY,
  type text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);
