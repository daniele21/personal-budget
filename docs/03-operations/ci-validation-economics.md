# CI validation economics and scoped preflight

This is a partial, explicit adaptation of repo-template-sw's execution
contract (upstream commit 17e33794891fea51d9075b6ce51bb001a861a29f, commands contract 0.7.0).
It is not a full baseline adoption; no baseline.json maturity claim.
Existing Play qualification and source-owned Mac security isolation remain
authoritative.

## Baseline (GitHub job elapsed time, minutes)

| PR | Web regression/E2E | API36 | JVM/lint | Release/R8 |
|---|---:|---:|---:|---:|
| #110 successful retry | 8.5 | 7.6 | 2.7 | 2.6 |
| #111 attempt 1 | 13.1 | 6.4 | 2.4 | 2.3 |
| #112 attempt 1 | 8.8 | 5.8 | 2.7 | 2.1 |

#112 Mac: 6.9 min, including all host gates, no emulator.
#112 hosted Web: regression 94s, browser install 39s, browser 360s.
#111 browser install 211s. Jobs overlap: do not sum them as wall time.

## First slice: scope and browser parallelism

The selector emits exact head, tree, target base, merge base when known,
risk dimensions, profile and concrete required gates. Only a fresh
fix/** candidate with an identifiable scope can narrow. Main push and
manual runs remain FULL because google-play-qualification.yml consumes a
successful exact-main push preflight and its run number for versionCode.
Unknown, stale, dirty, mixed or global scope, selector/CI/build changes,
unmapped security/docs paths, non-regular file/mode changes and deletion of
native tests are FULL. The test-only SCOPED mapping keeps
web regression/source guards, JVM/lint, and API36 if instrumentation code
changed. LEAN is restricted to historical discovery/release Markdown.
No product-source scope is narrowed in this slice: detector changes
remain STRONG and all Plan 18 gates run, as do embedded Web changes.
A passing LEAN result is not release proof.

The selector is tested on every run with Node's native test runner,
including a real temporary Git history with rename, stale base, dirty
working tree and executable mode changes. The explicit .node-check.mjs
entry point is also executed by npm test before Vitest, including on Mac;
it must not be discovered by the jsdom runner.
Selected jobs run only if required. The existing Web regression and E2E
check name remains as a strict aggregate; Selected validation gates
checks all selected results and fails on missing/failed/cancelled gates.
Existing Android check names and the workflow name remain stable.

Browser tests are split into three independent Playwright shards with
the same project matrix, assertions, retries, one worker per runner,
and separate loopback servers. No test exclusion or timeouts changed.
Browser binaries may use a lockfile/OS/architecture-keyed hosted cache;
system dependencies and browser installation are still checked. Browser
shards report separate counts; compare total with unsharded baseline.
No user data or production credentials are used.

## Remaining work and measurement

- Benchmark exact full CI after this change, compare wall time and sum
  runner minutes, shard balance and retry/flake behavior. Target faster
  feedback, not fewer tests. If the split is imbalanced, rebalance by
  measured file durations without changing coverage.
- Use evidence-linked narrower product mappings only after proving direct
  consumer and critical-journey coverage; do not infer them from suffixes.
- Mac complementary profile is introduced separately (see local-mac-ci.md).
  Hosted retains all selected gates; Mac adds Apple WebKit and ARM64
  instrumentation APK assembly. Compare elapsed time and platform coverage.
  Safe dependency caches remain a separate change; no changes to personal
  Mac caches in this slice.
- Do not change main trigger or reuse merge-tree evidence yet. Release
  coupling must first be addressed (exact tree/base/gates and monotonic
  versionCode), including direct-push fallback and release-grade proof.
- Future draft/ready cadence and full machine-readable standard adoption
  are separate changes; push-based fix/** remains the operational remote
  fallback for the currently connected agent. No required-check policy
  changes; branch protection read access was unavailable.

No production code, listener topology, Play release workflow or physical
acceptance changes. The workflow/selector change itself requires FULL
REMOTE_AUTOMATED validation including all existing gates and all three shards.

## First comparative run (2026-12-08)

#114 hosted 48174212092: three isolated shards ran 17 tests each;
50 passed without retry, one passed on retry (transaction import close/reopen).
Shard elapsed 180/232/218 seconds; regression 109s; aggregate 3s.
Estimated Web critical path excluding queue/dispatch: 235s vs 528s (#112).
API36 372s. This is not a reduction in total runner minutes.
#113 hosted 48173830326: two shards 206/323s, both passed; selector
passed but regression failed because Vitest discovered the node:test suite.
Mac 48173871368 failed for the same reason. Fix ownership of test discovery,
keep explicit Node test execution on both environments and adopt the measured
three-shard configuration. Android instrumentation 72/72 passed, but the
actual topology owner-logout scheduling assertion failed (CHECK_FAILED).
No product code changed; cause of that separate failure is not established.
Keep the gate unchanged and validate the new exact head. Do not equate
success of #114 with proof that #113's selector works.

## Complementary Mac lane

The exact #113 candidate passed hosted FULL in 441 seconds, and all host
checks on Mac in 423 seconds (48175763904 / 48175800550). Preserve the
hosted workflow and the full exact-main release consumer unchanged. On the
owner-authorized Mac, avoid repeating Linux's regression, Chromium E2E,
JVM/lint and R8 checks by default; retain Apple WebKit (desktop/mobile
projects) and ARM64 test APK assembly as platform-specific supplemental
evidence. The full host diagnostic mode remains in the source script.
No change to the central request/checkout/status authority, temporary
workspace, synthetic credentials, cleanup, SDK or dependency cache policy.
No skipped gate is marked passed. FULL / REMOTE_AUTOMATED validation for
this CI machinery change requires the complete hosted workflow plus the
actual complementary Mac lane. Measure before claiming time savings.

The hosted selector job includes a three-case shell control-flow fixture
for complementary/full/invalid/failure paths and temporary cleanup. Actual
Mac evidence remains required separately.

## Android emulator critical path

#115 (48178611640, job 147875332879): 551s total; SDK/emulator install
118s, boot 51s, instrumentation 215s, listener verifier 123s. Instrumentation
Gradle invocation took 194s; the following verifier's baseline assemble was
already up-to-date (2s), qualified and restored baseline builds took 4s each.
Do not remove the verifier's rebuilds or replace clean device state with an
AVD snapshot. The hosted job now starts the same fresh API36 emulator, builds
ordinary debug APK, instrumentation APK and synthetic notification source while
it boots, then checks the exact emulator serial and boot state before running
the unchanged connected Gradle task. Debug assets are synchronized once;
the connected task remains responsible for actual test installation/execution
and source fixture cleanup. No prebuilt artifact from another head, no cache
of device state, no test selection or timeout change. Compare total wall time
and Gradle up-to-date counts; concurrency may compete for runner resources.
SDK system-image caching is deferred until download/restore economics and
package provenance are established. FULL / REMOTE_AUTOMATED for workflow
change; actual Android instrumentation and all recovery scenarios required.
#115 complementary Mac: 197s versus 423s (#113), -53.4%, with 17/17 WebKit
and ARM64 test APK passed; hosted FULL retained.
