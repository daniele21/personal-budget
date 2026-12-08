import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: { currentUser: null as { uid: string; email: string } | null },
  observer: null as ((user: { uid: string; email: string } | null) => void) | null,
  allowed: vi.fn(),
  register: vi.fn(),
  purge: vi.fn(),
  purgeConfirmed: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('firebase/auth', () => ({
  GoogleAuthProvider: {},
  signInWithCredential: vi.fn(),
  signInWithPopup: vi.fn(),
  signOut: mocks.signOut,
  deleteUser: vi.fn(),
  onAuthStateChanged: (_auth: unknown, callback: NonNullable<typeof mocks.observer>) => {
    mocks.observer = callback;
    return () => { mocks.observer = null; };
  },
  reauthenticateWithCredential: vi.fn(),
  reauthenticateWithPopup: vi.fn(),
}));
vi.mock('../../lib/firebase', () => ({ auth: mocks.auth, googleProvider: {} }));
vi.mock('../../lib/allowedUsers', () => ({ isEmailAllowed: mocks.allowed, isAdmin: () => false }));
vi.mock('../../platform/platformCapabilities', () => ({ getPlatformCapabilities: () => ({ platform: 'web' }) }));
vi.mock('../../platform/nativeGoogleAuth', () => ({ NativeGoogleAuth: {} }));
vi.mock('../../platform/nativeDataLifecycle', () => ({
  registerNativePaymentOwner: mocks.register,
  purgeNativePaymentData: mocks.purge,
  purgeConfirmedNativePaymentOwner: mocks.purgeConfirmed,
}));

import { useFirebaseAuth } from '../useFirebaseAuth';

function emit(uid: string | null) {
  const user = uid ? { uid, email: uid + '@example.invalid' } : null;
  mocks.auth.currentUser = user;
  mocks.observer?.(user);
}

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

describe('Firebase detector owner lifetime', () => {
  beforeEach(() => {
    mocks.auth.currentUser = null;
    mocks.observer = null;
    mocks.allowed.mockReset().mockResolvedValue(true);
    mocks.register.mockReset().mockResolvedValue(undefined);
    mocks.purge.mockReset().mockResolvedValue(undefined);
    mocks.purgeConfirmed.mockReset().mockResolvedValue(undefined);
    mocks.signOut.mockReset().mockResolvedValue(undefined);
  });

  it('does not expose a late registration result after switching account', async () => {
    const first = deferred();
    mocks.register.mockImplementationOnce(() => first.promise);
    const { result } = renderHook(() => useFirebaseAuth());
    act(() => emit('a'));
    await waitFor(() => expect(mocks.register).toHaveBeenCalledWith('a'));
    act(() => emit('b'));
    await waitFor(() => expect(result.current.user?.id).toBe('b'));
    await act(async () => first.resolve());
    expect(result.current.user?.id).toBe('b');
    expect(result.current.loading).toBe(false);
  });

  it('does not sign out a newer account after a stale registration failure', async () => {
    const first = deferred();
    mocks.register.mockImplementationOnce(() => first.promise);
    const { result } = renderHook(() => useFirebaseAuth());
    act(() => emit('a'));
    await waitFor(() => expect(mocks.register).toHaveBeenCalledWith('a'));
    act(() => emit('b'));
    await waitFor(() => expect(result.current.user?.id).toBe('b'));
    await act(async () => first.reject(new Error('late failure')));
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(result.current.user?.id).toBe('b');
    expect(result.current.error).toBeNull();
  });

  it('discards a late owner registration on an observed logout', async () => {
    const first = deferred();
    mocks.register.mockImplementationOnce(() => first.promise);
    const { result } = renderHook(() => useFirebaseAuth());
    act(() => emit('a'));
    await waitFor(() => expect(mocks.register).toHaveBeenCalledWith('a'));
    act(() => emit(null));
    await act(async () => first.resolve());
    expect(mocks.purgeConfirmed).toHaveBeenCalledTimes(1);
    expect(result.current.user).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it('does not sign out the new Firebase account after an old purge finishes', async () => {
    const purge = deferred();
    mocks.purge.mockImplementationOnce(() => purge.promise);
    const { result } = renderHook(() => useFirebaseAuth());
    act(() => emit('a'));
    await waitFor(() => expect(result.current.user?.id).toBe('a'));
    let logout!: Promise<void>;
    act(() => { logout = result.current.signOut(); });
    expect(mocks.purge).toHaveBeenCalledWith('logout');
    act(() => emit('b'));
    await waitFor(() => expect(result.current.user?.id).toBe('b'));
    await act(async () => { purge.resolve(); await logout; });
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(result.current.user?.id).toBe('b');
  });
});
