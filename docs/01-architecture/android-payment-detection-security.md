# Android Payment Detection Security Boundary

## Status And Scope

This document records the M3-M8 engineering controls implemented before Aura
is allowed to read real payment notifications. It is not legal advice or a
privacy approval.

As of 2026-07-28:

- an M4 `NotificationListenerService` exists and is exercised only by a
  separate controlled synthetic test APK;
- an M5 deterministic rule engine parses only the bundled synthetic corpus;
- an M6 private Room database persists only encrypted structured candidates
  produced by that synthetic path;
- an M7 minimized Capacitor contract exposes only structured candidate fields,
  and exact synthetic matches may emit a private Aura notification whose
  private and public lock-screen variants are redacted;
- Verify carries only an opaque candidate ID into Aura; Ignore uses an
  application-private receiver and deletes the candidate without opening Aura;
- an M8 React provider keeps pending candidates outside canonical `AppData`,
  exposes explicit setup/review/delete controls, and commits only a minimized
  normal transaction after persisted read-back verification;
- no real notification content is read; tests read only one static synthetic
  title/text fixture from the controlled source APK;
- the native bridge accepts only an authenticated Firebase UID for owner
  registration and a bounded purge reason;
- real-notification work remains blocked by privacy-owner approval, the DPIA
  screening, and the M4 source-selection gate.

## Data Flow And Trust Boundaries

```mermaid
flowchart LR
    OS["Android OS notification service"] -->|"system bind only"| L["Notification listener\nM4 synthetic gate"]
    L -->|"allowlisted package; bounded fields"| R["Deterministic Kotlin rules\nM5 synthetic-only"]
    R -->|"structured candidate only"| DB["Private Room candidate store\nM6"]
    KS["Android Keystore\nHMAC + AES-GCM keys"] --> DB
    DB -->|"minimized structured DTO"| B["First-party Capacitor bridge\nM7"]
    B --> W["Bundled React WebView\nhttps://localhost"]
    W --> A["Canonical AppData transaction flow"]
    W -->|"existing auth/session only"| F["Firebase"]

    subgraph Device["Android application sandbox"]
      L
      R
      DB
      KS
      B
      W
      A
    end
```

Trust boundaries:

- Android grants notification access to the listener as a whole. The M4
  listener checks the source package and user selection before reading extras.
- Native storage is private to the application and is not an extension of
  React `AppData`.
- The WebView is untrusted input to native plugins. Candidate IDs, acceptance
  tokens, transaction UUIDs, recovery sets, and settings are validated.
  Notification text, fingerprints, rules, package names, and keys are never
  bridge inputs or outputs; acceptance secrets are returned only by the
  explicit begin-acceptance operation.
- Firebase remains the source of the authenticated UID. Detection candidates
  never enter Firebase, Gemini, analytics, crash reporting, Aura archives, or
  CSV.

## Data Lifecycle

| Phase | Data | Persistence | Deletion |
|---|---|---|---|
| M3 owner registration | Firebase UID, transient bridge input | UID is HMAC-SHA256 transformed; only the owner hash is stored | Logout, owner change, local reset, total deletion |
| Listener migration safety | Boolean that the V2 Android listener grant has been observed; no owner or notification content | Private device-local preference, excluded from backup | App-data clear/uninstall; intentionally survives owner purge so Aura never silently falls back to the legacy listener after a V2 revocation |
| M5 synthetic parsing | Internal source ID, bounded title/text/bigText and post time | Raw strings remain in memory only; only redacted process counters survive the call | References discarded after parsing; debug recovery probe removed during cleanup |
| M6-M7 candidate | Amount, EUR currency, optional merchant, timestamps and workflow metadata; minimized M7 bridge snapshot | Entire structured payload encrypted with AES-GCM in the private Room database; bridge values remain in process memory | 14-day pending retention, immediate payload deletion on ignore/accept, bounded tombstone retention, reset, logout, owner change or deletion |
| Confirmed transaction | User-reviewed normal transaction fields | Canonical React `AppData` | Existing Aura controls |

Excluded by design: OTPs, balances, card/account identifiers, raw notification
strings, Firebase/Google tokens, email, icons, images, actions and remote views.

## Listener Recovery And Missed-Notification Reconciliation

