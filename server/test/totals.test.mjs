import { test } from 'node:test';
import assert from 'node:assert/strict';

/** Mirrors weighed $/lb logic in public/app.js totals(). */
function totalsWeighedAvg(ev) {
  function lotSale(l) {
    return l.price == null ? 0 : Number(l.price) || 0;
  }
  const sold = ev.lots.filter((l) => l.price != null);
  let weighedGross = 0;
  let wt = 0;
  sold.forEach((l) => {
    const w = Number(l.weight);
    if (!Number.isFinite(w) || w <= 0) return;
    weighedGross += lotSale(l);
    wt += w;
  });
  return { totalWeight: wt, avgLb: wt > 0 ? weighedGross / wt : 0 };
}

test('avg $/lb uses only gross from weighed sold lots', () => {
  const ev = {
    feePct: 0,
    lots: [
      { price: 100, weight: 10 },
      { price: 50, weight: null },
    ],
  };
  const tot = totalsWeighedAvg(ev);
  assert.equal(tot.totalWeight, 10);
  assert.equal(tot.avgLb, 10);
});

test('avg $/lb hidden when no sold lot has weight', () => {
  const ev = {
    feePct: 0,
    lots: [
      { price: 100, weight: null },
      { price: 50, weight: '' },
    ],
  };
  const tot = totalsWeighedAvg(ev);
  assert.equal(tot.totalWeight, 0);
  assert.equal(tot.avgLb, 0);
});