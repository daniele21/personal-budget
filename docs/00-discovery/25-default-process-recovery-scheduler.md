# Default-process recovery scheduler boundary

Refs #68 / Plans 18–19. Production preparation for remote maintenance reads.
MainActivity and native status/owner/opt-in operations can request a recovery
schedule reconciliation without blocking on the detector. A single background
lane coalesces pending requests. Newer requests and explicit cancellation
invalidate stale results. A failed read preserves existing schedules. The
read itself never holds the scheduling lock; WorkManager effects are serialized
with cancellation. Existing work names, intervals, KEEP/REPLACE and worker
retry outcomes are unchanged. Cleanup and recovery scheduler entrypoints
explicitly enforce the default process as the sole WorkManager owner.

This changes scheduling reads to asynchronous best effort; the worker continues
to enforce owner and opt-in before accessing any notification data. Purge and
opt-out still cancel synchronously, and invalidate pending enabled decisions.
The actual worker endpoint remains local until the real provider and storage
owner migrate together; no manifest, grants, or release changes. Remote IPC
client implementation is in #100. Real Samsung evidence gate remains open.
