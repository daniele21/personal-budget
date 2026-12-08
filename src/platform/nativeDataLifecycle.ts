import { Capacitor, registerPlugin } from '@capacitor/core';

export type NativeDataPurgeReason =
  | 'logout'
  | 'account_change'
  | 'local_reset'
  | 'total_deletion';

interface NativePaymentDetectionLifecyclePlugin {
  registerOwner(options: { firebaseUid: string }): Promise<void>;
  purgeForLogoutOrReset(options: {
    reason: NativeDataPurgeReason;
  }): Promise<void>;
}

const NativePaymentDetectionLifecycle =
  registerPlugin<NativePaymentDetectionLifecyclePlugin>('PaymentDetection');

// All lifecycle mutations in this WebView share one ordered lane, including
// the independent reset and account-deletion consumers. A rejected promise
// releases admission but does not prove that the native mutation did not run.
let lifecycleTail: Promise<void> = Promise.resolve();
let confirmedOwner = false;

function enqueue(operation: () => Promise<void>): Promise<void> {
  const result = lifecycleTail.then(operation);
  lifecycleTail = result.catch(() => undefined);
  return result;
}

function isAvailable(): boolean {
  return Capacitor.isNativePlatform() &&
    Capacitor.isPluginAvailable('PaymentDetection');
}

async function purge(reason: NativeDataPurgeReason): Promise<void> {
  // A failed/lost reply is uncertain, not a confirmed owner or successful purge.
  confirmedOwner = false;
  await NativePaymentDetectionLifecycle.purgeForLogoutOrReset({ reason });
}

export function purgeNativePaymentData(
  reason: NativeDataPurgeReason,
): Promise<void> {
  return enqueue(async () => {
    if (isAvailable()) await purge(reason);
  });
}

export function registerNativePaymentOwner(
  firebaseUid: string,
): Promise<void> {
  return enqueue(async () => {
    if (!isAvailable()) return;
    confirmedOwner = false;
    await NativePaymentDetectionLifecycle.registerOwner({ firebaseUid });
    confirmedOwner = true;
  });
}

/**
 * Retire only a registration acknowledged in this WebView lifetime. In
 * particular, do not replay a failed or uncertain lifecycle mutation and do
 * not duplicate an explicit logout/account-deletion purge. Cold startup
 * without an acknowledged owner is not a reconciliation protocol.
 */
export function purgeConfirmedNativePaymentOwner(): Promise<void> {
  return enqueue(async () => {
    if (isAvailable() && confirmedOwner) await purge('logout');
  });
}
