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
a temporary self-signed key, a private SDK cache, job-owned dependency and
Android user directories, two Gradle workers, and Playwright's own loopback
Vite server. It never uses Play Console, a real signing key or ADB.

| Gate | Mac lane |
| --- | --- |
| Web regression (TypeScript, Vitest, build, retirement guard) | Required |
| Browser E2E (Chromium/WebKit + mobile) | Required |
| Android JVM tests, Lint, instrumentation APK assembly | Required |
| Android release readiness, minified bundle and signature smoke | Required |
| API 36 instrumentation and listener recovery on emulator | Not run; hosted gate remains required |

A Mac PASS covers only the four reported host gate markers on the exact source
SHA. It does not imply instrumentation or release qualification. The hosted preflight may select risk gates and parallelize browser execution
as documented in [CI validation economics](./ci-validation-economics.md).
The Mac lane remains complete; do not use it to replace a required hosted
emulator or full exact-main Play qualification gate without equivalent proof. No release artifact is
published. The central source-token must have source-read and commit-status
write permission for Aura; a successful dispatch is not a test result.

For future emulator qualification use an isolated ARM64 API 36 virtual device
and private ADB server, never a physical or pre-existing device. Check cleanup,
resource use and host isolation before enabling that gate. Do not remove the
hosted test until parity is proven. Samsung A56 physical binding evidence
remains separate from all synthetic CI.
