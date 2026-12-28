# Android Payment Detection Runbook

## Release State

The synthetic M3-M8 path is implemented and M9 automated QA is in progress.
General release and real payment-notification processing remain blocked.

Release blockers:

- physical Google Sign-In verification on a Play-signed production build;
- Play App Signing, upload-key custody and Play Console ownership;
- production dependency audit;
- physical stock Android and OEM device matrix;
- privacy-owner lawful-basis, role-allocation and DPIA decisions;
- security, accessibility, Data Safety and Play review approval.

No real notification source or fixture may be enabled while B-002, B-003 or
B-006 in the Android progress tracker is open.

## Build Boundaries

Debug uses `com.staituned.aura.debug`, the non-production Google Services
configuration and normal debug signing. Release uses
`com.staituned.aura`; debug credentials and signing are never valid for it.

Google Services configuration is selected by Gradle build type and remains
untracked:

- `android/app/src/debug/google-services.json` must contain the
  `com.staituned.aura.debug` client;
- `android/app/src/release/google-services.json` must contain the
  `com.staituned.aura` client.

Each variant configuration must also contain its Web OAuth client. Gradle turns
that client into the native `default_web_client_id` resource used by Android
Credential Manager; the JavaScript bundle does not duplicate this identifier.

Never copy or rename one environment over the other before a build.

Before a release build:

1. Place the untracked production configuration at
   `android/app/src/release/google-services.json`; keep the independent debug
   configuration at `android/app/src/debug/google-services.json`.
2. Configure the production OAuth client for the production package and
   app-signing certificate.
3. Supply all upload-key values through the release environment:
   `AURA_ANDROID_UPLOAD_STORE_FILE`,
   `AURA_ANDROID_UPLOAD_STORE_PASSWORD`,
   `AURA_ANDROID_UPLOAD_KEY_ALIAS`, and
   `AURA_ANDROID_UPLOAD_KEY_PASSWORD`.
4. Run `npm run android:sync` to rebuild and copy the production web bundle.
   Never run `android:sync:debug` between this step and the release build.
5. Run `npm run android:verify:release-readiness`. The verifier rejects missing
   assets, production-project omissions and stale debug Firebase markers.
6. Run `npm run test:regression`, `npm run test:e2e`,
   `npm run android:test`, `npm run android:test:instrumentation`, and
   `npm run android:lint`.
7. Run `bash scripts/run-android-gradle.sh :app:bundleRelease`.

On macOS, the repository helper can keep the upload-keystore password in the
user's default Keychain instead of requiring repeated shell exports. The
current PKCS12 upload keystore uses the same password for the store and its key.
Configure it once with:

```bash
npm run android:signing:setup
```

Keychain prompts for the password directly, so it is not printed or added to
shell history. Subsequent production builds can run the sync, readiness gate
and signed bundle task with:

```bash
npm run android:bundle:release
```

The helper defaults to `~/.keystore/aura-upload.jks` and alias `aura-upload`.
Only the non-secret path and alias may be overridden through
`AURA_ANDROID_UPLOAD_STORE_FILE` and `AURA_ANDROID_UPLOAD_KEY_ALIAS`. Never put
passwords in `.env`, Gradle properties, repository files or command arguments.

The verifier reports only bounded configuration codes. It never prints
credential values. Gradle rejects every release task when any upload-key
variable is absent or the bundled WebView assets reference the debug Firebase
project. Signing material must remain outside the repository and
must follow the Play App Signing custody decision in ADR 0002.

## Synthetic Verification

Use only the repository-controlled source on the Pixel 9 Pro API 36 AVD:

```text
npm run android:simulate:wallet-notification
npm run android:simulate:wallet-notification:cleanup
npm run android:verify:listener-recovery
```

Expected path:

1. the selected synthetic package posts a bounded fixture;
2. Aura gates the package before reading extras;
3. a structured encrypted candidate is stored locally;
4. the redacted Aura notification opens the review queue;
5. confirmation writes one canonical transaction and removes candidate
   payload;
6. ignore removes payload and retains only the bounded tombstone.

Never paste notification payloads, Firebase tokens, user identifiers,
candidate fields or financial values into tickets or logs.

## Diagnostics

Intesa `EXACT` rule v4 checks the bank-specific positive phrase
`Hai pagato`, a EUR amount, and a bounded merchant introduced by `da`
or `presso`. Card details, date and time are optional; variant text between
the amount and merchant is bounded and never persisted. Intesa's optional
routing reference (such as a code containing `_` and `,Local`) and
`Hai ancora a disposizione` balance footer are matched separately and
excluded from the merchant and amount. Negative signals
(including `Non hai pagato`) take priority. If merchant is missing or
looks like card/account data, the positive payment remains `REVIEW`
and, for newly persisted candidates, posts the same private Aura alert as
`EXACT` when the Android notification channel is enabled. Missing merchant
text can be recovered conservatively from a plausible Intesa notification
title as REVIEW-only context; generic, card-like or truncated titles remain
blank. Existing pending candidates are not reparsed or re-alerted by
installing an update. Synthetic redacted fixtures cover these variants;
actual device behavior still needs verification.

