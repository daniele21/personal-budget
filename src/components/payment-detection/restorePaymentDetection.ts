import type { NativePaymentDetectionStatus } from '@payment-detection-runtime';

export type RestoreResult = 'verified' | 'android-access' | 'unverified' | 'inactive' | 'unavailable' | 'cancelled';

/** A fresh getStatus invokes the native recovery coordinator, including its
 * rate limiter and selected-source snapshot. Never force-cycle a healthy
 * listener or treat a submitted request as a verified recovery. */
export function classifyRestoreStatus(status: NativePaymentDetectionStatus): RestoreResult {
  if (!status.supported || !status.requestedEnabled || !status.selectedPackages.length) return 'inactive';
  if (!status.osPermissionGranted || status.listenerAccessUpgradeRequired ||
      status.androidFrameworkV2Approved === false || status.androidV2ComponentEnabled === false) {
    return 'android-access';
  }
  const diagnostics = status.diagnostics;
  if (status.listenerConnected && diagnostics?.lastRecoveryResult === 'RECONCILED' &&
      diagnostics.activeSnapshotReads > 0) return 'verified';
  if (!status.listenerConnected && diagnostics?.currentListenerServiceStarts === 0 &&
      (diagnostics.recoveryBindRequestsSubmitted ?? diagnostics.recoveryAttempts ?? 0) >= 3) {
    return 'android-access';
  }
  return 'unverified';
}

function bounded<T>(operation: Promise<T>, signal: AbortSignal, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    };
    const abort = () => { finish(); reject(new Error('Restore cancelled')); };
    const timer = setTimeout(() => { finish(); reject(new Error('Restore timed out')); }, timeoutMs);
    signal.addEventListener('abort', abort, { once: true });
    operation.then(
      (value) => { finish(); resolve(value); },
      (error) => { finish(); reject(error); },
    );
    if (signal.aborted) abort();
  });
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    };
    const abort = () => { finish(); reject(new Error('Restore cancelled')); };
    const timer = setTimeout(() => { finish(); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

/** One explicit scan uses the canonical native status/reconciliation path. */
export async function scanExistingNotifications(
  probe: () => Promise<NativePaymentDetectionStatus>,
  signal: AbortSignal,
): Promise<RestoreResult> {
  try {
    if (signal.aborted) return 'cancelled';
    const status = await bounded(probe(), signal, 5000);
    return signal.aborted ? 'cancelled' : classifyRestoreStatus(status);
  } catch {
    return signal.aborted ? 'cancelled' : 'unavailable';
  }
}

export async function restorePaymentDetection(
  probe: () => Promise<NativePaymentDetectionStatus>,
  signal: AbortSignal,
): Promise<RestoreResult> {
  try {
    // At most four sequential status probes; the native coordinator owns
    // actual binding requests. A timed-out bridge call is never replayed.
    for (const wait of [0, 1000, 2000, 4000]) {
      if (signal.aborted) return 'cancelled';
      if (wait) await delay(wait, signal);
      if (signal.aborted) return 'cancelled';
      const status = await bounded(probe(), signal, 5000);
      if (signal.aborted) return 'cancelled';
      const result = classifyRestoreStatus(status);
      if (result !== 'unverified') return result;
    }
    return 'unverified';
  } catch {
    return signal.aborted ? 'cancelled' : 'unavailable';
  }
}
