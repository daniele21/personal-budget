import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { selectValidation, selectGit } from './select-validation.mjs';

const all = ['regression', 'browser', 'android_host', 'android_release', 'android_emulator'];
const doc = 'docs/00-discovery/36-detector.md';
const unit = 'android/app/src/test/java/com/staituned/aura/FooTest.kt';
const device = 'android/app/src/androidTest/java/com/staituned/aura/FooTest.kt';
const native = 'android/app/src/main/java/com/staituned/aura/paymentdetection/ipc/Foo.kt';
test('lean is restricted to historical markdown', () => {
  assert.equal(selectValidation([doc, 'docs/releases/1.0.26.md']).profile, 'lean');
  assert.deepEqual(selectValidation([doc]).required_gates, []);
  for (const path of ['docs/04-privacy-gdpr/privacy-notes.md', 'docs/00-discovery/script.mjs', 'README.md']) {
    assert.equal(selectValidation([path]).profile, 'full');
  }
});
test('native test-only scope does not build unrelated release or browser artifacts', () => {
  assert.deepEqual(selectValidation([unit, doc]).required_gates, ['regression', 'android_host']);
  assert.deepEqual(selectValidation([device, unit]).required_gates, ['regression', 'android_host', 'android_emulator']);
  assert.equal(selectValidation([device]).profile, 'scoped');
});
test('detector and web product changes preserve existing cross-boundary gates', () => {
  for (const paths of [[native, unit, doc], ['src/hooks/useFirebaseAuth.ts'], ['tests/e2e/quality.e2e.ts']]) {
    const r = selectValidation(paths);
    assert.equal(r.profile, 'strong');
    assert.deepEqual(r.required_gates, all);
  }
});
test('global/unknown/mixed paths and stronger checkpoints fail safe', () => {
  for (const paths of [[], ['package-lock.json'], ['.github/ci/select-validation.mjs'], ['android/app/build.gradle'], ['android/app/src/main/AndroidManifest.xml'], ['unknown.sh'], [native, 'src/App.tsx'], [doc, 'scripts/new-tool.mjs']]) {
    assert.equal(selectValidation(paths).profile, 'full');
    assert.deepEqual(selectValidation(paths).required_gates, all);
  }
  for (const options of [{ full: true }, { stale: true }, { identity: false }]) {
    assert.deepEqual(selectValidation([doc], options).required_gates, all);
  }
});
test('git identity and deleted/renamed paths cannot narrow a candidate incorrectly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aura-selector-'));
  const original = process.cwd();
  try {
    process.chdir(dir);
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
    git('init', '-q');
    git('config', 'user.email', 'selector@example.invalid');
    git('config', 'user.name', 'Selector Test');
    writeFileSync('unknown.sh', 'echo test\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    mkdirSync('docs/00-discovery', { recursive: true });
    writeFileSync(doc, 'test\n');
    git('add', '.');
    git('commit', '-qm', 'docs');
    const docsHead = git('rev-parse', 'HEAD');
    const lean = selectGit({ base, head: docsHead });
    assert.equal(lean.profile, 'lean');
    assert.equal(lean.tree, git('rev-parse', 'HEAD^{tree}'));
    assert.equal(lean.base, base);
    git('mv', 'unknown.sh', 'docs/00-discovery/moved.md');
    git('commit', '-qm', 'rename');
    const moved = git('rev-parse', 'HEAD');
    assert.equal(selectGit({ base: docsHead, head: moved }).profile, 'full');
    assert.equal(selectGit({ base, head: docsHead }).profile, 'full');
    git('checkout', '--detach', base);
    writeFileSync('other', 'main moved\n');
    git('add', '.');
    git('commit', '-qm', 'other base');
    const advanced = git('rev-parse', 'HEAD');
    git('checkout', '--detach', docsHead);
    assert.equal(selectGit({ base: advanced, head: docsHead }).profile, 'full');
    writeFileSync(doc, 'uncommitted edit\n');
    assert.equal(selectGit({ base, head: docsHead }).profile, 'full');
    git('restore', doc);
    git('update-index', '--chmod=+x', doc);
    git('commit', '-qm', 'executable markdown');
    assert.equal(selectGit({ base: docsHead, head: git('rev-parse', 'HEAD') }).profile, 'full');
  } finally {
    process.chdir(original);
    rmSync(dir, { recursive: true, force: true });
  }
});
