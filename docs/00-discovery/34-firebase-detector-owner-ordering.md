# Firebase auth / detector lifecycle ordering

Refs #68/#65/#109; Plans 18–19 and 30/33.

The debug topology qualifies native owner fencing, but the real Firebase
observer previously allowed overlapping async callbacks to publish an old
account or sign out a newer one. Fence observer results and logout
continuations by an auth generation and current Firebase UID. Hide the
authenticated UI while the new owner is being prepared. The shared native
lifecycle boundary serializes registration/purge across auth, reset and
deletion callers. A null Firebase event retires only an acknowledged owner
in the current WebView lifetime; an explicit successful purge makes this a
no-op. A lost/rejected lifecycle reply is uncertain, never an automatic
replay or evidence of successful native state. Account deletion's completion
route is not replaced by a loading screen on a null auth event.

Tests exercise the actual hook with controlled Firebase callbacks and the
native lifecycle boundary with deferred plugin promises: stale success and
failure, logout during registration, logout superseded by account change,
ordered native mutation admission, duplicate and uncertain purge avoidance.

Scope STRONG / REMOTE_AUTOMATED: shared auth/Capacitor lifecycle and privacy
boundary; existing hosted JVM/lint, release/R8, API36 recovery and Web
regression/E2E gates on exact HEAD. No build/Manifest changes. No real Firebase
project or personal credentials in automated tests. The mocked callback and
bridge tests are not a full Firebase/WebView/emulator auth qualification.

Remaining: reconciliation of a delivered mutation with a lost reply and cold
startup without a confirmed owner; review candidate/UI auth generation at
consumer boundaries and deletion/reset concurrency; actual Firebase/Capacitor
integration; Plan 18 live A56 binding evidence and release-owner decision.
Do not enable the isolated topology in release or publish from this slice.
