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

test('signed-out home does not inline clerking bundle', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /src="\/merge\.js"/);
  assert.doesNotMatch(html, /src="\/app\.js"/);
  assert.match(html, /src="\/auth-boot\.js"/);
  assert.ok(html.length < 90000, 'index.html should be much smaller without inline clerking JS');
});

test('text assets support gzip when client accepts it', async () => {
  const res = await fetch(app.url + '/auth-boot.js', {
    headers: { 'Accept-Encoding': 'gzip, deflate' }
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-encoding'), 'gzip');
  assert.equal(res.headers.get('vary'), 'Accept-Encoding');
});

test('GET /api/auth/me returns null user without session', async () => {
  const res = await fetch(app.url + '/api/auth/me', { headers: { 'X-Barnyard': '1' } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.user, null);
});

test('self-hosted archivo font wiring', () => {
  const css = fs.readFileSync(path.join(rootDir, 'public', 'archivo.css'), 'utf8');
  assert.match(css, /Archivo Fallback/);
  assert.match(css, /size-adjust/);
  assert.match(css, /\/fonts\/archivo-latin-400-normal\.woff2/);
});