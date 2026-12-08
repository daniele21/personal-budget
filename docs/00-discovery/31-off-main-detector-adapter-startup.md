# Off-main detector adapter startup and route

Refs #68 / Plans 18–19, #102–#106. Use Capacitor 8.4.2's existing serial
plugin task handler. Verified at tag 8.4.2: Bridge.callPluginMethod and
Bridge.execute post to the same CapacitorPlugins HandlerThread; PluginHandle
can load a plugin synchronously before invoking the first method. Plugin
load registers local event subscriptions and schedules initialization with
execute; the endpoint getter also ensures initialization before any native
command, including when a lazy-loaded method is invoked before the posted
startup. No synchronous detector storage or IPC during UI load. Creation
and initialization share that worker lane; no additional executor.

Retain a successfully constructed endpoint if initialization fails, and allow
the next explicit call to attempt initialization again. Do not retry user
mutations. Destroy invalidates queued startup without waiting for an
in-flight native operation; it cannot undo an operation already delivered.
The adapter's endpoint is never returned after that startup observes
destruction. Catch access-status and supported-app failures explicitly
instead of reporting a false health response or escaping the plugin method.
Existing method names and payload/error mapping are preserved for successful
operations and existing rejection paths; the two previously unhandled
exceptions now reject with redacted ACCESS_STATUS_UNAVAILABLE and
SUPPORTED_APPS_UNAVAILABLE.

The UI and WorkManager use the same production owner process and authority
policy. The current route is local. Changing the production owner later
selects the private IPC implementation, without opening local storage or
falling back on transport failure. All Android settings launchers and
notification-permission callbacks stay local. Current production manifest,
listener process, and data filenames/keys are unchanged.

JVM tests exercise failed initialization, endpoint reuse, wrong thread,
destruction before startup and destruction during an in-flight call.
Instrumentation checks actual main-thread refusal and current local route.
Future production integration still requires a provider sharing the
owner-command lock with all detector storage/lifecycle operations, auth/UI
generation fencing, uncertain transition reconciliation, coordinated
process switch and physical A56 evidence per Plan 18. No release authorization.