The next internal detector-diagnostics update distinguishes allowlisted
payment-source callbacks **before** Aura's generation/selection gates from
selected callbacks actually processed. It also counts successful/failed active
notification snapshots and supported/selected notifications seen therein,
using only source-package metadata until the explicit source opt-in gate.

Counters are aggregate and process-local: no package names, notification text,
amounts, keys, or timestamps are persisted or sent. Native re-registration
of the same Firebase owner must not reset diagnostics or cancel valid candidate
alerts. A process restart or actual owner change still clears the counters.

If a bank notification appears in Android but Aura misses it: check
**Supported-app callbacks before Aura filters**, both **Rejected** counters,
**Supported notifications visible in snapshots**, and **Selected notifications
visible in snapshots**. Successful empty snapshots cannot prove delivery and
all zeros cannot rule out an unrecognized runtime package or Android
delivery/filtering behavior; device-side evidence remains necessary.

Safe evidence includes:

- app package and build variant;
- AVD/device model, API and build number;
- rule version, result tier and bounded counters;
- candidate workflow state without candidate content;
- release-verifier finding codes;
- test name and pass/fail state.

If detection is unavailable:

Aura treats Android notification-access permission, the effective listener
connection, listener-component generation, and Aura's payment-alert channel as
separate states. The recovery worker no longer trusts `listenerConnected=true`
by itself: every pass probes the live listener and reconciles a bounded active
snapshot. If the endpoint is absent, Aura requests binding only, subject to the
native rate limiter. An existing unresponsive endpoint can be cycled.

If the UI shows **Access upgrade needed**, the install still has only the
original listener component grant. Use **Upgrade Android access** and enable
**Aura payment detection** (not the entry marked legacy) in Android settings.
This is a one-time migration to a new component identity with fresh
all-notification filter defaults. Once V2 has been granted, Aura requests
legacy unbind and disables the legacy component locally; revoking V2 then stops
Aura rather than silently falling back to the old component. Android teardown
is asynchronous, so diagnostics must inspect the actual **Live notification
listeners** section rather than treating any historical component mention in
`dumpsys notification` as a live binding.

If a payment is missed, use **Restore payment detection** to restore and verify
the listener, or **Scan existing notifications** to request a single fresh
snapshot when connected. Both use the existing coordinator and report a
verified result only when connected and a snapshot has been reconciled. They
do not force-cycle a healthy listener. If Android does not bind, follow
**Review Android listener access**, then **Verify restoration** after returning
to Aura. If access regrant fails, restarting Android may help but is not
guaranteed. The latest verified scan displays counts of supported notifications,
eligible notifications and notifications selected for replay, not completed
processing. Pending queue and parser diagnostics are separate; an automatic
scan may have already processed the same notification.
Aura also performs a best-effort one-minute health heartbeat while the bound
listener process is alive, plus foreground and WorkManager probes, so active
selected notifications can be reconciled without waiting for a disconnect
callback. After every successful bind Aura also runs bounded follow-up
reconciliations at 1, 3, and 7 seconds because Android can report the listener
live before its active-notification snapshot has finished populating. A
confirmed missed callback triggers a fresh binding automatically.

The reconciliation window is capped to 14 days and 128 of the newest selected
notifications. Package and user-selection checks run before title/text/bigText
are read and before the 128-item cap. Existing technical fingerprints suppress
replay duplicates.

1. confirm the user is authenticated;
2. inspect whether the state is **Access upgrade needed**, **Reconnecting**,
   **Active**, or **Alerts blocked**;
3. complete the one-time V2 access upgrade if requested;
4. if the listener is reconnecting or appears stale, use **Restore payment
   detection**, or **Scan existing notifications** if a snapshot is verified;
5. confirm the supported payment app is selected;
6. confirm **Aura payment alerts** is enabled; if blocked, open the dedicated
   Android channel settings from Aura;
7. run the synthetic source;
8. verify both failure modes on the test AVD: disconnected blackout recovery and
   connected-listener missed-callback recovery;
9. run listener recovery only on the test AVD.

Do not enable WebView debugging or dynamic native content logs in a release
artifact. Do not export the candidate database.

### Local listener diagnostics

The Payment Detection settings now distinguish a bound listener (**Connected**)
from a proven payment callback. **No apps selected** is shown if the user has
enabled detection without selecting a payment source. Neither state is proof
of payment receipt.

