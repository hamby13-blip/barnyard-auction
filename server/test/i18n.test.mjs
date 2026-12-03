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
  assert.match(esPrivacy, /\[CORREO DE CONTACTO\]/);
  assert.match(esPrivacy, /\[NOMBRE DE ENTIDAD LEGAL/);
  assert.match(esTerms, /\[TÉRMINOS DE PRECIOS\]/);
  assert.match(esPrivacy, /rel="icon"/);
  assert.doesNotMatch(esPrivacy, /What this app is/);
});

test('index placeholders use i18n keys', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const i18n = fs.readFileSync(path.join(rootDir, 'public', 'i18n.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(rootDir, 'public', 'app.js'), 'utf8');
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
});

test('access page is localized', () => {
  const access = fs.readFileSync(path.join(rootDir, 'access.html'), 'utf8');
  assert.match(access, /src="\/i18n\.js"/);
  assert.match(access, /data-i18n="access\.pageTitle"/);
  assert.match(access, /<main[^>]*id="main-content"/);
  assert.match(access, /data-lang-set="es"/);
  assert.match(access, /rel="icon"/);
});

function metaDescription(html) {
  const m = html.match(/<meta\s+name="description"\s+content="([^"]*)"/i)
    || html.match(/<meta\s+name="description"[^>]*content="([^"]*)"/i);
  return m ? m[1].trim() : '';
}

test('public pages include meta descriptions', async () => {
  const paths = ['/', '/access', '/privacy', '/terms', '/privacidad', '/terminos'];
  for (const p of paths) {
    const res = await fetch(app.url + p);
    assert.equal(res.status, 200, p);
    const html = await res.text();
    const desc = metaDescription(html);
    assert.ok(desc.length >= 100, `${p} meta description too short (${desc.length})`);
    assert.ok(desc.length <= 165, `${p} meta description too long (${desc.length})`);
  }
  const i18n = fs.readFileSync(path.join(rootDir, 'public', 'i18n.js'), 'utf8');
  assert.match(i18n, /'meta\.description\.home'/);
  assert.match(i18n, /'meta\.description\.privacy'/);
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