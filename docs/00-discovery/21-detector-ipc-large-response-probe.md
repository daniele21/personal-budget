# Detector IPC — large response transport feasibility

Refs #68, Plan 19, and the independent atomic recovery request experiment (#96).
This is a debug-only transport experiment. Production V2, Manifest, owner,
database, WebView adapter, workers and user grants are unchanged.

The existing private same-UID provider accepts two fixed read-only synthetic
response commands. A client-owned SharedMemory allocation crosses Binder,
the remote process writes a versioned frame and drops its writable mapping,
then protects the allocation read-only. Only status and exact byte count
return in the Bundle. Both ends close their own descriptor. A short buffer
returns BUFFER_TOO_SMALL and required bytes without returning a partial
result. A malformed request fails closed. No file, real database row, token
or notification is read or written.

Candidate frames reuse the existing CandidatePayloadCodec and preserve each
record's ID, source, payload, timestamps, tier and pending state. Recovery
frames preserve both disjoint candidate ID sets. Tests exercise full
round trips of 4096 synthetic candidate records (including max-length Unicode
merchant and absent merchant) and 50,000 synthetic recovery result IDs, both
larger than the Binder transaction buffer, from an actual second process.
Tests also cover empty candidates, duplicate IDs, overlapping recovery sets,
truncation, trailing bytes, short/oversized buffers and invalid protocol version.

The 4 MiB/100,000 item ceilings are experimental allocation guards, **not**
a new product limit. The current unbounded product candidate list requires
a bounded paging or descriptor streaming design before adoption. This
experiment does not resolve a consistent snapshot across owner change,
atomic mutation response loss, cancellation or client deadlines. Never retry
a delivered acceptance mutation just because a response buffer is too small;
reconcile durable state. Retain the 19-method bridge contract, review-before-
ledger and Plan 18's real-device evidence gate. No production migration or
release authorized.
