import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(),
  isPluginAvailable: vi.fn(),
  purge: vi.fn(),
  registerOwner: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: mocks.isNativePlatform,
    isPluginAvailable: mocks.isPluginAvailable,
  },
  registerPlugin: () => ({
    purgeForLogoutOrReset: mocks.purge,
    registerOwner: mocks.registerOwner,
  }),
}));

import {
  purgeNativePaymentData,
  purgeConfirmedNativePaymentOwner,
  registerNativePaymentOwner,
} from '../nativeDataLifecycle';

describe('native data lifecycle coordination', () => {
  beforeEach(() => {
    mocks.isNativePlatform.mockReset();
    mocks.isPluginAvailable.mockReset();
    mocks.purge.mockReset();
    mocks.registerOwner.mockReset();
  });

  it('registers only the opaque Firebase UID input on the native boundary', async () => {
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.isPluginAvailable.mockReturnValue(true);
    mocks.registerOwner.mockResolvedValue(undefined);

    await registerNativePaymentOwner('firebase-uid-1');

    expect(mocks.registerOwner).toHaveBeenCalledWith({
      firebaseUid: 'firebase-uid-1',
    });
  });

  it('is a no-op on web and before the payment plugin exists', async () => {
    mocks.isNativePlatform.mockReturnValue(false);
    await purgeNativePaymentData('logout');

    mocks.isNativePlatform.mockReturnValue(true);
    mocks.isPluginAvailable.mockReturnValue(false);
    await purgeNativePaymentData('local_reset');

    expect(mocks.purge).not.toHaveBeenCalled();
  });

  it('requires native purge completion before crossing an account boundary', async () => {
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.isPluginAvailable.mockReturnValue(true);
    mocks.purge.mockResolvedValue(undefined);

    await purgeNativePaymentData('total_deletion');

    expect(mocks.purge).toHaveBeenCalledWith({
      reason: 'total_deletion',
    });
  });

  it('propagates purge failures so callers do not silently continue', async () => {
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.isPluginAvailable.mockReturnValue(true);
    mocks.purge.mockRejectedValue(new Error('native purge failed'));

    await expect(purgeNativePaymentData('logout')).rejects.toThrow(
      'native purge failed',
    );
  });

  it('orders a late registration before logout and the next owner', async () => {
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.isPluginAvailable.mockReturnValue(true);
    let resolve!: () => void;
    mocks.registerOwner.mockImplementationOnce(() => new Promise<void>((done) => { resolve = done; }));
    mocks.registerOwner.mockResolvedValue(undefined);
    mocks.purge.mockResolvedValue(undefined);

    const first = registerNativePaymentOwner('owner-a');
    const logout = purgeNativePaymentData('logout');
    const next = registerNativePaymentOwner('owner-b');
    await Promise.resolve();
    expect(mocks.registerOwner).toHaveBeenCalledTimes(1);
    expect(mocks.purge).not.toHaveBeenCalled();
    resolve();
    await Promise.all([first, logout, next]);
    expect(mocks.registerOwner.mock.invocationCallOrder[0]).toBeLessThan(mocks.purge.mock.invocationCallOrder[0]);
    expect(mocks.purge.mock.invocationCallOrder[0]).toBeLessThan(mocks.registerOwner.mock.invocationCallOrder[1]);
    await purgeConfirmedNativePaymentOwner();
  });

  it('retires a late confirmed owner on a null auth event without duplicate purge', async () => {
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.isPluginAvailable.mockReturnValue(true);
    mocks.registerOwner.mockResolvedValue(undefined);
    mocks.purge.mockResolvedValue(undefined);
    await Promise.all([
      registerNativePaymentOwner('owner-a'),
      purgeConfirmedNativePaymentOwner(),
      purgeConfirmedNativePaymentOwner(),
    ]);
    expect(mocks.purge).toHaveBeenCalledTimes(1);
    expect(mocks.purge).toHaveBeenCalledWith({ reason: 'logout' });
  });

  it('does not automatically replay uncertain lifecycle mutations', async () => {
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.isPluginAvailable.mockReturnValue(true);
    mocks.registerOwner.mockRejectedValueOnce(new Error('registration reply lost'));
    await expect(registerNativePaymentOwner('owner-a')).rejects.toThrow('registration reply lost');
    await purgeConfirmedNativePaymentOwner();
    expect(mocks.purge).not.toHaveBeenCalled();

    mocks.registerOwner.mockResolvedValue(undefined);
    await registerNativePaymentOwner('owner-b');
    mocks.purge.mockRejectedValueOnce(new Error('purge reply lost'));
    await expect(purgeNativePaymentData('logout')).rejects.toThrow('purge reply lost');
    await purgeConfirmedNativePaymentOwner();
    expect(mocks.purge).toHaveBeenCalledTimes(1);
  });
});
