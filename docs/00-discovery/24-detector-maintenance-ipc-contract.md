# Maintenance IPC contract and bounded client

Refs #68, Plan 19 and PR #98. Stack on the maintenance boundary extraction.
Local and remote implementations expose the same three typed commands:
recoveryScheduling, recoverListener, cleanupCandidates. The fixed versioned
protocol checks the calling UID, exact method, null arg and version-only
Bundle before constructing an endpoint. Only enum outcome names return.
The client validates the private same-package, same-UID, non-exported provider
and expected distinct process before acquiring an unstable provider client.
It refuses UI-looper calls, closes the client, and has no local fallback.

A process-wide single blocking lane has one queued slot, a 5-second default
deadline (including queue time), and no retry. If Binder ignores cancellation,
the lane remains bounded rather than spawning replacements. On unavailable,
malformed or timed-out replies, preserve existing recovery schedules, return
FAILED for recovery and UNAVAILABLE for cleanup (workers already retry these).
A delivered operation may still finish after a timeout; no replay occurs
inside this transport. Tests exercise full remote calls through the actual
debug provider, synthetic owner state, invalid shape, absent/wrong provider,
main-thread refusal and a deliberately stalled call.

The debug endpoint reads only the existing synthetic namespace and uses fixed
recovery/cleanup outcomes. It does not execute actual production maintenance
in the second process. Production WorkManager still selects its local endpoint.
Before switching to the remote client, route scheduler reads off main, handle
freshness of async scheduling decisions and process-specific WorkManager
ownership, add the production provider and migrate the real storage/listener
together. Candidate list streaming, mutation result reconciliation and the
real A56 binding evidence gate remain open. No manifest or release changes.
