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
