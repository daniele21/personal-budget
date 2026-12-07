# Detector maintenance boundary — production preparation

Refs #68 and Plan 19. This is a behavior-preserving boundary extraction for
the current default process, not an isolated production listener or an OEM fix.

The recovery coordinator remains the sole owner of binding/probe decisions;
its implementation is moved unchanged into its own file. Recovery worker and
scheduler delegate to PaymentDetectorMaintenanceCommands. Candidate cleanup
worker delegates to that same endpoint. The adapter does not read preferences,
open Room or inspect runtime endpoints. Unique WorkManager names, intervals
and existing recovery backoff/cancel semantics remain unchanged. A missing
owner/paused setting explicitly disables recovery; an unavailable setting
read preserves existing schedules. Cleanup without an owner completes without
opening Room; failure opening/reading the owner retries, existing repository
cleanup failures remain terminal as before. No data or exception strings are
returned from the endpoint.

Instrumentation tests the owner/opt-in/logout boundary, including the actual
maintenance commands, without scheduling new listener work. Static source
guards follow the moved coordinator and continue asserting all former
invariants, plus forbid direct worker storage/runtime access.

Next: route these small fixed maintenance commands through the private
production IPC client, keep WorkManager single-owner in the default process,
route scheduler notifications back to that process and preserve retry on
transport failures. Candidate invalidation, full bridge/owner routing and
production process switch are still open. Plan 18's real A56 evidence gate
remains; no production Manifest, grants or release changes.
