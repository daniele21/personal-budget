# Detector command provider and deferred notification ownership

Refs #68 / Plans 18–19, #106–#107. A queued notification previously passed
the opt-in gate before enqueue but could read extras and persist after a
selection or owner change. The real listener now captures the owner lifetime
before enqueue (including active snapshot admission), rechecks it, the existing affirmative recovery-window epoch and current
selected-source opt-in on the worker before extras, and excludes purge/owner
transition through persistence and alert publication. Legacy installations
without the session field use their existing owner hash only inside the
process until same-owner registration backfills the session; no UID/hash
is emitted. A stale event is not marked processed and can be reconciled
only if still inside the current recovery window. The existing recovery
snapshot policy and parser are unchanged.

Use one process-local reentrant storage lock for privacy mutations, settings
writes, repository operations, listener admission and notification actions.
The listener main callback never waits for this lock: the rare legacy
recovery-window migration uses tryLock and fails closed if busy. Existing
ordinary settings reads and snapshot calls remain separate; no storage
lock across synchronous listener main-looper probe. Controller update
releases storage lock before recovery. Provider command serialization is
a separate monitor (native/maintenance/bulk endpoint admission), released
before detached stream I/O. This is intentionally not an OS sandbox or a
complete guarantee of delivery. Same-account re-enable or source selection change uses the existing recovery
window timestamp as an admission epoch; no new persisted generation. Equal
millisecond timestamps are not a distinct lifetime guarantee.

The actual private command provider adapter now delegates to the existing
native controller, bulk endpoint and maintenance commands through the shared
dispatcher used by the synthetic second-process provider. It refuses to
start unless a dedicated production owner has been selected and it is running
in that owner. Same UID, explicit command protocols, no CRUD or URI access
contract. It is not registered in either production or debug manifest.
Synthetic instrumentation exercises the shared dispatcher, not the
unregistered production adapter. Current real listener/storage topology
remains unchanged. The real queued notification gate is a separate
production correction within this change; no claim it fixes A56 binding.

Validation: existing exact-head STRONG gates, queued selection/owner
regressions and real synthetic-store tests for re-enable, A–B–A lifetime,
legacy backfill, fresh admission, plus nonblocking storage exclusion tests,
privacy/atomic recovery and existing listener instrumentation.
Before actual provider registration, review command/owner ordering, startup
and upgrade/rollback as one migration; test real V2 process topology and
A56 evidence required by Plan 18. No release authorization.
