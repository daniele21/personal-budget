import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { executeRecoveryAdb, RecoveryAdbError, awaitRecoveryReceipt } from '../../scripts/android-recovery-adb.mjs';

test('ADB recovery commands carry a hard deadline and a selected serial', () => {
  const lines = [];
  const result = executeRecoveryAdb('adb', ['shell', 'am', 'start', '-W', '-n', 'synthetic'], {
    serial: 'emulator-5554', log: line => lines.push(line),
    execute(command, args, options) {
      assert.equal(command, 'adb');
      assert.deepEqual(args, ['-s', 'emulator-5554', 'shell', 'am', 'start', '-W', '-n', 'synthetic']);
      assert.equal(options.timeout, 20_000);
      assert.equal(options.killSignal, 'SIGKILL');
      return 'synthetic result';
    },
  });
  assert.equal(result, 'synthetic result');
  assert.match(lines[0], /BEGIN shell am start/);
  assert.match(lines[1], /OK shell am start/);
  assert.equal(lines.join('\n').includes(result), false);
});

test('a real hung subprocess is terminated and the exact operation is identified', () => {
  const lines = [];
  assert.throws(() => executeRecoveryAdb('adb', ['shell', 'am', 'start', '-W'], {
    timeoutMs: 150, trace: false, log: line => lines.push(line),
    execute(_command, _args, options) {
      return execFileSync(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], options);
    },
  }), error => error instanceof RecoveryAdbError && error.kind === 'timeout' && /shell am start -W/.test(error.message));
  assert.match(lines.join('\n'), /FAIL ADB timeout: shell am start -W/);
});

test('ordinary missing-file exits stay distinguishable from transport failure without leaking output', () => {
  const lines = [];
  const secret = 'RAW_PRIVATE_OUTPUT';
  assert.throws(() => executeRecoveryAdb('adb', ['shell', 'cat', 'receipt'], {
    trace: false, log: line => lines.push(line),
    execute() { throw Object.assign(new Error(secret), { status: 1, stderr: secret }); },
  }), error => error.kind === 'exit' && !error.message.includes(secret));
  assert.deepEqual(lines, []);
  assert.throws(() => executeRecoveryAdb('adb', ['shell', 'dumpsys', 'notification'], {
    trace: false, log: line => lines.push(line),
    execute() { throw Object.assign(new Error(secret), { code: 'ENOBUFS', stdout: secret }); },
  }), error => error.kind === 'transport' && !error.message.includes(secret));
  assert.match(lines.join('\n'), /FAIL ADB transport/);
  assert.equal(lines.join('\n').includes(secret), false);
});


test('NoDisplay completion waits for the matching fresh nonce, not a stale result', async () => {
  let clock = 0;
  let launches = 0;
  const receipts = [null, 'old:OK', 'current:OK'];
  await awaitRecoveryReceipt({
    request: 'current', label: 'simulate', timeoutMs: 1000,
    start: request => { assert.equal(request, 'current'); launches++; },
    read: () => receipts.shift(),
    now: () => clock, sleep: async ms => { clock += ms; },
  });
  assert.equal(launches, 1);
  assert.equal(receipts.length, 0);
});

test('missing or stale receipts time out without relaunching the operation', async () => {
  let clock = 0;
  let launches = 0;
  await assert.rejects(awaitRecoveryReceipt({
    request: 'new', label: 'external notification', timeoutMs: 250,
    start: () => { launches++; }, read: () => 'old:OK',
    now: () => clock, sleep: async ms => { clock += ms; },
  }), /Recovery receipt timed out: external notification/);
  assert.equal(launches, 1);
});
