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

// Wait for work completion, not for Android Activity visibility. The nonce
// prevents stale probe/notification receipts from satisfying a new command.
export async function awaitRecoveryReceipt({ request, label, start, read,
  timeoutMs = 20_000, now = () => performance.now(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
}) {
  const deadline = now() + timeoutMs;
  start(request, timeoutMs);
  while (now() < deadline) {
    const remaining = Math.max(1, Math.ceil(deadline - now()));
    if (read(remaining)?.trim() === request + ':OK') return;
    if (now() < deadline) await sleep(Math.min(100, deadline - now()));
  }
  throw new Error('Recovery receipt timed out: ' + label);
}
