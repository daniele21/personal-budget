# Default-process maintenance routing and scheduling hints

Refs #68 / Plans 18–19, #100–#104. All three default-process maintenance
consumers (recovery worker, cleanup worker, scheduler read) use one route
based on the same production process owner as preferences and Room. The
current route remains local. A future remote owner selects the existing
bounded private maintenance IPC client; no fallback to local storage on
unavailable transport. The fixed authority is packageName.payment_detector;
the production provider is not registered by this change.

The native controller now requests scheduling effects via one signal owner.
Current local behavior is unchanged: sync, cancel, explicit REPLACE repair.
When the production owner is remote, send an explicit package-scoped
content-free hint to a non-exported default-process receiver. The receiver
only requests a fresh settings reconciliation, including for repair; never
apply a remote cancel/enable decision or synchronously call back into the
detector from a Binder request. Repair selects REPLACE only when the current
read enables recovery. A newer sync may supersede a repair hint; the
controller has already attempted the repair itself. Existing worker opt-in
gates and work names are unchanged. Hints are best effort; a later app
startup/resume or existing work reconciles state. This is not a guaranteed
durable wakeup after both processes die.

The receiver is dormant in the current production topology; its manifest
entry is private and default-process only. Instrumentation validates the
local route, actual manifest privacy/process, exact content-free hint and
malformed intents. The remote maintenance client itself was validated in
#100/#103; actual delivery/reconciliation in the final dedicated topology
is still required. No real listener or action receiver process move and no
production detector provider. Remaining migration blockers: owner/response
freshness after uncertain writes, off-main initialization and UI calls,
complete process switch and A56 evidence per Plan 18. No release authorization.
