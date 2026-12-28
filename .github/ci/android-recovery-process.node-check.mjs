import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { recoveryTerminationSignal, terminateVerifiedRecoveryProcess } from '../../scripts/android-recovery-process.mjs';

const app = 'com.staituned.aura.debug';

test('API 28/29/30 use SIGTERM; API 36 retains SIGKILL; other APIs fail closed', () => {
  for (const api of ['28', '29', '30']) assert.equal(recoveryTerminationSignal(api), '-15');
  assert.equal(recoveryTerminationSignal('36'), '-9');
  for (const api of ['27', '31', '34', '', undefined]) {
    assert.throws(() => recoveryTerminationSignal(api), /Unqualified/);
  }
});

test('ordinary and isolated debug processes use the same API-specific termination path', () => {
  for (const [api, signal] of [['28', '-15'], ['29', '-15'], ['30', '-15'], ['36', '-9']]) {
    for (const name of [app, app + ':payment_detector_ipc_probe', app + ':payment_detector']) {
      const calls = [];
      terminateVerifiedRecoveryProcess({
        api, verifiedEmulator: true, processName: name, pid: '12345',
        readPid: processName => { assert.equal(processName, name); return '12345'; },
        runAdb: args => calls.push(args),
      });
      assert.deepEqual(calls, [['shell', 'run-as', app, 'kill', signal, '12345']]);
    }
  }
});

test('wrong process, changed PID, unknown API and unverified device never send a signal', () => {
  const valid = {
    api: '30', verifiedEmulator: true, processName: app, pid: '12345',
    readPid: () => '12345', runAdb: () => assert.fail('Unexpected signal'),
  };
  for (const override of [
    { verifiedEmulator: false }, { processName: 'com.staituned.aura' },
    { processName: 'other.app' }, { pid: '0' }, { pid: '1' },
    { pid: '-1' }, { pid: '1;2' }, { api: '27' },
    { readPid: () => '12346' }, { readPid: () => null },
  ]) assert.throws(() => terminateVerifiedRecoveryProcess({ ...valid, ...override }));
});

test('a rejected signal is never treated as successful process death', () => {
  assert.throws(() => terminateVerifiedRecoveryProcess({
    api: '30', verifiedEmulator: true, processName: app, pid: '12345',
    readPid: () => '12345', runAdb: () => { throw new Error('signal rejected'); },
  }), /signal rejected/);
});

test('SIGTERM really terminates a local child; host-only, not Android SELinux evidence', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const exited = once(child, 'exit');
  try {
    await once(child, 'spawn');
    terminateVerifiedRecoveryProcess({
      api: '30', verifiedEmulator: true, processName: app, pid: String(child.pid),
      readPid: () => String(child.pid),
      runAdb: args => { assert.equal(args.at(-2), '-15'); process.kill(child.pid, 'SIGTERM'); },
    });
    const [code, signal] = await exited;
    assert.equal(code, null);
    assert.equal(signal, 'SIGTERM');
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
});
