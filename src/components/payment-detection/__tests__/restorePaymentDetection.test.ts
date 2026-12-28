import { describe, expect, it, vi } from 'vitest';
import type { NativePaymentDetectionStatus } from '@payment-detection-runtime';
import { classifyRestoreStatus, restorePaymentDetection, scanExistingNotifications } from '../restorePaymentDetection';

const status = (patch: Partial<NativePaymentDetectionStatus> = {}) => ({
  supported: true, requestedEnabled: true, selectedPackages: ['selected'],
  osPermissionGranted: true, listenerConnected: false, listenerAccessUpgradeRequired: false,
  auraNotificationPermissionGranted: false, candidateNotificationsEnabled: false,
  ...patch,
} as NativePaymentDetectionStatus);
const diagnostics = (patch: object) => patch as NativePaymentDetectionStatus['diagnostics'];

describe('verified payment detection restore', () => {
  it('requires a connected, successfully reconciled snapshot, not alerts or a request', () => {
    expect(classifyRestoreStatus(status({ listenerConnected: true,
      diagnostics: diagnostics({ lastRecoveryResult: 'BIND_REQUESTED', activeSnapshotReads: 3 }),
    }))).toBe('unverified');
    expect(classifyRestoreStatus(status({ listenerConnected: true,
      diagnostics: diagnostics({ lastRecoveryResult: 'RECONCILED', activeSnapshotReads: 1 }),
    }))).toBe('verified');
  });

  it('routes zero-start repeated bind failure to explicit OS access review', async () => {
    const probe = vi.fn().mockResolvedValue(status({ diagnostics: diagnostics({
      currentListenerServiceStarts: 0, recoveryAttempts: 12, recoveryBindRequestsSubmitted: 7,
    }) }));
    expect(await restorePaymentDetection(probe, new AbortController().signal)).toBe('android-access');
    expect(probe).toHaveBeenCalledOnce();
  });

  it('does not override opt-out, missing sources or revoked access', () => {
    expect(classifyRestoreStatus(status({ requestedEnabled: false }))).toBe('inactive');
    expect(classifyRestoreStatus(status({ selectedPackages: [] }))).toBe('inactive');
    expect(classifyRestoreStatus(status({ osPermissionGranted: false }))).toBe('android-access');
  });

  it('bounds pending checks and never reports success from deferred requests', async () => {
    vi.useFakeTimers();
    try {
      const probe = vi.fn().mockResolvedValue(status());
      const result = restorePaymentDetection(probe, new AbortController().signal);
      await vi.advanceTimersByTimeAsync(7000);
      expect(await result).toBe('unverified');
      expect(probe).toHaveBeenCalledTimes(4);
    } finally { vi.useRealTimers(); }
  });

  it('does not retry a timed-out native call', async () => {
    vi.useFakeTimers();
    try {
      const probe = vi.fn(() => new Promise<NativePaymentDetectionStatus>(() => undefined));
      const result = restorePaymentDetection(probe, new AbortController().signal);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await result).toBe('unavailable');
      expect(probe).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it('does not retry or report a successful scan on an unconfirmed binding', async () => {
    const probe = vi.fn().mockResolvedValue(status({ diagnostics: diagnostics({
      lastRecoveryResult: 'BIND_WAITING', activeSnapshotReads: 4,
    }) }));
    expect(await scanExistingNotifications(probe, new AbortController().signal)).toBe('unverified');
    expect(probe).toHaveBeenCalledOnce();
  });

  it('does not start a scan after cancellation', async () => {
    const controller = new AbortController();
    controller.abort();
    const probe = vi.fn();
    expect(await scanExistingNotifications(probe, controller.signal)).toBe('cancelled');
    expect(probe).not.toHaveBeenCalled();
  });

  it('stops future probes after the view is left', async () => {
    const controller = new AbortController();
    const probe = vi.fn(() => new Promise<NativePaymentDetectionStatus>(() => undefined));
    const result = restorePaymentDetection(probe, controller.signal);
    controller.abort();
    expect(await result).toBe('cancelled');
    expect(probe).toHaveBeenCalledOnce();
  });
});