Aura does not treat the last `onListenerConnected` callback as proof of
continued health. While detection remains enabled, one native recovery
coordinator is driven by foreground status refreshes, the WorkManager fallback,
and a best-effort one-minute in-process heartbeat while the system-bound
listener process remains alive. The heartbeat holds no wake lock; WorkManager
remains the process-recreation fallback. The coordinator asks the effective
listener endpoint to perform a bounded `getActiveNotifications()` snapshot. A
successful snapshot both proves that the service can still talk to Android's
notification manager and replays any selected active notification whose posted
callback was missed. If the endpoint is absent or the snapshot fails, the
coordinator deliberately cycles that exact component with
`requestUnbind(ComponentName)` followed by `requestRebind(ComponentName)`.
A newly connected endpoint also performs bounded follow-up snapshots at 1, 3,
and 7 seconds. This covers the Android bind race where the service is already
reported live but its active-notification snapshot is still temporarily empty.
These settling probes are process-local, hold no wake lock, and reuse the same
package gate and repository idempotency boundary.

Recovery uses a stable owner-scoped window that starts at the latest
enable/source-selection boundary and never advances merely because a callback
was observed. This avoids skipping an older missed payment when a newer
notification callback arrives first. Upgraded 1.0.15 installs may seed the new
window once from the previous watermark because that timestamp already lies
inside the user's enabled period. The effective floor is still capped to the
existing 14-day pending-candidate horizon.

The active snapshot is filtered by source package and explicit user selection
before extras are read and before the 128-item cap is applied. Aura takes the
newest selected notifications first, then processes them in posting order.
During one live binding, a bounded in-memory map of 512 technical notification
keys to their latest processed post time prevents the one-minute heartbeat from
re-reading the same notification version while still allowing a newer in-place
update of the same Android notification key to be reconciled. Queued snapshot
replays recheck the same completed-version predicate inside the owner storage
serial before reading extras, so a preceding successful callback or replay
can satisfy them. Failed processing remains retryable; ordinary posted
callbacks still admit in-place updates, including equal post times. Existing
repository fingerprints remain the cross-process/rebind idempotency boundary;
raw notification strings remain parsing-only memory.

Android's notification-listener filters are OS-owned and migration APIs are
one-shot. To avoid inheriting the old alerting-only filter state, Aura declares
a new `AuraNotificationListenerServiceV2` component whose manifest defaults
include conversations, alerting, silent, and ongoing notifications. The
original component remains only as a temporary fallback for installs that
already granted it. The bridge exposes a one-time access-upgrade state; once V2
has ever been granted on the device, Aura requests legacy unbind, disables the
legacy component through PackageManager, and will not silently fall back to it
if V2 is later revoked. Runtime generation gating remains authoritative during
asynchronous Android teardown, so a late legacy callback cannot reach extras or
candidate persistence.

The payment-alert notification channel is a separate delivery surface from
listener access. Aura exposes whether that channel is blocked and can open the
channel-specific Android settings. Blocking the Aura channel does not disable
candidate detection or weaken storage/bridge controls.

## Native command boundary

The Capacitor payment plugin validates and maps bridge requests. Its native
commands are delegated to `PaymentDetectionNativeController`, which uses
application context and owns the UI-facing calls to owner registration, purge,
settings, recovery, candidate operations and status snapshots. This does not
move the listener, workers, receiver, or storage into another process.
The event bus and listener runtime remain process-local. A future process
split must move all storage owners together, replace local calls/events with
a private bounded IPC contract, and keep the same owner/opt-in and purge
semantics. No new permission, exported component or bridge payload is
introduced by the controller extraction.

## Storage process ownership

`PaymentDetectorStorageOwner` makes the current default process the explicit
owner of the production payment-detection namespace and candidate database.
The privacy/settings stores and Room provider reject access from another
process before opening these production files. The Room deletion path also
checks ownership, and package-wide Keystore deletion requires the production
process even for a synthetic namespace. This is a fail-fast invariant for
Aura's own code, not an OS sandbox between same-UID processes. Synthetic
test namespaces remain available for instrumentation; the private debug IPC
probe asserts that constructing the real owner/settings stores or acquiring
the default database from its second process fails without querying or
deleting real data.