The expandable **Local detector diagnostics** panel reports only aggregate
counters since the current sign-in/process: callbacks from selected packages,
active-notification replay attempts, processed envelopes, exact/review/ignored
matches, created/updated/duplicate outcomes, alert posts/failures, and
processing failures. No package name, source content, merchant, notification
key, financial amount or event timestamp is persisted or exposed. Counters
are deliberately reset on native account registration/logout and Android process
restart; they are not a durable event history.

Use **Refresh diagnostics** after a bank notification to fetch a new native
snapshot; the counters do not update continuously while the panel is open.
The refresh also uses Aura's existing safe listener-recovery check.

On builds with parser-reason counters, use **Ignored: negative signal**,
**Ignored: no approved pattern** and **Ignored: other parser reason** to
distinguish selected-source parser outcomes without collecting raw notifications.
The Intesa paid-EUR positive statement can coexist with a trailing balance
footer: this alone must not trigger `negative-balance`. Declines, OTP,
cancellations, missing positive patterns and unsafe merchant data still use
their existing conservative negative/review rules.

### On-device Android process lifecycle evidence (without ADB)

On compatible Android builds, **Local detector diagnostics** additionally show:

- **Current Aura process age**: a coarse duration since this Android app
  process began. A short age alongside recently reset in-memory listener
  counters supports investigating a recent process restart; it does not prove
  the listener was bound or that a foreground update caused the restart.
- **Previous Aura process exit**: a strict label derived on demand from
  Android `ActivityManager.getHistoricalProcessExitReasons` for Aura's
  default package process only. Reasons include app/native crash, ANR, low
  memory, signal, app update, component change and user/system request.
  This record may concern an earlier update or another unrelated app session;
  Android can omit or age out records.
- **Time since previous exit**: a coarse age bucket for that OS record, never
  an exact timestamp. `No OS record` means the platform returned no matching
  record, **not** that no process died. `Unavailable` means the query or
  timestamp could not be used reliably.

Android's exit-history API does **not** report the current live
NotificationManager binder, and process life does not prove notification
delivery. If the process is old while V2 starts/connections remain zero, it
supports further investigation of a service-binding failure, but cannot
attribute the fault to Samsung without platform evidence.

These are read-only, foreground-requested, **content-free fields** in the
existing bridge. They are not persisted or uploaded; no exit descriptions,
trace streams, signals, PIDs, memory stats, notification text or device
identifiers are read or exported. No new permission, background service, alarm
or force restart is involved. The existing redacted ADB procedure remains the
optional stronger OS binding investigation if a computer later becomes
available.

### Missing listener binding (incident #68, 1.0.23 observations)

If a fresh status shows `REBIND_REQUESTED` and **both successful and failed
active-notification snapshots are zero**, the listener has not verified an
active-notification read. Do not change parser rules or deduplication based on
these counters. The rebind request is an asynchronous request to Android,
not evidence that `onListenerConnected()` occurred.

On builds exposing generation-specific connection counters:

- `BIND_REQUESTED` means the effective listener endpoint was **absent** and Aura
  requested binding **without a preceding unbind**. It does not confirm an
  Android service start or callback.
- `BIND_WAITING` means a recovery probe saw the endpoint still absent but
  **did not send another bind request**: the previous process-local request is
  within a bounded 30s → 60s → 2m → 4m → 5m retry interval. The interval is
  not a promise of OS delivery or a continuously running background timer;
  WorkManager and foreground checks remain best-effort.
- `Recovery bind requests submitted` counts successful API submissions from
  the missing-endpoint recovery coordinator, while `Recovery bind requests
  deferred` counts checks suppressed by the rate limiter. Neither proves
  that the OS connected. Existing `Recovery attempts` counts every coordinator
  pass, not actual rebind requests. These counters reset on owner/process
  boundaries and the bound-listener callback clears the retry window.
- `REBIND_REQUESTED` means a registered endpoint existed but its health probe
  failed; the binding cycle was requested. An explicit user repair also
  distinguishes already-bound from not-yet-bound services.
- `V2 listener connection callbacks` and `Legacy listener connection
  callbacks` record actual `onListenerConnected()` callbacks since process
  startup or diagnostics reset. A zero does not prove access is revoked; it
  means no such callback was observed during the counter lifetime.
- `V2/Legacy listener service starts/stops` record Android `onCreate`/
  `onDestroy` events before/after the OS listener handshake. A service start
  without `onListenerConnected` narrows the failure to binding/lifecycle in
  that process; all-zero values might also reflect a process or owner reset.
  These counters cannot establish an OS root cause by themselves and contain
  no notification data.
