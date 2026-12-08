# Actual V2 topology qualification (debug emulator only)

Refs #68/#77/#65, Plans 18–19, #107/#108. The real listener and action
receiver, real command provider, privacy/preferences/Room owner and native
controller run in the same dedicated process in an **opt-in debug build**.
Default and release builds retain the original process owner and manifest.
The Gradle property auraDetectorQualification=true selects a separate debug
manifest and matching owner resource; any release task with the property
enabled fails. No package suffix or ComponentName changes between the two
debug APKs. No production migration or release authorization.

The existing API36 host verifier first runs its full baseline and isolated
synthetic probe regressions. The CI job explicitly opts into the additional
topology experiment with --qualify-actual-topology; ordinary invocation
keeps the existing verifier. The additional experiment clears only the
Aura debug package on the dedicated disposable emulator before seeding its
synthetic fixture. On that emulator it then builds
and installs two debug topologies over the same package and synthetic
fixture, checks live system V2 binding and preserved grant and encrypted
candidate identity/payload on both upgrade and rollback, confirms the
default process cannot open real owner storage, kills the exact UI and
detector processes separately and posts from the external synthetic test
source before launching a probe, verifies actual persisted callback
counters, private maintenance commands, acceptance recovery and invalidation,
grant revocation, then stale owner change/logout rejection. The alternate
manifest excludes the original synthetic IPC probe and local-store setup
activity; the new activity additionally requires a host-created private
opt-in marker, removed in cleanup. Debug receipts are fixed synthetic
counts/booleans only (plus host-generated request ID and UI PID). Internal
fixture identity is kept only in the debug emulator's private test prefs.
Baseline topology restored and test source removed in finally. Guard against
cleanup on a device which failed dedicated-emulator validation.

Validation profile FULL / REMOTE_AUTOMATED because build selection and
existing CI execution path change. Normal JVM/lint/R8/hosted regression and
API36 instrumentation must still pass; the actual topology host verifier
adds a required migration experiment. The existing Mac host lane has no
emulator, so it cannot replace the hosted topology proof.

The qualification does not yet test Play-signed real-device migration,
physical prolonged idle, OEM binding refusal, actual auth callback
ordering, or guarantee completion of a timed-out lifecycle mutation.
Plan 18 real A56 evidence and release decision remain open. No production
Manifest switch, personal-data experiment, or root-cause claim.

## First qualification run and correction

Exact HEAD 35f468e, hosted 48122398909: JVM/lint, release smoke, Web and
70 Android instrumentation tests passed. Baseline/isolated probes passed;
actual V2 upgrade and persistence after UI process death passed. Failure
occurred after detector termination in the broad probe/receipt stage.
The original receipt path did a second candidate listing plus a separate
candidate get, and every observation registered the owner again (which
signals WorkManager). Shared bounded IPC admission contention is plausible,
not established by the available logs. Match the real adapter's one serial
endpoint per UI process; register the synthetic owner once per endpoint.
Read the candidate snapshot once per normal probe; exercise explicit get
and refreshed list after acceptance recovery. Require the same UI process
across detector death so the existing client must retain its session.
Split diagnostic stages and classify exceptions by fixed codes; no
read or mutation replay, timeout increase, or weakened persistence/grant
assertion. All qualification gates remain required on the corrected head.

## Second qualification run: isolate maintenance admission

Exact HEAD 890dcbe, hosted 48125241379: all normal gates, baseline and
isolated probes, actual topology upgrade, UI death, detector death,
acceptance recovery/invalidation, revoke and rollback passed. Final owner
transition failed with BULK_UNAVAILABLE. Mac succeeded. Logs did not
identify whether it was before or after the transition. A structural
admission defect exists: recovery worker, cleanup worker, scheduler and UI
share one worker and one queued request, so two background calls can
reject an owner command immediately. Split into two fixed process-wide
lanes (one worker plus one queued each); small and bulk commands still
share their command lane, maintenance shares its separate lane. Detector
owner-command serialization remains unchanged, so this is not concurrent
owner mutation or a guarantee against a server-side stall. No extra
threads on timeout, no replay, no changed deadlines. Unit test saturates
maintenance and checks command admission. Actual owner-stage receipt now
classifies fixed failure categories and exact stages. Stale mutation/purge
must be explicitly rejected by server owner-session check, not merely fail
transport; synthetic instrumentation verifies the same. No assertion
weakened. This addresses an identified design defect; causality for the
previous BULK_UNAVAILABLE remains to be confirmed on the new exact head.
