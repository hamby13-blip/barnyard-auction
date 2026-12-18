# Barnyard Auction

Sale clerking for youth and county-fair small-animal auctions. Clerks record lots entered and sold, gross sales, average price, and exhibitor payouts. It is aimed at 4-H, FFA, and county fair sales.

Live app: https://barnyard-web-production.up.railway.app

The clerking screens are in English and Spanish. Privacy and terms are served in English at `/privacy` and `/terms`, and in Spanish at `/privacidad` and `/terminos`.

## Run locally

Requires Node.js 20 or newer (`engines.node` is `>=20`) and Postgres. The server reads `DATABASE_URL` and will not start without it. Schema migrations run on startup.

```bash
npm install
npm start
```

`npm start` runs `node server/index.mjs`. The process listens on `PORT` when that variable is set, and on port 8080 otherwise.

Copy `.env.example` if you want a local checklist of environment variables. The server reads the process environment; it does not load `.env` by itself.

## Paid sign-up (Stripe)

New organization accounts use Stripe Checkout in subscription mode for a **$49/year** annual subscription. Demo access at `/access` stays free and does not need Stripe.

The app starts even when Stripe is not configured. In that case paid sign-up shows a clear message, and demo mode keeps working.

Set these on the Railway web service (or in the local environment):

| Variable | Required for paid sign-up | Purpose |
|---|---|---|
| `STRIPE_SECRET_KEY` | Yes | Stripe secret key (`sk_live_…` or `sk_test_…`) |
| `STRIPE_WEBHOOK_SECRET` | Yes | Signing secret for the webhook endpoint (`whsec_…`) |
| `STRIPE_PRICE_ID` | Yes | Stripe Price ID for the annual subscription. Change this later to adjust pricing without a code change. |
| `PUBLIC_APP_URL` or `APP_BASE_URL` | Optional | Public origin used for Checkout success/cancel URLs, for example `https://barnyard-web-production.up.railway.app`. If unset, the app uses `RAILWAY_PUBLIC_DOMAIN` or the request host. |

Create a recurring yearly Price in Stripe for $49 USD and put that Price ID in `STRIPE_PRICE_ID`.

Add a webhook endpoint in the Stripe Dashboard:

- URL: `https://<your-domain>/api/billing/webhook`
- Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`

The organization owner can open **Manage subscription** to reach the Stripe Billing Portal (enable the portal in Stripe Dashboard → Settings → Billing → Customer portal).
