# Detector process-death reconciliation — owner-scoped registration proof

Refs #68/#65/#77/#111; Plans 18, 19, 30, 33–35.

Plan 35 uses one process-local completion receipt. Extend registration proof
across a detector restart, not across native owner deletion. The existing
PaymentDetectionPrivacyStore is the sole persistence owner. In its existing
private preferences retain one fixed-width opaque operation ID/session pair.
The provider records the pair synchronously after the whole register endpoint
returns, under the same command boundary and storage serial lock. Exact lookup
validates the current owner session from the same preference snapshot and
rejects any purge journal, malformed state, missing or different operation.
No UID, owner hash copy, reason, financial content, new file, second journal,
network, public API field or backup path.

Retire prior proof before an accepted lifecycle mutation or initialization
and before local registration, including same-owner refresh. Synchronous
invalidation is required; a cached absence after a failed commit is not
enough while an owner exists. If publication returns a failed commit,
remove the in-memory value and report failure. Direct purge
atomically revokes it with the existing purge journal, then deletes the
existing preference file. For a provider with durable registration storage,
never fall back to a process-local register receipt after invalidation.
Purge proof remains process-local (all reasons), deliberately no durable
post-logout/reset/deletion tombstone. An absent owner or empty preferences
alone never acknowledges a particular purge. Existing interrupted purge
recovery remains authoritative and blocks notification admission. No replay.

Crash boundaries: before full endpoint return or before the completion pair
is committed, the result remains uncertain; after successful commit and
before the next lifecycle boundary, a fresh detector can read back the exact
registration. If both client and detector die, the client operation ID is
lost; ordinary authenticated registration is a separate operation, not
receipt recovery. No exactly-once claim or automatic destructive retry.
A purge completed but losing its reply across process death is still
uncertain by design. Durable purge acknowledgment would need an explicitly
approved post-purge retention/privacy and deletion contract; not added here.
Cold Firebase-null/unknown ownership and actual Firebase/Capacitor and UI
consumer qualification also remain open.

Scope STRONG / REMOTE_AUTOMATED: native owner persistence and cross-process
privacy boundary. A JVM test covers boundary recreation, no stale memory
fallback and missing post-purge proof. Tests extend the existing dedicated emulator's actual
synthetic-provider kill/restart test with typed registration and exact
receipt readback on a different PID, preserving settings and refusing old
proof after purge and re-registration. Store instrumentation covers same
owner local supersession, account change, interrupted journal, recovery,
and total deletion removing the entire preference content. Existing
hosted Android JVM/lint, release/R8, API36 actual topology/recovery and web
regression/E2E gates remain required; Mac supplemental. Public wire version
and bridge contract unchanged. No production topology switch or Play
release; privacy-owner review and Plan 18 A56 evidence/release decision
remain separate gates.
