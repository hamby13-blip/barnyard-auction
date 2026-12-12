import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const appJs = fs.readFileSync(path.join(rootDir, 'public', 'app.js'), 'utf8');

function sliceBetween(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, `missing ${startMarker}`);
  const end = src.indexOf(endMarker, start + startMarker.length);
  assert.ok(end >= 0, `missing ${endMarker}`);
  return src.slice(start, end);
}

test('payoutRowsForExport is read-only (findPayout, not ensurePayout)', () => {
  const block = sliceBetween(appJs, 'function payoutRowsForExport', 'function ');
  assert.match(block, /findPayout/);
  assert.doesNotMatch(block, /ensurePayout/);
});