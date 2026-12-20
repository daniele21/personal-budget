# Archive/CSV stabilization and WebKit crash investigation

Source main 0757d482bf366f633a6210c7d56fa3886a170ce7; release 1.0.31 remains blocked until exact candidate and release gates are satisfied.

## Evidence
- PR #118 run 50615872596 passed, but main run 50618423312 failed twice at WebKit pre-replacement actionability. The directly involved archive/CSV code and test files did not change.
- A/B run 50620582583 reproduced WPEWebProcess SIGSEGV / compositor and SkiaGPUWorker faults on the earlier source as well as native faults on the newer source. Ubuntu 24.04 passed tests but also recorded teardown faults; switching OS alone is not a fix.
- Diagnostic run 50621689040 tested Playwright 1.66.1 / WebKit r2413 against the same source: 5 isolated safety-copy journeys and 17 shard cases on each of Ubuntu 24.04 and 26.04, no retries, 44/44 passed and no native faults reported. Pin the verified test dependency; retain all browser projects.
- CSV diagnostic run 50620866263: 20/20 passed, 299 bytes in each condition; the precise cause of the intermittent empty CSV is not proven. Remove the fixture startup race, keep URL lifetime bounded rather than immediate, and verify downloaded bytes.

## Integrated scope
Pin Playwright and its three locked packages to the experimentally verified metadata, without unrelated dependency updates. Keep Ubuntu 26.04 for the hosted browser lane, record the new evidence environment identity, retain synthetic reports/trace/video/kernel summaries for seven days. Do not remove WebKit, force clicks, increase timeouts or reduce assertions. Download dispatch keeps a temporary URL for 60 seconds with immediate cleanup on initiation failure; it cannot confirm OS download completion. Correct export copy accordingly. Seed the CSV before React starts; strengthen the safety-copy E2E to decrypt and compare the actual downloaded file against the pre-replacement workspace.

## Remaining safety contract
The original browser restore callback accepted a download request as saved. The follow-up candidate replaces that contract with exact saved-file readback, explicit final confirmation, cancellation and source-snapshot rechecks. Existing journal and rollback remain; physical Android file-picker/download evidence and exact-head automated qualification are still required. No claim of filesystem durability after the user-selected file is read or of cross-tab atomicity.

Validation: FULL (CI workflow, lockfile, shared download and archive safety test changes), REMOTE_AUTOMATED; local dependency/toolchain execution unavailable. Existing Mac complementary evidence is separate.
