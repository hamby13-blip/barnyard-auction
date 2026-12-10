import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function runScript(dom, filename, source) {
  const script = new vm.Script(source, { filename });
  script.runInContext(dom.getInternalVMContext());
}

test('app.js loads in jsdom and exposes BarnyardApp', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const dom = new JSDOM(html, {
    url: 'http://127.0.0.1/',
    pretendToBeVisual: true,
    runScripts: 'dangerously',
  });
  const { window } = dom.window;

  if (!window.matchMedia) {
    window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
  }

  runScript(dom, 'i18n.js', fs.readFileSync(path.join(rootDir, 'public', 'i18n.js'), 'utf8'));
  assert.equal(typeof window.BarnyardI18n?.t, 'function');

  runScript(dom, 'app.js', fs.readFileSync(path.join(rootDir, 'public', 'app.js'), 'utf8'));

  assert.equal(typeof window.BarnyardApp, 'object');
  assert.equal(typeof window.BarnyardApp.start, 'function');
  assert.equal(typeof window.BarnyardApp.showAuth, 'function');
  assert.equal(typeof window.BarnyardApp.prepareInvite, 'function');
});