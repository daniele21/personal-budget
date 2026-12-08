# Detector lifecycle reply reconciliation — bounded receipt

Refs #68/#65/#109/#110, plans 18, 30, 33 and 34.

The private small-command protocol advances to v3 (bulk remains v2;
bulk session verification uses the shared small-command request encoder).
The public Capacitor API and current production topology are unchanged.

Every typed register/purge receives a random opaque 24-character operation
ID. The detector's existing command boundary retains at most one
process-local completion receipt, recorded under the command lock only
after the full endpoint operation returns and its expected owner session
is verified. The receipt contains only operation ID, kind and opaque
session (null for purge). It is superseded before a new accepted owner
mutation or initialization. No UID, reason, payload, disk journal or
new persistent data. Synthetic fixture lifecycle operations also invalidate
the receipt under the same lock.

On an uncertain response the remote client performs at most one bounded
read-only lookup for that exact ID and kind under the existing private
same-UID protocol; it never replays the mutation. A missing, superseded or
mismatched receipt is unavailable, not proof of failure or success. No
owner alone is not proof that a purge completed. No automatic readback
after a definitive stale-owner rejection. Client owner admission remains
closed until a registration result is confirmed. An attempted but
unconfirmed cold lifecycle operation cannot restore permission for an
unconditional purge. Preserve the existing explicit first cold purge
and known-session protections.

Limit: the receipt deliberately does not survive detector process death;
a delivered command interrupted before receipt publication, a saturated
command lane or loss of both responses remains uncertain. This is not
durable exactly-once execution, a retry protocol, proof of cold Firebase
identity, or resolution of all lifecycle uncertainty. No persistent
receipt is added across total deletion. Durable/cold owner reconciliation
requires a separately reviewed privacy and transaction contract; actual
Firebase/Capacitor and UI/consumer generation qualification remain open.

Validation: STRONG / REMOTE_AUTOMATED (private IPC wire, privacy lifecycle,
cross-process consumers). Unit tests cover receipt matching, supersession,
restart/unknown, one read and no replay, stale rejection and cold purge
admission. Actual debug-provider instrumentation discards registration
and purge replies, verifies exact receipts, wrong IDs/kinds, same-owner
supersession, and no active owner versus exact completion proof. Update
all raw typed register requests. Existing API36 actual topology upgrade/
rollback, Android JVM/lint, release/R8 and Web regression/E2E remain gates.
Plan 18 physical A56 evidence and release decision remain blockers.
