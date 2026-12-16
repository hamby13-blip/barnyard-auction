# Barnyard Auction

Sale clerking for youth and county-fair small-animal auctions. Clerks enter lots, mark them sold, and track gross sales, average price, and exhibitor payouts. It is aimed at 4-H, FFA, and county fair sales.

Live app: https://barnyard-web-production.up.railway.app

The sale screen can be switched between English and Spanish. Privacy and terms are published in both languages: `/privacy` and `/terms` in English, `/privacidad` and `/terminos` in Spanish.

## Run locally

Requires [Node.js](https://nodejs.org/) 20 or newer and a Postgres database.

```bash
npm install
```

Set `DATABASE_URL` to your Postgres connection string. The server reads that variable, connects to Postgres, and applies the SQL migrations on startup.

```bash
npm start
```

`npm start` runs `node server/index.mjs`. The app listens on port 8080, or on `PORT` when that variable is set.
