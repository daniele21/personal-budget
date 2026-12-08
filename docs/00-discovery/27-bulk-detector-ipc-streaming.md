# Bulk controller IPC: bounded streaming transport

Refs #68, Plans 18–19, #96, #97, #100 and #102. Production source contract
for the two bulk operations, shared with the local controller. The actual
production provider/remote controller selection is not yet enabled.

The complete 10,000-ID recovery request uses the existing versioned
read-only shared-memory UUID frame, moved unchanged in format into main.
The response uses a client-owned anonymous pipe (descriptor only in Binder).
Same UID, exact method/version/keys, descriptor type/access mode and complete
ID input are checked before reserving a single writer slot and invoking the
endpoint. If busy, reject before mutation. The owner returns a materialized
list or its single atomic recovery result once, then a bounded writer sends
the detached result without holding the repository lock. No response-sized
SharedMemory allocation, no file persistence, no 4 MiB or 100,000-item
product cap, no response-size retry. Individual record fields remain
bounded; counts do not drive preallocation. Duplicates, overlapping recovery
sets, invalid record, missing footer, truncation or trailing bytes fail
closed, never return a partial list. Both ends close descriptors; nonblocking
poll uses an absolute 25-second pipe deadline, outer client 30 seconds
(including queue time), and a single process-wide bounded blocking lane.
A delivered mutation may commit despite lost response; reconcile before
retry. The shared private-provider identity check is used by maintenance
and bulk clients, with no UI-looper call or fallback to local storage.

Tests use the actual debug second process: 16,384 fixed synthetic candidate
records (not production data or a real repository list), and one real atomic
recovery in the isolated synthetic repository with the full request limit,
then check persisted counts. Instrumentation also exercises discarded recovery
responses and pipe read/write deadlines with an unresponsive peer. JVM framing
tests cover >4 MiB/100,000 IDs,
malformed counts, truncation and trailing bytes. Existing experiments remain.

Before production adoption, route all controller operations through the same
owner/command ordering boundary, ensure account-change/owner invalidation
across snapshots and response loss, complete exact-head emulator validation, and connect scheduler signals to the default process. Large
responses still materialize the typed list in the client (as the existing
bridge requires); transport is bounded by the deadline, not a promise of
unlimited memory. No production manifest/storage-owner change or release;
A56 evidence gate remains.
