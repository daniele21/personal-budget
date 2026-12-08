# Detector IPC owner lifetime fence

Refs #68 / Plans 18–19, #103–#105. Advance both private wire versions to
2 (no production remote consumer is active). Keep the 19 public Capacitor
methods unchanged. The owner store persists an opaque random lifetime ID
beside the existing owner hash; successful same-owner registration
backfills older installations without clearing data and preserves the ID
across detector process restart. Account change, logout, reset and the purge
journal invalidate that lifetime. No raw UID or owner hash is returned.

Owner-dependent settings, repair, candidate and acceptance commands require
the current lifetime. The server validates it under the same owner-command
lock as registration/purge and endpoint invocation. The bulk command takes
its detached snapshot or completes its transaction under that lock, then
releases it before streaming; the client verifies the current server session
again before exposing the decoded result. Client-local generation invalidates
outstanding results before an auth transition, even for same-owner
registration; failed transitions stay closed and are never automatically
replayed. A stale bound client cannot purge a newer owner. Preserve explicit
cold lifecycle purge with no prior session, as in the local bridge; after
a successful cold purge expect no owner rather than authorizing repeated
unconditional deletion. Unscoped capability/access/diagnostic commands carry
no candidate payload. A lost mutation reply remains uncertain, not success.

Debug tests exercise actual isolated owner transitions, stale settings and
bulk recovery requests, stale logout and A–B–A lifetime change. The existing
bulk fixture explicitly re-registers after its purge. Storage tests cover
same-owner cold read and backfill without dropping settings. Pure gate tests
cover stale result invalidation, failed transition and repeated purge
expectation. The shared debug listener lock supplies the authoritative
boundary; the final production provider must supply one common lock across
all command families and coordinate listener/storage operations. The
session check is not a substitute for UI lifecycle serialization or an OS
security sandbox. A response can only be current at its validation point;
the final UI adapter must also discard obsolete auth-generation results.
No production process switch, manifest change or release; A56 evidence
remains required by Plan 18.
