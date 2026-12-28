# Android Payment Detection M9 Release Acceptance

## Decision

Current decision: **not ready for general release or real-user pilot**.

M9 automated and synthetic engineering gates are complete. This record separates
repeatable engineering evidence from physical, legal and owner approvals that
cannot be inferred from an emulator.

## Automated Evidence — 2026-07-28

The table below is historical evidence for the 2026-07-28 baseline. The
2026-09-26 listener-reliability hardening changes listener filters/rebind,
Room reuse after purge and the recovery verifier itself, so listener/lifecycle,
instrumentation and affected regression gates require a new exact-HEAD run
before they can be treated as current evidence.

| Gate | Result | Evidence |
|---|---|---|
| TypeScript | Pass | `npm run lint` |
| Vitest | Pass | 83 files, 378 tests |
| Production web build | Pass | Vite 6.4.3 |
| Web/PWA E2E | Pass | 31/31 on Chromium, WebKit, mobile Chromium/WebKit and PWA after fixture/route repair |
| Gradle unit | Pass | `:app:testDebugUnitTest` |
| Android instrumentation | Historical pass; exact-HEAD rerun required | 34 tests passed on the 2026-07-28 baseline. Current code adds a regression for reopening Room after purge and changes the listener lifecycle, so instrumentation must be rerun on the current HEAD. |
| Android lint | Pass | 141 tasks |
| Package visibility and notification permission | Pass, emulator | Covered by API 36 manifest/instrumentation assertions |
| Listener and lifecycle recovery | Historical pass; exact-HEAD rerun required | 2026-07-28 baseline passed process recreation, rebind, reboot and revoke/regrant. The 2026-09-26 verifier now requires detection before any Aura UI restart, so prior evidence does not validate the current branch. |
| Rule corpus | Pass, synthetic | Duplicates, semantic dedupe, absent merchant, unsupported currency, OTP, decline, cancellation, balance and promotion |
| Owner lifecycle | Pass, engineering | Logout, owner change, reset, purge journal and encrypted Room boundary |
| Detection network surface | Pass, structural | Native and React detection paths contain no network, Firebase, Gemini, analytics or content-log call |
| Google Services variant boundary | Pass, configuration | Debug and release JSON files are selected from separate Gradle source sets; the verifier and Gradle release gate reject stale WebView assets containing the debug Firebase project without logging configuration values |
| Release build | Blocked as designed | Upload-key environment remains external and required |
| Dependency audit | Blocked | 13 advisories remain; npm offers only breaking/unsafe forced changes for the production high findings |

## Compatibility Expansion — Issue #127 (2026-12-28)

Candidate minimum API 28, target/compile API 36. Aura 1.0.37 qualified API 30 and 36; that evidence does not establish API 28/29 support. The exact candidate must pass instrumentation and listener recovery on API 28, 29, 30 and 36 (including actual topology qualification on API 36). Verify the signed AAB manifest and Play Device Catalog for all Redmi Note 8 Pro variants (SDK 28–30). On representative physical Android 9/10/11 devices including Redmi/MIUI, verify install/update, Google login, manual entry and imports, current compatible WebView provider (Chrome on Android 9 where applicable), listener consent, background restriction, Restore, active notification replay, no duplicate candidates and process-death/reboot recovery. On API 28/29 previous-process OS exit history is UNAVAILABLE; current process age remains available. Do not waive privacy, encryption or owner isolation. Old device security patches remain an OS risk; do not claim physical compatibility until the device passes. APIs below 28 remain outside this increment.

## Physical Matrix — Required

| Scenario | Stock Android 16 | OEM Android 16 | Status |
|---|---|---|---|
| Install signed internal build | Required | Required | Open |
| Google login, resume and account switch | Required | Required | Open |
| App closed/process kill/reboot | Required | Required | Open |
| Listener revoke/regrant | Required | Required | Open |
| Lock-screen public/private notification | Required | Required | Open |
| Background restrictions/battery management | Required | Required | Open |
| Cloud backup and device-to-device transfer attempt | Required | Required | Open |
| Detection-path network capture | Required | Required | Open |
| Release logcat inspection | Required | Required | Open |
| Keystore invalidation and database failure | Required | Required | Open |
| TalkBack and switch/keyboard focus | Required | Required | Open |
| 320/360/390/430 WebView widths | Required | Required | Open |
| Light/dark and reduced motion | Required | Required | Open |

The Pixel 9 Pro AVD is useful synthetic evidence but is not a physical stock
device and cannot satisfy either physical column.

## Security And Privacy Review

Engineering review confirms:

- bundled WebView assets, exact local origin and no remote `server.url`;
- minimized bridge DTOs and bounded opaque arguments;
- package selection gate before extras;
- local AES-GCM/HMAC storage with owner isolation;
- redacted private/public Aura notifications;
- no detection network, analytics, Firebase, Gemini, archive or backup route in
  the implemented code;
- fail-closed external release signing and distinct debug/production packages.

Still open:

- physical network/log/backup proof;
- dependency advisories;
- security-owner approval;
- production signing and physical Google Sign-In evidence from a Play-installed build;
- privacy policy, role, lawful basis, DPIA and data inventory approval;
- whole-app Data Safety and current Play policy review.

The current Google Play User Data, prominent-disclosure, Spyware and Data
Safety guidance was reviewed on 2026-07-28. The implemented disclosure now
states purpose, data types, local handling and user controls with distinct
agree/decline actions. Actual Play approval and a submission-date policy
recheck remain external release gates.

## Rollback Acceptance

The operational sequence is documented in
[`android-payment-detection-runbook.md`](../03-operations/android-payment-detection-runbook.md).
A release owner must rehearse pause, deselection, OS revocation and Play rollout
halt on the signed internal build. The rehearsal must prove that confirmed
transactions remain intact and pending native workflow data can be purged.

## Exit Gate

M9 can close only when:

- the automated suite remains green;
- a signed production-like internal bundle passes both physical device
  columns;
- network, logcat, backup/D2D, accessibility and failure-path evidence is
  attached;
- the dependency blocker is resolved or formally risk-accepted by the
  security owner with a dated remediation;
- privacy, security and release owners sign the applicable records.