A future migration must change the process owner and route every caller
through the detector together, not remove or bypass this guard. Production
file names, the owner/purge contract, WorkManager, listener components and
bridge payload remain unchanged.

## Owner Isolation And Purge

The Firebase UID is never stored directly in native payment-detection storage.
`OwnerKeyHasher` derives a URL-safe HMAC-SHA256 value with a non-exportable
Android Keystore key. Email and authentication tokens are not accepted.

`PaymentDetectionPrivacyStore` records a purge journal before closing and
deleting the candidate database and native preferences. An interrupted purge is
retried on plugin load and on the next owner registration. While a purge journal exists,
owner-dependent access fails closed even when a listener or worker starts
before the UI. Invalid journal values also fail closed; this guard does not
make the current storage implementation safe for concurrent multi-process access.
Long-lived settings stores resolve the current preferences instance on every
operation rather than retaining a deleted instance across owner purge. Registering a
different owner purges the previous namespace before installing the new owner
boundary.

### Completed registration readback (private IPC qualification)

The dedicated detector provider can retain one opaque completed-registration
operation ID with its existing opaque owner session in the existing private
owner preferences. The provider records it only after the native registration
endpoint returns; exact ID and current session must match. A new accepted
lifecycle command or local registration retires it, and an interrupted purge
journal immediately revokes it. All native purge reasons remove it with the
owner preferences. No UID, reason, notification content or extra preference
file; no backup, external telemetry or public bridge field. Purge completion
proof remains process-local; a missing owner does not prove that purge finished.
This is engineering qualification, not privacy/release-owner authorization
(see Plan 36 and the processing record).

Purge reasons are limited to:

- logout;
- account change;
- local reset;
- total deletion.

Total deletion also removes the HMAC and AES-GCM Keystore entries. Logout,
account change, and local reset remove local detection data but retain the
device keys. Native purge failure makes authentication fail closed rather than
opening the application under an unverified owner boundary.

## Encryption And Identifiers

- Candidate IDs are generated from 144 bits of `SecureRandom` entropy and
  encoded as unpadded Base64 URL values.
- The structured candidate payload uses AES-256-GCM with a
  non-exportable Android Keystore key.
- Schema version, candidate ID, and owner hash are authenticated as associated
  data. A mismatch produces an authentication failure.
- If the Keystore key is missing, invalidated, or unusable, encrypted candidate
  data is considered unrecoverable. The safe recovery is to purge native
  detection storage, recreate the owner boundary, and ask the user to review
  new candidates only. The application must not fall back to plaintext.

## WebView And Android Surface

- Production assets are bundled; `capacitor.config.ts` has no remote
  `server.url`.
- `AuraBridgeWebViewClient` permits privileged WebView navigation only to the
  exact Capacitor origin `https://localhost` and rejects user info, ports, and
  other origins.
- Cleartext traffic is disabled in both the manifest and network-security
  configuration.
- The web bundle and Firebase Hosting use a restrictive CSP with no
  `unsafe-eval` and no object embedding.
- Auto Backup is disabled. Legacy backup rules and Android data-extraction
  rules exclude all file, database, preference, external, and device-protected
  domains from cloud backup and device transfer.
- Aura-owned helpers and receivers are non-exported. The launcher/deep-link
  activity is the only Aura-owned exported component.
- Candidate notifications use immutable, URI-unique `PendingIntent` objects,
  `VISIBILITY_PRIVATE`, and a fully redacted public version. The URI contains
  only the custom Aura scheme and a cryptographically opaque candidate ID.
- Release builds enable R8/resource shrinking and remove `android.util.Log`
  calls. No crash-reporting or breadcrumb SDK is installed.

The repeatable safe verification is:

```bash
npm run test -- src/platform/__tests__/androidSecurityConfiguration.test.ts
npm run android:test
npm run android:test:instrumentation
ANDROID_SERIAL=<dedicated-api-36-emulator> npm run android:verify:listener-recovery
```

