import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../index.mjs';

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret-0123456789';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://ubuntu:barnyard@127.0.0.1:5432/barnyard_test';

let app;

before(async () => {
  app = await createApp({ host: '127.0.0.1', port: 0, databaseUrl: process.env.DATABASE_URL, connectAttempts: 5 });
});

after(async () => {
  if (app) await app.close();
});

test('locale bundle and home page wiring', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const i18n = fs.readFileSync(path.join(rootDir, 'public', 'i18n.js'), 'utf8');
  assert.match(html, /src="\/i18n.js"/);
  assert.match(html, /data-lang-set="es"/);
  assert.match(i18n, /BarnyardI18n/);
  assert.match(i18n, /'auth.signIn'/);
  assert.match(i18n, /'auth.signIn': 'Iniciar sesión'/);
  assert.match(i18n, /translateApiError/);
  assert.match(i18n, /'dlg\.newEvent\.title'/);
  const appJs = fs.readFileSync(path.join(rootDir, 'public', 'app.js'), 'utf8');
  assert.match(appJs, /function localizeErr/);
  assert.match(appJs, /t\('dlg\.newEvent\.title'\)/);
  assert.match(appJs, /t\('empty\.noLots'\)/);
});

function countH2(html) {
  return (html.match(/<h2>/g) || []).length;
}

test('spanish legal pages match english section count', () => {
  const enPrivacy = fs.readFileSync(path.join(rootDir, 'privacy.html'), 'utf8');
  const esPrivacy = fs.readFileSync(path.join(rootDir, 'privacidad.html'), 'utf8');
  const enTerms = fs.readFileSync(path.join(rootDir, 'terms.html'), 'utf8');
  const esTerms = fs.readFileSync(path.join(rootDir, 'terminos.html'), 'utf8');
  assert.equal(countH2(esPrivacy), countH2(enPrivacy), 'privacidad h2 count');
  assert.equal(countH2(esTerms), countH2(enTerms), 'terminos h2 count');
  assert.match(esPrivacy, /Integenium LLC/);
  assert.match(esPrivacy, /10 de diciembre de 2026/);
  assert.match(esPrivacy, /TODO: pendiente de Hamby/);
  assert.match(esPrivacy, /contraseña protegida con hash/);
  assert.match(esTerms, /\$49 al año/);
  assert.match(esTerms, /Stripe Checkout/);
  assert.match(esTerms, /TODO: pendiente de Hamby/);
  assert.doesNotMatch(esTerms, /TÉRMINOS DE PRECIOS — TODO/);
  assert.match(esPrivacy, /rel="icon"/);
  assert.doesNotMatch(esPrivacy, /Google Fonts/i);
  assert.doesNotMatch(enPrivacy, /Google Fonts/i);
  assert.doesNotMatch(esPrivacy, /What this app is/);
});

test('index placeholders use i18n keys', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const i18n = fs.readFileSync(path.join(rootDir, 'public', 'i18n.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(rootDir, 'public', 'app.js'), 'utf8');
  assert.match(html, /data-i18n="billing\.priceNote"/);
  assert.match(i18n, /'billing\.manage'/);
  assert.match(i18n, /'billing\.manage': 'Administrar suscripción'/);
  assert.match(html, /data-i18n="auth\.tryDemo"/);
  assert.match(html, /data-i18n-placeholder="auth\.orgPh"/);
  assert.match(html, /data-i18n-placeholder="lot\.speciesPh"/);
  assert.match(html, /data-i18n-placeholder="lot\.clubPh"/);
  assert.match(html, /data-i18n-placeholder="lot\.weightPh"/);
  assert.match(html, /data-i18n-placeholder="lot\.descriptionPh"/);
  assert.doesNotMatch(html, /placeholder="rabbit, hen, goat/);
  assert.doesNotMatch(html, /placeholder="Wilkes County 4-H"/);
  assert.match(i18n, /'auth\.tryDemo'/);
  assert.match(i18n, /'lot\.speciesPh': 'conejo, gallina, cabra/);
  assert.match(appJs, /function refreshSyncPill/);
  assert.match(html, /data-i18n-aria="aria\.account"/);
  assert.match(html, /data-i18n-aria="aria\.totals"/);
  assert.match(html, /data-i18n-aria="aria\.saleSections"/);
  assert.match(html, /data-i18n-aria="aria\.sections"/);
  assert.match(html, /data-i18n-aria="aria\.legal"/);
  assert.match(i18n, /'csv\.lot'/);
  assert.match(appJs, /t\('csv\.lot'\)/);
});

test('access page is localized', () => {
  const access = fs.readFileSync(path.join(rootDir, 'access.html'), 'utf8');
  assert.match(access, /src="\/i18n\.js"/);
  assert.match(access, /data-i18n="access\.pageTitle"/);
  assert.match(access, /<main[^>]*id="main-content"/);
  assert.match(access, /data-lang-set="es"/);
  assert.match(access, /rel="icon"/);
});

function metaContent(html, selectorFn) {
  const tags = html.match(/<meta\s[^>]*>/gi) || [];
  for (const tag of tags) {
    if (!selectorFn(tag)) continue;
    const m = tag.match(/(?:^|\s)content="([^"]*)"/i);
    if (m) return m[1].trim();
  }
  return '';
}

test('public pages ship real meta descriptions in raw HTML', async () => {
  const paths = ['/', '/access', '/privacy', '/terms', '/privacidad', '/terminos'];
  for (const p of paths) {
    const res = await fetch(app.url + p);
    assert.equal(res.status, 200, p);
    const html = await res.text();
    const desc = metaContent(html, (tag) => /name="description"/i.test(tag));
    const ogDesc = metaContent(html, (tag) => /property="og:description"/i.test(tag));
    const ogTitle = metaContent(html, (tag) => /property="og:title"/i.test(tag));
    assert.ok(desc.length >= 100, `${p} meta description too short (${desc.length})`);
    assert.ok(desc.length <= 165, `${p} meta description too long (${desc.length})`);
    assert.doesNotMatch(desc, /^meta\./, `${p} meta description must not be an i18n key`);
    assert.ok(ogDesc.length >= 100, `${p} og:description missing or short`);
    assert.doesNotMatch(ogDesc, /^meta\./, `${p} og:description must not be an i18n key`);
    assert.ok(ogTitle.length >= 3, `${p} og:title missing`);
    assert.doesNotMatch(ogTitle, /^meta\.|^app\.|^access\./, `${p} og:title must not be an i18n key`);
    assert.doesNotMatch(html, /data-i18n-content=/, `${p} should use data-i18n-meta only`);
  }
  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.match(indexHtml, /data-i18n-meta="meta\.description\.home"/);
  const i18n = fs.readFileSync(path.join(rootDir, 'public', 'i18n.js'), 'utf8');
  assert.match(i18n, /'meta\.description\.home'/);
  assert.match(i18n, /meta\[data-i18n-meta\]/);
});

test('spanish legal pages are public', async () => {
  const privacy = await fetch(app.url + '/privacidad');
  assert.equal(privacy.status, 200);
  const body = await privacy.text();
  assert.match(body, /lang="es"/);
  assert.match(body, /Política de privacidad/);

  const terms = await fetch(app.url + '/terminos');
  assert.equal(terms.status, 200);
  const termsBody = await terms.text();
  assert.match(termsBody, /Términos de servicio/);

  const js = await fetch(app.url + '/i18n.js');
  assert.equal(js.status, 200);
  const fav = await fetch(app.url + '/favicon.ico', { method: 'HEAD' });
  assert.equal(fav.status, 200);
});