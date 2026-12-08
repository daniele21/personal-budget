# Aura Finance — central local Mac CI

The private `daniele21/local-runner-infra` fleet supplies an additional
source-owned validation lane (the same exact-commit pattern as ClosedRoom).
Its central-direct request pins the repository, branch and full source SHA.
Only an owner-authorized central-main request may execute reviewed source;
do not send fork or unreviewed PR code to the non-isolated host.

## Source-owned gates

`.github/ci/local-test.sh` uses Node 22, JDK 21 and an Aura-specific,
checksum-pinned Android SDK bootstrap on macOS ARM64. It works in a disposable
clone of the exact source SHA. It uses synthetic Firebase configuration and
a temporary self-signed key, a private SDK cache, job-owned Gradle and
Android user directories, two Gradle workers, and Playwright's own loopback
Vite server. It never uses Play Console, a real signing key or ADB.

The default Mac profile is complementary, not a second full preflight.
GitHub hosted remains the owner of all gates required by the repository
selector, including full exact-main release preflight. The Mac provides
additional platform evidence (Apple WebKit on macOS, Android test APK
assembly with the ARM64 host toolchain).

| Gate | Hosted owner | Mac complementary | Mac full diagnostic |
| --- | --- | --- | --- |
| Web regression (TypeScript, Vitest, build, retirement guard) | Selected | Not run | Required |
| Browser E2E (all four projects) | Selected | macOS WebKit and mobile-WebKit projects only | Required |
| Android JVM tests and Lint | Selected | Not run | Required |
| Debug instrumentation APK assembly | Emulator job | Required | Required |
| Android release readiness, minified bundle and signature smoke | Selected | Not run | Required |
| API 36 instrumentation and listener recovery on emulator | Selected | Not run | Not run |

The source-owned script also supports the stronger `AURA_MAC_PROFILE=full`
diagnostic override, with the old host checks unchanged. The existing
central-direct request schema does not expose a profile override; the
ordinary owner-authorized request uses complementary mode. Unknown profile
values fail. Do not edit the central workflow or spoof the source identity
to request a stronger mode; a future trusted central dispatch extension can
expose the override if needed.

A Mac PASS covers only the named gate markers and profile on the exact source
SHA. `local-ci/mac` remains a supplemental status, not proof of hosted
regression, emulator or release qualification. Any omitted duplicate gate
is reported as NOT_RUN_HOSTED_OWNER, never PASS. Before integration inspect
the successful selected hosted gates separately; missing required hosted
evidence remains a blocker. No release artifact is published. The central
source-token must have source-read and commit-status write permission for
Aura; a successful dispatch is not a test result.

For future emulator qualification use an isolated ARM64 API 36 virtual device
and private ADB server, never a physical or pre-existing device. Check cleanup,
resource use and host isolation before enabling that gate. Do not remove the
hosted test until parity is proven. Samsung A56 physical binding evidence
remains separate from all synthetic CI.

The hosted selector job also runs `mac-profile.node-check.mjs` against a
disposable Git fixture with mocked toolchain commands: both profiles, unknown
profile, failure propagation and cleanup. This is control-flow coverage, not
actual macOS build/browser evidence.

## Persistent download cache

Only the owner-authorized macOS ARM64 lane may use the private
`~/Library/Caches/aura-local-ci/dependencies-v1` namespace. It stores npm
content-addressed download cache and Playwright browser downloads, keyed by
package-lock digest, exact Node version, architecture and Darwin release.
Cache activation additionally requires all resolved packages to use the public
npm registry with integrity fields; private/linked dependencies fall back cold.
One owned generation, 14-day expiry, 2 GiB maximum after each successful
run. The job still performs npm ci and Playwright install; npm configuration,
logs, signing, generated assets, Gradle home and Android device/user state
remain disposable. No other project's cache or user's normal SDK is touched.
The cache lock is exclusive and held through cleanup. A busy or unsafe cache
falls back to cold private scratch, without deleting another run's lock or
following a symlink; an interrupted lock is not stolen. Failed gates discard
the owned cache generation; successful runs keep it within budget. The
first real run measures cold initialization only; warm benefit is not proven.
No persistent Gradle home/cache yet: build metadata and executable init
state need separate provenance/isolation review. Cache fixtures cover cold,
warm, key rotation, lock ownership, expiry and symlink rejection.
