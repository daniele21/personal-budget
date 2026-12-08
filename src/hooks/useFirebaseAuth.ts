/**
 * useFirebaseAuth — manages Firebase Authentication state.
 *
 * Listens to `onAuthStateChanged` and maps Firebase User → app User type.
 * Provides signInWithGoogle and signOut actions.
 * Returns loading state for the initial auth check.
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import {
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signOut as firebaseSignOut,
  deleteUser,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  type User as FirebaseUser,
} from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import { isEmailAllowed, isAdmin } from '../lib/allowedUsers';
import { PRIMARY_ADMIN_EMAIL } from '../config/adminAccess';
import {
  createGoogleAuthDiagnostic,
  formatGoogleAuthDiagnostic,
  type GoogleAuthStage,
} from '../auth/authDiagnostics';
import { signInWithGoogleForPlatform } from '../auth/googleAuthOrchestrator';
import type { AuthRuntimeState } from '../auth/AuthRuntime';
import { getPlatformCapabilities } from '../platform/platformCapabilities';
import { NativeGoogleAuth } from '../platform/nativeGoogleAuth';
import {
  purgeNativePaymentData,
  purgeConfirmedNativePaymentOwner,
  registerNativePaymentOwner,
} from '../platform/nativeDataLifecycle';
import type { User } from '../types';

function mapFirebaseUser(fbUser: FirebaseUser): User {
  return {
    id: fbUser.uid,
    name: fbUser.displayName || 'User',
    email: fbUser.email || '',
    photoUrl: fbUser.photoURL || '',
  };
}

export function useFirebaseAuth(): AuthRuntimeState {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [adminFlag, setAdminFlag] = useState(false);

  // A Firebase callback is not a serialized transaction. Fence UI results and
  // destructive follow-up actions by the latest observed auth lifetime.
  const authGeneration = useRef(0);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      const uid = fbUser?.uid;
      if (auth.currentUser?.uid !== uid) return;
      const generation = ++authGeneration.current;
      const isCurrent = () =>
        authGeneration.current === generation && auth.currentUser?.uid === uid;

      setUser(null);
      setAdminFlag(false);
      // Do not unmount the account-deletion completion screen on a null event.
      setLoading(Boolean(fbUser));

      const rejectAccount = async (message: string) => {
        if (!isCurrent()) return;
        setError(message);
        try {
          await firebaseSignOut(auth);
        } catch {
          // The authenticated UI stays closed even if Firebase sign-out fails.
        }
      };

      void (async () => {
        try {
          if (!fbUser) {
            // Explicit logout/deletion already cleared the confirmed owner.
            // A spontaneous null event must also retire a confirmed owner.
            await purgeConfirmedNativePaymentOwner();
            return;
          }

          const email = fbUser.email || '';
          let allowed: boolean;
          try {
            allowed = await isEmailAllowed(email);
          } catch {
            if (!isCurrent()) return;
            if (!isAdmin(email)) {
              await rejectAccount('Unable to verify access. Please try again later.');
              return;
            }
            allowed = true;
          }
          if (!isCurrent()) return;
          if (!allowed) {
            await rejectAccount(
              `Your account does not have access. Contact ${PRIMARY_ADMIN_EMAIL} to request it.`,
            );
            return;
          }

          try {
            await registerNativePaymentOwner(fbUser.uid);
          } catch {
            await rejectAccount('Unable to prepare secure Android storage.');
            return;
          }
          if (!isCurrent()) return;
          setUser(mapFirebaseUser(fbUser));
          setAdminFlag(isAdmin(email));
          setError(null);
        } catch {
          if (isCurrent()) setError('Unable to clear secure Android storage.');
        } finally {
          if (isCurrent()) setLoading(false);
        }
      })();
    });
    return () => {
      ++authGeneration.current;
      unsubscribe();
    };
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setError(null);
    let diagnosticStage: GoogleAuthStage = 'runtime_detection';
    try {
      const { platform } = getPlatformCapabilities();
      diagnosticStage =
        platform === 'android' ? 'android_configuration' : 'web_popup';
      await signInWithGoogleForPlatform(
        platform,
        {
          webPopupSignIn: async () => {
            diagnosticStage = 'web_popup';
            await signInWithPopup(auth, googleProvider);
          },
          nativeCredentialSignIn: async () => {
            diagnosticStage = 'credential_manager';
            const result = await NativeGoogleAuth.signIn();
            return result.idToken;
          },
          firebaseIdTokenSignIn: async (idToken) => {
            diagnosticStage = 'firebase_exchange';
            const credential = GoogleAuthProvider.credential(idToken);
            await signInWithCredential(auth, credential);
          },
        },
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Sign-in failed';
      setError(message);
      console.error(
        '[Auth] Google sign-in failed ' +
          formatGoogleAuthDiagnostic(
            createGoogleAuthDiagnostic(diagnosticStage, err),
          ),
      );
    }
  }, []);

  const signOut = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const generation = ++authGeneration.current;
    const isCurrent = () =>
      authGeneration.current === generation && auth.currentUser?.uid === uid;
    setError(null);
    setLoading(true);
    try {
      await purgeNativePaymentData('logout');
      // A newer Firebase account must not be signed out by this old request.
      if (!isCurrent()) return;
      await firebaseSignOut(auth);
      if (!auth.currentUser && getPlatformCapabilities().platform === 'android') {
        await NativeGoogleAuth.signOut().catch(() => undefined);
      }
      if (!auth.currentUser && authGeneration.current === generation) {
        setUser(null);
        setAdminFlag(false);
      }
    } catch (err: unknown) {
      if (!isCurrent()) return;
      const message = err instanceof Error ? err.message : 'Sign-out failed';
      setError(message);
      console.error(
        '[Auth] Sign-out failed ' +
          formatGoogleAuthDiagnostic(
            createGoogleAuthDiagnostic('sign_out', err),
          ),
      );
    } finally {
      if (authGeneration.current === generation) {
        if (auth.currentUser?.uid !== uid) {
          setUser(null);
          setAdminFlag(false);
        }
        setLoading(false);
      }
    }
  }, []);

  const reauthenticateForAccountDeletion = useCallback(async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('No authenticated account is available.');

    if (getPlatformCapabilities().platform === 'android') {
      const result = await NativeGoogleAuth.signIn();
      if (!result.idToken.trim()) throw new Error('Google reauthentication returned an empty credential.');
      await reauthenticateWithCredential(
        currentUser,
        GoogleAuthProvider.credential(result.idToken),
      );
      return;
    }

    await reauthenticateWithPopup(currentUser, googleProvider);
  }, []);

  const deleteAuthIdentity = useCallback(async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('No authenticated account is available.');
    await deleteUser(currentUser);
    if (!auth.currentUser && getPlatformCapabilities().platform === 'android') {
      await NativeGoogleAuth.signOut().catch(() => undefined);
    }
    if (!auth.currentUser) {
      setUser(null);
      setAdminFlag(false);
    }
  }, []);

  return {
    user,
    loading,
    error,
    isAdmin: adminFlag,
    signInWithGoogle,
    signOut,
    reauthenticateForAccountDeletion,
    deleteAuthIdentity,
  };
}
