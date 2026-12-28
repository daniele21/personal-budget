import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateIdentity, eligible } from './preflight-evidence.mjs';

const repo = 'daniele21/personal-budget';
const head = 'a'.repeat(40), base = 'b'.repeat(40), tree = 'c'.repeat(40), source = 'd'.repeat(40);
const branch = 'fix/ci-final', runId = 123, attempt = 1, workflowId = 42;
function fixture() {
  const identity = candidateIdentity({ head: source, tree, base, merge_base: base, dirty: false,
    profile: 'full', required_gates: ['regression','browser','android_host','android_release','android_emulator'] },
    { repo, runId, attempt, branch, event: 'push' });
  const steps = {
    'Select validation gates': ['Test validation selector','Select exact candidate gates','Publish candidate identity'],
    'Web regression': ['Regression'],
    'Browser E2E shard 1/3': ['Browser E2E'],
    'Browser E2E shard 2/3': ['Browser E2E'],
    'Browser E2E shard 3/3': ['Browser E2E'],
    'Web regression and E2E': ['Verify selected web gates'],
    'Android JVM and lint': ['Android JVM tests','Android lint'],
    'Android release smoke': ['Release readiness','Build minified release bundle','Verify release bundle'],
    'Android API 28 instrumentation and listener recovery': ['Android instrumentation','Listener background recovery'],
    'Android API 29 instrumentation and listener recovery': ['Android instrumentation','Listener background recovery'],
    'Android API 30 instrumentation and listener recovery': ['Android instrumentation','Listener background recovery'],
    'Android API 36 instrumentation and listener recovery': ['Android instrumentation','Listener background recovery'],
    'Selected validation gates': ['Verify every selected gate'],
  };
  return { repo, head, base, tree, workflowId,
    commit: { sha: head, tree: { sha: tree }, parents: [{ sha: base }] },
    pr: { merged: true, merge_commit_sha: head, merged_at: '2026-12-09T01:00:00Z',
      base: { ref: 'main', repo: { full_name: repo } },
      head: { ref: branch, sha: source, repo: { full_name: repo } } },
    candidate: { sha: source, tree: { sha: tree } },
    run: { id: runId, run_attempt: attempt, workflow_id: workflowId, head_sha: source,
      head_branch: branch, event: 'push', status: 'completed', conclusion: 'success',
      updated_at: '2026-12-09T00:55:00Z', repository: { full_name: repo }, head_repository: { full_name: repo } },
    jobs: Object.entries(steps).map(([name, names]) => ({
      name, head_sha: source, run_id: runId, run_attempt: attempt, status: 'completed', conclusion: 'success',
      steps: names.map(name => ({ name, status: 'completed', conclusion: 'success' })),
    })), evidence: identity };
}
test('exact squash tree/base and all concrete successful gates admit FULL reuse', () => {
  assert.equal(eligible(fixture()), true);
  const r = fixture(); r.evidence.profile = 'strong';
  assert.equal(eligible(r), true); // equivalent concrete gate set
});
test('direct push, stale base, different tree, fork or late validation cannot reuse', () => {
  for (const mutate of [
    r => { r.pr.merged = false; }, r => { r.pr.merge_commit_sha = source; },
    r => { r.commit.parents.push({ sha: source }); }, r => { r.commit.parents[0].sha = source; },
    r => { r.candidate.tree.sha = source; }, r => { r.evidence.base = source; },
    r => { r.evidence.merge_base = source; }, r => { r.evidence.dirty = true; },
    r => { r.pr.head.repo.full_name = 'other/repo'; }, r => { r.run.head_repository.full_name = 'other/repo'; },
    r => { r.run.updated_at = '2026-12-09T02:00:00Z'; }, r => { r.run.event = 'workflow_dispatch'; },
    r => { r.evidence.environment = 'different'; },
  ]) { const r = fixture(); mutate(r); assert.equal(eligible(r), false); }
});
test('every supported emulator API must supply both concrete successful steps', () => {
  for (const api of [28, 29, 30, 36]) {
    const name = `Android API ${api} instrumentation and listener recovery`;
    const missing = fixture();
    missing.jobs = missing.jobs.filter(job => job.name !== name);
    assert.equal(eligible(missing), false);
    const failed = fixture();
    failed.jobs.find(job => job.name === name).steps[1].conclusion = 'failure';
    assert.equal(eligible(failed), false);
  }
  const old = fixture();
  old.evidence.environment = 'aura-hosted-v3-browser-ubuntu26.04-node22-jdk21-api30-api36-google-apis-x86_64-playwright1.66.1-r2413-3';
  assert.equal(eligible(old), false);
});
test('partial, skipped, failed or mismatched attempt evidence cannot reuse', () => {
  for (const mutate of [
    r => { r.evidence.profile = 'scoped'; }, r => { r.evidence.required_gates.pop(); },
    r => { r.evidence = null; }, r => { r.run.run_attempt++; }, r => { r.run.conclusion = 'failure'; },
    r => { r.jobs.pop(); }, r => { r.jobs[2].conclusion = 'skipped'; },
    r => { r.jobs[2].steps[0].conclusion = 'skipped'; }, r => { r.jobs[2].head_sha = head; },
    r => { r.jobs[2].run_attempt++; }, r => { r.jobs[2].name = r.jobs[3].name; },
  ]) { const r = fixture(); mutate(r); assert.equal(eligible(r), false); }
});
