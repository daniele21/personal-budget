# Verified payment detection restoration — incident #68

2026-12-07: recurring A56 diagnostic interval: previous process LOW_MEMORY,
12 recovery checks, 7 bind submissions, 5 deferrals, zero V2/legacy starts and
connections, zero supported-source callbacks. This is not a parser failure
or proof of the OEM binding cause. No personal screenshot or notification content
is retained here.

## User-driven recovery slice

Restore payment detection uses fresh native getStatus probes, which already
invoke the canonical recovery coordinator and selected-source reconciliation.
At most four sequential probes (waits of 0, 1, 2 and 4 seconds before each
probe, five-second bridge deadline per probe); no new native binding loop or automatic mutation retry.
Cancellation stops subsequent probes, not a delivered native operation.
A connected RECONCILED snapshot with positive snapshot count is the only
verified outcome. A zero-start stall or missing access leads to user-controlled
V2 access review; existing resume health refresh may verify restoration.
No permission toggling by the app, forced restart, data deletion, or change to
source selection. Restore and Scan existing notifications are separate controls.
Scan is available with a connected listener and performs one bounded native
status probe. Both share the canonical recovery path. The most recent successful
snapshot reports supported, eligible and replay-selected counts, not cumulative
counts or completed processing. Pending queue and session-wide parser counters
are not attributed to an individual scan. Older builds report unavailable
per-snapshot counts; owner/process resets clear the new counters. A snapshot
does not guarantee future callbacks or recover removed notifications.

## Remaining production work

Plan 19's single storage owner, bounded IPC, event and worker routing,
migration and rollback acceptance are prerequisites to moving the real
listener. Do not change only the manifest or silently override Plan 18's
physical binding-evidence gate. The debug isolation experiment is not a
production fix. Validate this UX slice separately with existing STRONG preflight
and physical Samsung evidence; no release or root-cause closure is implied.