- `Successful active-notification snapshots` > 0 confirms a bounded read.
  A read can succeed with zero eligible notifications and does **not** prove
  that future callbacks or expired tray entries will be delivered.

Check that the V2 **Aura payment detection** component is enabled under
Android Notification access and that the detector shows a fresh native status
(with no stale-refresh error); an access grant is not the same as a live binder.
If the device still shows bind requested with zero connection callbacks, capture
only redacted status and investigate live Android NotificationManager binding
state, device/OEM notification-service restrictions and service lifecycle.
Never demand a reinstall, erase candidate data, disable safety checks or log
banking notification contents. Real-device verification is tracked in
[incident #68](https://github.com/daniele21/personal-budget/issues/68) and
[R4 issue #65](https://github.com/daniele21/personal-budget/issues/65).

If a real bank notification reaches Android but these callback counters do
not increase, investigate the Android listener/OS delivery path. If callbacks
increase without candidates, investigate rules and processing/duplicate
counters. If candidates increase without alerts, check the alert counters
and notification permission/channel. A successful active-notification snapshot
does not prove Android delivered every historical callback; no recovery path
can replay an already-removed notification.

### Android grants access but V2 never starts (1.0.25 physical recurrence)

A device can display banking/Wallet notifications and show Aura's notification-access
toggle as granted while Aura reports `Reconnecting`, zero V2 service starts,
zero listener connection callbacks and zero active snapshots in the *current
diagnostic interval*. Connection and startup counters are process-local and
reset after process restart/owner change. They do not reconstruct whether a
prior session worked.

The diagnosis must distinguish the following independent, **content-free** facts:

- **Android secure-setting access list:** Aura's existing access indicator; it
  is not evidence of a bound service.
- **Android framework V2 approval:** `NotificationManager.isNotificationListenerAccessGranted`
  for Aura's exact V2 component, not the legacy component.
- **V2 component enabled:** PackageManager's effective enabled state for the
  declared service; a disabled component cannot bind.
- **Android background restricted:** ActivityManager signal; `Yes` is a reason
  to inspect device restrictions, but `No` cannot rule out vendor-specific
  power management or service binding faults.
- **Service start, connection callback, successful snapshot:** independent
  process-local milestones. A positive approval does not imply any of them.

If the secure setting indicates access but framework approval is false, open
Android notification access and confirm the **V2** component (not Aura alert
permission or the legacy entry). If approval and component enablement are true,
but no V2 start/connection occurs, an explicit **user-controlled** revoke and
regrant in Android notification-access settings may trigger the system to
reevaluate the binding. The UI routes to **Review Android listener access**
after at least three **submitted** recovery bind requests with no V2 service
start in the current process (older builds fall back to recovery-pass counts);
it must not claim those requests were successful bindings. Never claim that
a manual access regrant always fixes the issue; capture the before/after
diagnostic states. Do not automatically revoke OS access,
start a substitute accessibility or foreground service, erase data, or weaken
the account/source gate.

If still blocked, inspect Android's **live notification-listener service**
registration/binding state and device/OEM background restriction outside the
app. An Android `dumpsys notification` report contains sensitive third-party
notification content: do not upload or paste the raw dump. Preserve only
sanitized V2 component/lifecycle status, no notification bodies, keys, or
payment metadata. Treat this as REAL_ENVIRONMENT evidence in #68/#65.

## Incident Response

For suspected package-gate, cross-account, backup, log or network leakage:

1. stop the pilot and do not add new sources;
2. instruct affected testers to pause detection and revoke notification
   access;
3. preserve only redacted technical evidence;
4. classify whether confirmed ledger transactions are affected;
5. purge pending native data through the existing local-reset or
   account-boundary path;
6. require privacy and security owner review before re-enabling.

Pending candidates are disposable workflow data. Confirmed transactions are
canonical user data and must not be silently deleted.

## Rollback

Operational rollback, in increasing scope:

1. pause detection in Aura;
2. deselect every supported source;
3. revoke Aura notification access in Android settings;
4. halt the Play rollout or restore the previous signed bundle;
5. ship a release that keeps detection disabled while preserving the PWA and
   existing ledger.

Rollback must not convert candidates automatically or delete confirmed
transactions. A schema rollback is not permitted unless Room migration and
data-deletion behavior have separate tested instructions.

## Post-Release Watch

During any approved pilot, watch only aggregate, non-content signals:

- listener enabled/disabled and recovery reports;
- exact/review/ignored/accepted counts supplied manually by testers;
- duplicate prevention outcomes;
- crash/ANR reports verified to contain no financial payload;
- battery/process-management reports by device model;
- user reports of missed or false detections.

There is no remote rule update, analytics path or detection telemetry in the
approved architecture.
