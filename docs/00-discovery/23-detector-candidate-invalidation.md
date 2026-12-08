# Detector candidate invalidation channel

Refs #68 and Plan 19. Production event boundary preparation, not a
production process switch or a fix for Samsung binding.

The existing same-process bus retains exact reason and optional candidate ID.
All three production publishers (listener, native commands and notification
action receiver) now pass an application context. Only an event published
outside the default UI process schedules a content-free invalidation; a 100 ms
coalescing window avoids a broadcast storm from bulk acceptance recovery.
The dynamic UI receiver is non-exported, package-scoped, validates the action
and rejects any payload. It is registered during plugin load and removed on
destruction, with an idempotent close. No new manifest component, permission,
persistent event storage or raw notification/financial payload.

Remote invalidation maps to the existing candidateChanged event with reason
updated and no ID. This is intentionally a generic refresh hint, not a claim
that a particular candidate was updated. The actual consumer already ignores
event payload and re-reads authoritative candidate state on notification,
initial attachment and app resume. Local event payloads remain unchanged.
Hints can be lost when either process dies; initial/resume reconciliation is
required, not an exactly-once delivery promise. Failure to send a hint does
not roll back or replay an already committed candidate mutation.

The private debug provider sends fixed synthetic invalidations from the
actual second process; instrumentation covers cross-process receipt, payload
rejection, local event compatibility and subscription lifetime. No production
storage is touched by the test. The actual production detector still lives in
the default process, so the remote path is dormant outside debug tests until
the full IPC/storage migration. Plan 18's live-device evidence gate remains.
