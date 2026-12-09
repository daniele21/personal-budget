import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { prepareCache, releaseCache, isPublicLockedRegistry } from './mac-cache.mjs';

function fixture(fn) {
  const home = mkdtempSync(join(tmpdir(), 'aura-cache-fixture-'));
  try { fn(home); } finally { rmSync(home, { recursive: true, force: true }); }
}
test('cache cold, warm, concurrent lock and identity rotation', () => fixture(home => {
  const a = prepareCache(home, 'owner-a', 'key-1', 1000);
  assert.equal(a.hit, false);
  writeFileSync(join(a.data, 'npm-cacache', 'fixture'), 'download');
  assert.equal(prepareCache(home, 'owner-b', 'key-1', 1000), null);
  assert.throws(() => releaseCache(home, 'owner-b', true), /ownership/);
  releaseCache(home, 'owner-a', true);
  const b = prepareCache(home, 'owner-b', 'key-1', 2000);
  assert.equal(b.hit, true);
  assert.equal(readFileSync(join(b.data, 'npm-cacache', 'fixture'), 'utf8'), 'download');
  releaseCache(home, 'owner-b', true);
  const c = prepareCache(home, 'owner-c', 'key-2', 3000);
  assert.equal(c.hit, false);
  assert.equal(existsSync(join(c.data, 'npm-cacache', 'fixture')), false);
  releaseCache(home, 'owner-c', false);
  assert.equal(existsSync(c.data), false);
}));
test('expired generation rotates and unsafe paths are not followed', () => fixture(home => {
  const a = prepareCache(home, 'a', 'key', 1000);
  releaseCache(home, 'a', true);
  const b = prepareCache(home, 'b', 'key', 15 * 86400 * 1000);
  assert.equal(b.hit, false);
  releaseCache(home, 'b', false);
  const outside = join(home, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'keep'), 'safe');
  symlinkSync(outside, a.data, 'dir');
  assert.throws(() => prepareCache(home, 'c', 'key', 1000), /Unsafe cache/);
  assert.equal(readFileSync(join(outside, 'keep'), 'utf8'), 'safe');
  assert.equal(existsSync(join(dirname(a.data), 'lock')), false);
}));

test('persistent cache rejects private, linked or unverified dependencies', () => {
  const valid = { lockfileVersion: 3, packages: { '': {}, pkg: {
    resolved: 'https://registry.npmjs.org/pkg/-/pkg-1.tgz', integrity: 'sha512-fixture',
  } } };
  assert.equal(isPublicLockedRegistry(valid), true);
  for (const change of [
    { resolved: 'https://private.example/pkg.tgz', integrity: 'sha512-fixture' },
    { resolved: 'https://user:token@registry.npmjs.org/pkg.tgz', integrity: 'sha512-fixture' },
    { resolved: 'https://registry.npmjs.org/pkg.tgz?token=x', integrity: 'sha512-fixture' },
    { resolved: 'https://registry.npmjs.org/pkg.tgz' }, { link: true },
  ]) assert.equal(isPublicLockedRegistry({ ...valid, packages: { pkg: change } }), false);
});