The first command checks source backup/extraction, CSP, runtime, bridge, and
release-hardening configuration. Instrumentation checks the effective installed
manifest, cleartext policy, component exposure, owner isolation, purge, opaque
IDs, authenticated encryption, and the synthetic exact parser path. The
recovery command is emulator-only and validates process recreation, listener
rebind, reboot and revocation using redacted counts. A transport-backed
`bmgr backupnow` is not part of routine developer verification because it can
export application data; OEM device-to-device behavior remains a physical
release gate.

## Threat Model

| Threat | Implemented control | Remaining verification |
|---|---|---|
| Wrong user sees prior local candidates | HMAC owner partition, owner-scoped Room queries, account-change purge, fail-closed registration | Physical account-switch QA |
| Interrupted or partial deletion | Persisted purge journal, startup recovery and Room close/delete | Physical interruption QA |
| Ciphertext or owner context is modified | AES-GCM with owner/ID/schema AAD and purge on unreadable payload | Physical Keystore invalidation QA |
| Keystore key is invalidated | No plaintext fallback; purge-and-recreate policy | Physical lock/reset scenarios |
| XSS invokes native APIs | Bundled allowlisted origin, CSP, narrow bridge | Ongoing dependency and UI review |
| Spoofed deep link leaks financial data | Exact scheme/host/path validation, opaque IDs, no query/fragment or financial URL values, immutable intents | Physical task-stack QA |
| Backup or device transfer exports data | `allowBackup=false` plus exhaustive exclusion rules | OEM physical transfer test |
| Logs or crashes capture candidate fields | Release log stripping; no crash SDK; raw fields absent from bridge and Room schema; M5-M7 emit no content logs | M9 physical logcat test |
| Exported component accepts app actions | Both listener component identities, FileProvider, and candidate-action receiver are non-exported; both listeners are protected by the system bind permission | Recheck every manifest change |
| Unsupported notification is inspected | Package/selection gate executes before the deferred extras extractor | Real-source review remains prohibited |
| Regex denial of service blocks listener | Bounded NFKC input, precompiled static patterns, unsafe-pattern rejection and parsing benchmark | Repeat for every approved real-source rule |
| Card/account identifier becomes merchant | Identifier-like merchant values are dropped and negative fixture coverage excludes security/account contexts | Revalidate against every approved real-source corpus |

## Controls Required In Later Milestones

M4 exposes only payment-detection listener components through the system
notification-listener binding surface. During the V2 migration there are two
non-exported component identities, both protected by
`android.permission.BIND_NOTIFICATION_LISTENER_SERVICE`: the original
component is a temporary existing-grant fallback and V2 is the current
component. Once V2 ownership is established, the legacy component is disabled
locally and any still-live legacy instance is inert until system teardown. No
application intent action is exported, and both paths keep package/selection
checks before extras. The catalog currently contains only the
separate signature-protected synthetic test APK. M5 applies
negative rules before exact/review rules, supports EUR only, and releases raw
strings after evaluation. M6 persists only encrypted structured payload, keyed
fingerprints and bounded workflow metadata; migration failure has no
destructive fallback, cleanup runs on startup/resume and WorkManager, and
persistence failure produces no Aura notification. M7 exposes a minimized
first-party bridge, validates every untrusted identifier, refreshes from Room
on cold start and resume, and uses immutable unique `PendingIntent` objects
with a `VISIBILITY_PRIVATE` notification and fully redacted public version.
M8 adds the review/edit UI and completes the idempotent acceptance protocol:
native reserves the transaction UUID, React persists and reads back the normal
transaction, and only then does native remove the candidate payload. Recovery
considers only UUIDs that the native workflow could have reserved.

The prominent disclosure must explain that Android grants broad notification
access while Aura internally processes only explicitly supported and selected
payment apps. Enabling requires a separate affirmative action; navigation,
dismissal, or an existing OS grant is not consent. The same surface must expose
pause, app deselection, Android-settings revocation, candidate deletion, local
reset, logout purge, and total deletion.

## Residual Governance Gates

- privacy owner and controller/processor role assignment;
- lawful-basis record and data inventory/RoPA update;
- DPIA screening decision;
- approved real-app fixture and redaction process;
- security-owner acceptance of the threat model;
- physical backup/device-transfer and logcat verification;
- Google Play Data Safety and disclosure review.

Until those gates are recorded, M3-M8 are an engineering foundation and not
authorization to process real financial notifications.
