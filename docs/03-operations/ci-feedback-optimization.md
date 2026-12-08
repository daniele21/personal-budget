# CI feedback optimization

Baseline: PR #112 hosted web 8.8 min (360 s browser E2E, 94 s regression, 39 s browser install), Android emulator 5.8 min, JVM/lint 2.7 min, release 2.1 min; central Mac 6.9 min. PR #111 web 13.1 min. Source: Actions runs 48169801796, 48141392265 and central 48169848977.

Phase 1: independent hosted regression and three Playwright shards. Keep one worker per runner and existing browser projects, retries, assertions and synthetic environment. Each shard has its own checkout and Vite server; no shared mutable test state. The original named web gate remains an always-evaluated aggregate requiring regression and all shards to succeed. Android and Mac gates unchanged. Compare total executed test inventory (including retries), wall time, queue time, runner minutes and failures against baseline. Sharding may increase total compute; do not claim a speedup until measured. Global CI change requires FULL validation.

Phase 2: introduce repository-owned risk selector and integration cadence aligned with repo-template-sw contract 0.7.0 (17e33794891fea51d9075b6ce51bb001a861a29f). Unknown paths, selector changes and release fail safe FULL. Establish exact head/base/tree evidence, branch protection compatibility and trusted manual trigger before reducing push coverage. Native privacy/IPC/recovery retains relevant emulator, JVM, lint and release checks. No automatic skipping based solely on file extension.

Phase 3: complementary Mac coverage and safe dependency caches, with explicit provenance and isolation. Preserve current Mac script until equivalence and branch protection are established. Post-merge reuse requires identical tested tree and material target base, not merely a green previous run. Release remains FULL and physical A56 obligations unchanged.

No production behavior or release change.
