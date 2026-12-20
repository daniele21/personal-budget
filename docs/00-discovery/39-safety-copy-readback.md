# Restore safety-copy readback
Baseline 7f775ada6b0244ff0dc4d985dd0144e51fe3cad5. The previous download callback acknowledged dispatch, not a saved copy. Restore must be fail-closed for meaningful current data.

- Prepare encrypted, self-verified safety archive using the existing snapshot/build service.
- Explicit Download button retains browser user activation; select the saved file via the platform picker. Exact comparison in bounded 1 MiB chunks; filename and MIME type are not proof.
- Final replace action requires a matching file. Service independently compares it, rechecks previous canonical data/preferences/attachments before staging and commit, and rejects concurrent same-document restores. A stale snapshot after staging is discarded without rolling back externally changed data.
- Escape/cancel during handoff resolves null; component teardown cancels any pending handoff. No dismissal during build or commit. Keep the existing journal and recovery model.
- Automated checks: wrong same-size file, successful file, cancel, concurrent restore, changed workspace, real browser downloaded bytes and persisted workspace. Empty workspace path remains one step.
- No new storage schema, dependency, native API or format. Browser API cannot guarantee future filesystem durability; readback proves the selected file is available at verification. Cross-tab atomicity and real Android file-picker behavior remain separate limitations.
- Expected selector STRONG or FULL (mixed contracts/docs); exact-head remote gates required. Physical signed build acceptance pending; no public promotion.
