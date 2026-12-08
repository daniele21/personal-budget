# Native detector command / UI boundary

Refs #68 / Plans 18–19. The Capacitor adapter now depends on the typed
PaymentDetectionNativeEndpoint contract (all detector-owned operations,
including initialization, settings, diagnostics and candidate acceptance).
The existing local controller implements it without changing behavior or
error types. This is the contract a future production private IPC client
must satisfy, not an assertion that all remote codecs exist.

Open Android listener access settings and candidate alert settings through
the local UI-only launcher. The exact V2 component is shared by the access
owner and launcher. The UI does not construct NotificationAccessController
(which opens migration preferences), or any candidate/owner/settings store
to launch Android settings. Channel creation remains the existing
notification notifier's behavior. All 19 Capacitor methods and JS DTO fields
remain unchanged. Source guards follow the new owning boundary.

Process diagnostics now select the exit history of the actual calling
process rather than hardcoding the package/default process, while retaining
the existing bounded age/reason output and no raw timestamps/process names.
The current production process is unchanged.

Next: implement the typed private endpoint transport with full response
streaming, same-UID validation, error mapping, bounded off-main execution
and uncertain-mutation reconciliation; route scheduling requests to the
default process, then move the storage and service together. No production
Manifest or storage-owner change. Plan 18's real A56 evidence gate remains.
