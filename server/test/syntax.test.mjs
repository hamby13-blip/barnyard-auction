import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const publicDir = path.join(rootDir, 'public');
const serverDir = path.join(rootDir, 'server');

function listServerJsFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) listServerJsFiles(p, out);
    else if (ent.name.endsWith('.js') || ent.name.endsWith('.mjs')) out.push(p);
  }
  return out;
}

const jsFiles = [
  ...fs.readdirSync(publicDir).filter((f) => f.endsWith('.js')).map((f) => path.join(publicDir, f)),
  ...listServerJsFiles(serverDir),
];

test('every public/*.js and server .js/.mjs file passes node --check', () => {
  assert.ok(jsFiles.length > 0, 'expected JavaScript files to check');
  for (const file of jsFiles) {
    assert.doesNotThrow(() => {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    }, `syntax error in ${path.relative(rootDir, file)}`);
  }
});

test('public/app.js closes its IIFE', () => {
  const src = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
  assert.match(src, /^\(function\(\)\{/);
  assert.match(src, /\}\)\(\);\s*$/);
});