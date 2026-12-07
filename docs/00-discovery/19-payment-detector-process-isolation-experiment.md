# P0 detector process isolation — private IPC experiment

**Date:** 2026-12-02
**Status:** Experimental debug-only slice; not a production fix or release authorization
**Incident:** [#68](https://github.com/daniele21/personal-budget/issues/68)
**Binding evidence gate:** [Plan 18](./18-samsung-a56-listener-binding-execution-plan.md)
**Related:** [#89](https://github.com/daniele21/personal-budget/pull/89), native command boundary

## Evidence and decision

The exact-head Android API 36 host test in #86 verified process recreation,
background rebind, posted callback, reboot and revocation without a production
listener change. It does not reproduce the Samsung missing-binding symptom.
Plan 18 still requires live Galaxy A56 framework evidence before selecting a
production correction. The default process currently combines the WebView,
listener, recovery, storage and UI command adapter. A separate detector process
is an engineering hypothesis, not a way to force an OEM to bind.

This experiment tests a private Android ContentProvider command transport in
a real second process without changing the product manifest, listener component,
storage owners, notification privileges, bridge API, or worker scheduling.

## Implemented slice

- Debug manifest declares an unexported provider in
  `:payment_detector_ipc_probe`; no URI grants. Same UID checked at each call.
- Version 1 accepts only fixed register, enable, disable, status and purge
  state commands with a version field, plus a separate read-only recovery-ID
  payload probe. No arbitrary owner IDs, packages, notification bodies
  or financial data. The provider alone owns a separate synthetic namespace;
  it uses the real native privacy and settings stores but does not touch the
  default namespace, production candidate database or key deletion.
- Commands serialize on one local lock. Invalid versions, unknown methods and
  extra fields fail closed before mutation; owner-less enable is rejected.
- The instrumentation test checks distinct PIDs and manifest privacy, exercises
  opt-in and purge, kills only the verified debug provider process on the
  dedicated emulator, and reacquires an unstable client for a read-only status
  reconciliation. Mutations are never automatically replayed. Debug PID is used
  solely to assert process death and is not part of a production DTO.
- The read-only recovery-ID transport probe transfers the complete existing
  10,000-ID input limit as a bounded shared-memory descriptor (8-byte header
  plus 16 bytes per UUID, at most 160,008 bytes). A single native validator
  preserves the existing bridge's UUID format, limit, normalization and
  deduplication. The sender drops write mappings and protects the region
  read-only before transfer; the receiver validates size, format, count and
  every UUID, closes the mapping and descriptor, and returns only the count.
  Tests exercise actual cross-process transfer at the full limit, empty input,
  duplicate/case normalization, malformed and oversized payloads. This does
  not call the repository or alter recovery transactions; real atomic
  recovery and candidate-list response transport remain to be integrated.
- All instrumentation, JVM/lint, web regression/E2E and release/R8 gates are
  required on the exact branch head. Source guards enforce debug-only exposure.

## Second experiment: real isolated listener binding

The debug variant additionally declares a separate, system-bound synthetic-only
listener in the same private process as the experimental provider. It reuses
the production gate, bounded envelope reader, rule engine and encrypted
candidate repository with the **synthetic namespace only**. No real payment
source, candidate alert, production database or production V2 listener is
involved. The host verifier revokes the existing listeners before granting
the experimental one, verifies distinct PIDs and a live framework binding,
terminates only the default process (hosting the debug setup Activity, not a
running WebView), posts a payment from the external test
APK, and requires a fresh redacted persistence receipt from the original
detector PID. It then terminates the detector PID, waits for system rebind
with a different PID, and posts again. The second post uses the existing
fixture notification ID and proves callback processing with accessible durable
candidate state, not creation of a second distinct ledger transaction. The receipt contains only PID and
counts, never notification content or candidate IDs. The experiment is
emulator-only, cleans up its own synthetic namespace and does not prove
production V2/WorkManager/bridge integration or Samsung reliability.

## Third experiment: atomic acceptance recovery over private IPC

A dedicated debug storage command boundary enforces the isolated process,
fixed synthetic namespace and shared listener lock. The provider remains a
transport adapter without direct candidate repository access. The existing
full-size recovery-ID descriptor is applied to the real
encrypted repository in the synthetic namespace only. A fixed synthetic
fixture creates two accepting candidates; the caller sends 10,000 validated
UUIDs, including one reserved transaction ID. The repository's existing
transaction completes one candidate and returns the other to pending. A
fresh private client reads aggregate persisted state. Malformed descriptors
and versions must leave both reservations untouched, and missing owner
rejects mutation. No production candidate data, alerts or raw notification
content is used. Responses contain counts (and one synthetic reservation UUID
for test setup); the production recovery-result and candidate-list response
transport remain unresolved. No automatic replay after a lost response.

## Production integration contract (not implemented)

| Boundary | Required ownership / behavior |
|---|---|
| UI adapter | Retain the current 19 bridge methods, payload and error contract. No direct storage or listener runtime access. Launch permission/settings UI locally. |
| Detector process | Existing V2 and legacy components, native command controller, settings, privacy/purge journal, Room provider, event publisher, listener runtime, access migration preference and candidate alert actions share one process. No cross-process SharedPreferences or Room close/delete race. |
| Private IPC | Non-exported same-UID endpoint; explicit versioned allowlist, strict validation on server, bounded payloads, off-main calls, bounded waits and clear disconnect/error mapping. No arbitrary command reflection. A timeout does not cancel a delivered mutation; read/reconcile before retry. |
| Candidate transport | Current pending list has no SQL limit and recoverAcceptance accepts up to 10,000 transaction IDs. Do not copy these wholesale into a single Binder Bundle or silently truncate; use bounded pagination or private descriptor transport while preserving atomic acceptance semantics. The debug recovery-ID transport and atomic synthetic repository proof cover requests; candidate and recovery-result responses remain open. |
| Recovery and cleanup | WorkManager stays with one scheduler owner in the default process unless explicitly migrated using supported multiprocess configuration. Workers route detector operations through IPC, never open detector storage locally. On disconnect, retry according to existing policy; do not treat transport failure as opt-out. |
| Events | Same-process event bus remains inside detector. Notify UI of invalidation without raw financial data; UI re-reads on resume or reattachment. Preserve candidate acceptance and owner-change semantics. |
| Diagnostics | Use detector-specific process identity and observed framework callbacks, not UI process age or UI-local counters. Distinguish IPC unavailable, missing bind, and connected snapshot evidence. |
| Migration | Keep package, component names, grants, existing private files, recovery window and encrypted candidates. Stop all competing storage owners before switching. Test update/rollback, interrupted purge, account change and revoked grant. |

Android Binder has a shared limited transaction buffer; the candidate list and
acceptance recovery require separate size/atomicity design. Use
[Android Binder payload guidance](https://developer.android.com/reference/android/os/TransactionTooLargeException)
[Android shared-memory API](https://developer.android.com/reference/android/os/SharedMemory),
and [unstable provider client lifecycle](https://developer.android.com/reference/android/content/ContentResolver#acquireUnstableContentProviderClient(java.lang.String)).
The debug listener experiment tests real framework binding and synthetic
persistence across process death, not survival of the production V2 service.
The actual production listener is deliberately not moved yet.

## Next acceptance

1. #89 merged after fresh-base STRONG evidence. Review the production IPC
   boundary and owner routing as a single coherent change.
2. Validate the new debug-only isolated listener verifier. Repeat its process
   death assertions for the actual V2 service once the production IPC and
   ownership migration are implemented and the binding evidence gate closes.
3. Require privacy/owner migration, logout, event delivery, payload size,
   disconnect/retry, recovery worker and R8 coverage.
4. Production Manifest switch and Play Internal Testing qualification remain
   gated by Plan 18's real-device evidence and explicit release decision.
