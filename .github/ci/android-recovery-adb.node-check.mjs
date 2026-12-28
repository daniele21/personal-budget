import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { executeRecoveryAdb, RecoveryAdbError, invokeRecoveryBroadcast } from '../../scripts/android-recovery-adb.mjs';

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


test('ordered broadcast acknowledges each distinct command without Activity launch or polling', () => {
  const calls = [];
  const first = 'a'.repeat(32), second = 'b'.repeat(32);
  const component = 'synthetic/.Receiver';
  const run = (args, options) => {
    calls.push(args);
    assert.equal(options.timeoutMs, 20_000);
    assert.equal(args.includes('start'), false);
    assert.equal(args.includes('-W'), false);
    const nonce = args[args.indexOf('recovery_request') + 1];
    return 'Broadcast completed: result=-1, data="' + nonce + ':OK"\r\n';
  };
  invokeRecoveryBroadcast(run, component, first, 'seed');
  invokeRecoveryBroadcast(run, component, second, 'probe');
  assert.equal(calls.length, 2);
  assert.notDeepEqual(calls[0], calls[1]);
});

test('missing, failed or stale ordered broadcast results fail closed', () => {
  const nonce = 'c'.repeat(32);
  for (const result of ['Broadcast completed: result=0', 'Broadcast completed: result=-1, data="' + 'd'.repeat(32) + ':OK"', 'Broadcast completed: result=0, data="' + nonce + ':FAILED"']) {
    assert.throws(() => invokeRecoveryBroadcast(() => result, 'synthetic/.Receiver', nonce, 'post'), /did not acknowledge: post/);
  }
});
