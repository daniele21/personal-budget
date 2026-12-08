# Complete typed detector client

Refs #68 / Plans 18–19, #100–#103. All detector-owned methods of the native
endpoint now have a private remote implementation: 17 small commands use a
fixed versioned allowlist and explicit typed Bundle fields, and the two bulk
commands delegate to the existing streaming client. No reflection, arbitrary
serialization, repository entity, raw notification, or local fallback.
Validate same UID, exact method/argument keys and types, version, canonical
candidate/token/UID shape and selected-source catalog before constructing
the endpoint. Candidate errors map back to their existing native exception
types, unexpected failures become an unavailable result, not a fake success.
A timeout or malformed response does not authorize mutation replay.

Debug provider dispatches to a synthetic native endpoint under the shared
synthetic listener lock. Real isolated owner/settings/candidate repositories
are exercised for synthetic owners only; grant and repair are deliberately
false fixtures, not a real platform binding. Existing bulk experiments remain.
Tests cover all 19 endpoint calls (list uses the existing fixed large fixture),
owner switch, acceptance tokens, invalid
request nonmutation and disconnected client. Supported-app metadata is
reconstructed from the canonical catalog; only the installed subset crosses
the wire. All 19 public Capacitor methods and their error mapping stay intact.

The production adapter still selects the local controller; the new client is
not wired into real production storage. Remaining integration blockers:
owner/response freshness across process changes and uncertain writes,
scheduler signaling back to the default process, startup off main,
storage/listener/receiver migration and Plan 18's real A56 evidence gate.
No manifest or release changes.
