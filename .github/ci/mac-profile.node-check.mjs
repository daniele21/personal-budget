import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const script = readFileSync(new URL('./local-test.sh', import.meta.url), 'utf8');

// Exercise the actual shell control flow in a disposable Git repository.
// Toolchain commands are fixtures, not macOS/Android execution evidence.
function run(profile, fail = '') {
  const root = mkdtempSync(join(tmpdir(), 'aura-mac-plan-'));
  try {
    const source = join(root, 'source');
    const bin = join(root, 'bin');
    const java = join(root, 'java');
    const runner = join(root, 'runner');
    const log = join(root, 'commands');
    const sdk = join(root, 'sdk');
    for (const dir of [source, bin, join(java, 'bin'), runner, join(source, '.github/ci'), join(source, 'scripts')]) {
      mkdirSync(dir, { recursive: true });
    }
    const executable = (path, body) => writeFileSync(path, '#!/usr/bin/env bash\nset -euo pipefail\n' + body + '\n', { mode: 0o700 });
    executable(join(bin, 'uname'), 'if [[ "$1" == -s ]]; then echo Darwin; else echo arm64; fi');
    executable(join(bin, 'lsof'), 'exit 1');
    executable(join(java, 'bin/java'), 'echo \'version "21.0.1"\' >&2');
    executable(join(java, 'bin/keytool'), 'echo keytool >> "$MOCK_LOG"');
    executable(join(java, 'bin/jarsigner'), 'echo "jar verified"');
    executable(join(bin, 'shasum'), 'echo mock-checksum');
    for (const name of ['npm', 'npx']) {
      executable(join(bin, name), 'echo "' + name + ' $*" >> "$MOCK_LOG"\n[[ -z "$MOCK_FAIL" || "' + name + ' $*" != "$MOCK_FAIL" ]]');
    }
    writeFileSync(join(source, '.github/ci/local-test.sh'), script);
    executable(join(source, '.github/ci/bootstrap-android-sdk.sh'), 'mkdir -p "$MOCK_SDK/platforms/android-36" "$MOCK_SDK/build-tools/36.0.0"\nprintf "%s\\n" "$MOCK_SDK"');
    executable(join(source, 'scripts/run-android-gradle.sh'), 'echo "gradle $*" >> "$MOCK_LOG"\nif [[ "$*" == :app:bundleRelease ]]; then\nmkdir -p android/app/build/outputs/bundle/release android/app/build/outputs/mapping/release\necho fixture > android/app/build/outputs/bundle/release/app-release.aab\necho fixture > android/app/build/outputs/mapping/release/mapping.txt\nfi');
    const env = {
      PATH: bin + ':' + process.env.PATH, HOME: root, TMPDIR: root,
      GIT_CONFIG_NOSYSTEM: '1', RUNNER_TEMP: runner, GITHUB_WORKSPACE: source,
      SOURCE_REPO: 'daniele21/personal-budget', JAVA_HOME: java,
      MOCK_LOG: log, MOCK_SDK: sdk, MOCK_FAIL: fail,
    };
    if (profile !== undefined) env.AURA_MAC_PROFILE = profile;
    const git = (...args) => execFileSync('git', args, { cwd: source, env, encoding: 'utf8' }).trim();
    git('init', '-q');
    git('config', 'user.email', 'fixture@example.invalid');
    git('config', 'user.name', 'CI Fixture');
    git('add', '.');
    git('commit', '-qm', 'fixture');
    env.SOURCE_SHA = git('rev-parse', 'HEAD');
    const result = spawnSync('bash', ['.github/ci/local-test.sh'], { cwd: source, env, encoding: 'utf8', timeout: 20_000 });
    assert.ifError(result.error);
    assert.deepEqual(readdirSync(runner), [], 'temporary clone must be removed');
    let commands = '';
    try { commands = readFileSync(log, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, commands };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('default Mac profile runs only complementary platform gates', () => {
  const r = run(undefined);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.commands, /npm run test:e2e -- --project=webkit --project=mobile-webkit/);
  assert.match(r.commands, /gradle :app:assembleDebugAndroidTest/);
  assert.doesNotMatch(r.commands, /test:regression|android:test|android:lint|bundleRelease|chromium/);
  assert.match(r.stdout, /mac_webkit_e2e PASS/);
  assert.match(r.stdout, /mac_arm64_test_apk PASS/);
  assert.match(r.stdout, /android_release_r8 NOT_RUN_HOSTED_OWNER/);
  assert.doesNotMatch(r.stdout, /web_regression PASS|browser_e2e PASS|android_jvm_lint_test_apk PASS|android_release_r8 PASS/);
});

test('full diagnostic profile preserves all original host commands', () => {
  const r = run('full');
  assert.equal(r.status, 0, r.stderr);
  for (const command of ['npm run test:regression', 'npx --no-install playwright install chromium webkit',
    'npm run test:e2e\n', 'npm run android:test', 'npm run android:lint',
    'gradle :app:assembleDebugAndroidTest', 'npm run android:verify:release-readiness', 'gradle :app:bundleRelease']) {
    assert.ok(r.commands.includes(command), command);
  }
  for (const gate of ['web_regression', 'browser_e2e', 'android_jvm_lint_test_apk', 'android_release_r8']) {
    assert.ok(r.stdout.includes('AURA_MAC_GATE ' + gate + ' PASS'), gate);
  }
});

test('unknown profile and failed complementary gate fail closed', () => {
  const invalid = run('typo');
  assert.equal(invalid.status, 2);
  assert.equal(invalid.commands, '');
  const failed = run('complementary', 'npm run test:e2e -- --project=webkit --project=mobile-webkit');
  assert.notEqual(failed.status, 0);
  assert.doesNotMatch(failed.stdout, /mac_webkit_e2e PASS|AURA_MAC_RESULT/);
  assert.doesNotMatch(failed.commands, /assembleDebugAndroidTest/);
});
