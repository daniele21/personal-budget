import { execFileSync } from 'node:child_process';

// Only used by the dedicated synthetic-emulator recovery verifier. Do not
// print raw adb stdout/stderr (including exception output or notification dumps).
export class RecoveryAdbError extends Error {
  constructor(kind, label, timeoutMs, status) {
    super(`ADB ${kind}: ${label} (${kind === 'timeout' ? `${timeoutMs} ms` : `exit ${status ?? 'unknown'}`})`);
    this.kind = kind;
  }
}

export function executeRecoveryAdb(adb, args, {
  serial = null, cwd = process.cwd(), trace = true, timeoutMs,
  execute = execFileSync, log = console.log,
} = {}) {
  const limit = timeoutMs ?? (args[0] === 'wait-for-device' ? 120_000 : args[0] === 'install' ? 90_000 : 20_000);
  const label = args.join(' ');
  const started = Date.now();
  if (trace) log(`[recovery adb] BEGIN ${label}`);
  try {
    const result = execute(adb, [...(serial ? ['-s', serial] : []), ...args], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      timeout: limit, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024,
    });
    if (trace) log(`[recovery adb] OK ${label} (${Date.now() - started} ms)`);
    return result;
  } catch (error) {
    const kind = error?.code === 'ETIMEDOUT' ? 'timeout' :
      Number.isInteger(error?.status) ? 'exit' : 'transport';
    const failure = new RecoveryAdbError(kind, label, limit, error?.status);
    if (trace || kind !== 'exit') log(`[recovery adb] FAIL ${failure.message}`);
    throw failure;
  }
}

// Android's ordered shell broadcast waits for the receiver result, not an
// Activity window. A shell exit of zero alone is not proof of execution.
export function invokeRecoveryBroadcast(runAdb, component, request, mode, timeoutMs = 20_000) {
  if (!/^[0-9a-f]{32}$/.test(request)) throw new Error('Invalid synthetic recovery nonce.');
  const output = runAdb([
    'shell', 'am', 'broadcast', '-f', '0x20', '--receiver-foreground',
    '-a', 'com.staituned.aura.test.RECOVERY', '-n', component,
    '--es', 'recovery_request', request, '--es', 'mode', mode,
  ], { timeoutMs });
  const result = output.split(/\r?\n/).some(line =>
    line.trim() === 'Broadcast completed: result=-1, data="' + request + ':OK"');
  if (!result) throw new Error('Synthetic recovery broadcast did not acknowledge: ' + mode);
}
