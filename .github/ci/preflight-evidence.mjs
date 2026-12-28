// Post-merge evidence is a read-only optimization, never a new proof of tests.
// Only an exact same-repository squash, base and full candidate tree can reuse.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const gates = ['regression', 'browser', 'android_host', 'android_release', 'android_emulator'];
const checks = {
  'Select validation gates': ['Test validation selector', 'Select exact candidate gates', 'Publish candidate identity'],
  'Web regression': ['Regression'],
  'Browser E2E shard 1/3': ['Browser E2E'],
  'Browser E2E shard 2/3': ['Browser E2E'],
  'Browser E2E shard 3/3': ['Browser E2E'],
  'Web regression and E2E': ['Verify selected web gates'],
  'Android JVM and lint': ['Android JVM tests', 'Android lint'],
  'Android release smoke': ['Release readiness', 'Build minified release bundle', 'Verify release bundle'],
  'Android API 28 instrumentation and listener recovery': ['Android instrumentation', 'Listener background recovery'],
  'Android API 29 instrumentation and listener recovery': ['Android instrumentation', 'Listener background recovery'],
  'Android API 30 instrumentation and listener recovery': ['Android instrumentation', 'Listener background recovery'],
  'Android API 36 instrumentation and listener recovery': ['Android instrumentation', 'Listener background recovery'],
  'Selected validation gates': ['Verify every selected gate'],
};
const sha = value => /^[0-9a-f]{40}$/.test(value ?? '');
const id = value => Number.isSafeInteger(value) && value > 0;
const sameRepo = (value, repo) => value === repo;
const fixBranch = value => /^fix\/[A-Za-z0-9._/-]+$/.test(value ?? '');
const environment = 'aura-hosted-v4-browser-ubuntu26.04-node22-jdk21-api28-api29-api30-api36-google-apis-x86_64-playwright1.66.1-r2413-3';

export function candidateIdentity(report, meta) {
  return {
    schema: 1, repo: meta.repo, head: report.head, tree: report.tree,
    base: report.base, merge_base: report.merge_base, dirty: report.dirty,
    profile: report.profile, required_gates: report.required_gates,
    environment, run_id: meta.runId, run_attempt: meta.attempt,
    branch: meta.branch, event: meta.event,
  };
}

export function eligible({ repo, head, base, tree, commit, pr, candidate, run, workflowId, jobs, evidence }) {
  if (![head, base, tree].every(sha) || !id(workflowId)) return false;
  if (commit?.sha !== head || commit.tree?.sha !== tree ||
      commit.parents?.length !== 1 || commit.parents[0].sha !== base) return false;
  if (pr?.merged !== true || pr.merge_commit_sha !== head ||
      pr.base?.ref !== 'main' || !sameRepo(pr.base?.repo?.full_name, repo) ||
      !sameRepo(pr.head?.repo?.full_name, repo) || !fixBranch(pr.head?.ref) ||
      !sha(pr.head?.sha)) return false;
  const source = pr.head.sha;
  if (source === head || candidate?.sha !== source || candidate.tree?.sha !== tree) return false;
  if (!id(run?.id) || !id(run.run_attempt) || run.workflow_id !== workflowId ||
      run.head_sha !== source || run.head_branch !== pr.head.ref ||
      run.event !== 'push' || run.status !== 'completed' || run.conclusion !== 'success' ||
      !sameRepo(run.repository?.full_name, repo) || !sameRepo(run.head_repository?.full_name, repo)) return false;
  // Do not admit a validation that completed after integration.
  const finished = Date.parse(run.updated_at);
  const merged = Date.parse(pr.merged_at);
  if (!Number.isFinite(finished) || !Number.isFinite(merged) || finished > merged) return false;
  if (evidence?.schema !== 1 || evidence.repo !== repo || evidence.head !== source ||
      evidence.tree !== tree || evidence.base !== base || evidence.merge_base !== base ||
      evidence.dirty !== false || evidence.run_id !== run.id ||
      evidence.run_attempt !== run.run_attempt || evidence.branch !== pr.head.ref ||
      evidence.event !== 'push' || evidence.environment !== environment ||
      !['strong', 'full'].includes(evidence.profile) ||
      !Array.isArray(evidence.required_gates) || evidence.required_gates.length !== gates.length ||
      !gates.every(gate => evidence.required_gates.includes(gate))) return false;
  // An aggregate alone is not proof: require each concrete job and test step.
  if (!Array.isArray(jobs) || jobs.length !== Object.keys(checks).length) return false;
  return Object.entries(checks).every(([name, steps]) => {
    const matches = jobs.filter(job => job.name === name);
    const job = matches[0];
    return matches.length === 1 && job.head_sha === source &&
      job.run_id === run.id && job.run_attempt === run.run_attempt &&
      job.status === 'completed' && job.conclusion === 'success' &&
      steps.every(step => job.steps?.some(s => s.name === step &&
        s.status === 'completed' && s.conclusion === 'success'));
  });
}

function api(path, args = []) {
  return JSON.parse(execFileSync('gh', ['api', '-X', 'GET', path, ...args], {
    encoding: 'utf8', timeout: 20_000, maxBuffer: 8 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }));
}

export function findReuse({ repo, head, base, tree }) {
  if (repo !== 'daniele21/personal-budget' || ![head, base, tree].every(sha)) return null;
  const prefix = 'repos/' + repo;
  const commit = api(prefix + '/git/commits/' + head);
  if (commit.parents?.length !== 1 || commit.parents[0].sha !== base) return null;
  const pulls = api(prefix + '/commits/' + head + '/pulls', ['-f', 'per_page=100']);
  const matches = pulls.filter(pr => pr.merge_commit_sha === head);
  if (matches.length !== 1 || !id(matches[0].number)) return null;
  const pr = api(prefix + '/pulls/' + matches[0].number);
  if (!sha(pr.head?.sha) || !fixBranch(pr.head?.ref) || pr.merged !== true ||
      !sameRepo(pr.head?.repo?.full_name, repo)) return null;
  const candidate = api(prefix + '/git/commits/' + pr.head.sha);
  if (candidate.tree?.sha !== tree) return null;
  const workflow = api(prefix + '/actions/workflows/internal-testing-preflight.yml');
  if (!id(workflow.id)) return null;
  const runs = api(prefix + '/actions/workflows/' + workflow.id + '/runs', [
    '-f', 'head_sha=' + pr.head.sha, '-f', 'event=push', '-f', 'per_page=10',
  ]).workflow_runs;
  // Use only the most recent matching branch run, never an old green
  // result when newer exact-source validation has failed or is incomplete.
  const run = runs?.find(r => r.head_branch === pr.head.ref);
  if (!id(run?.id) || !id(run.run_attempt) || run.conclusion !== 'success' ||
      run.status !== 'completed') return null;
  const jobs = api(prefix + '/actions/runs/' + run.id + '/attempts/' + run.run_attempt + '/jobs',
    ['-f', 'per_page=100']);
  if (jobs.total_count !== Object.keys(checks).length) return null;
  const temp = mkdtempSync(join(tmpdir(), 'aura-evidence-'));
  try {
    execFileSync('gh', ['run', 'download', String(run.id), '--repo', repo,
      '--name', 'aura-preflight-identity-' + run.run_attempt, '--dir', temp],
      { timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
    const evidence = JSON.parse(readFileSync(join(temp, 'identity.json'), 'utf8'));
    if (!eligible({ repo, head, base, tree, commit, pr, candidate, run,
      workflowId: workflow.id, jobs: jobs.jobs, evidence })) return null;
    return { run_id: run.id, run_attempt: run.run_attempt, source_head: pr.head.sha,
      source_tree: tree, target_base: base, pr: pr.number };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function main() {
  const [mode, reportPath, identityPath] = process.argv.slice(2);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const meta = {
    repo: process.env.GITHUB_REPOSITORY, runId: Number(process.env.GITHUB_RUN_ID),
    attempt: Number(process.env.GITHUB_RUN_ATTEMPT),
    branch: process.env.GITHUB_REF_NAME, event: process.env.GITHUB_EVENT_NAME,
  };
  if (mode === 'identity') {
    writeFileSync(identityPath, JSON.stringify(candidateIdentity(report, meta), null, 2) + '\n');
    return;
  }
  if (mode !== 'reuse') throw new Error('Unsupported evidence mode');
  let proof = null;
  if (meta.event === 'push' && meta.branch === 'main' &&
      report.profile === 'full' && report.dirty === false && report.merge_base === report.base) {
    try {
      proof = findReuse({ repo: meta.repo, head: report.head, base: report.base, tree: report.tree });
    } catch {
      console.log('Equivalent evidence unavailable; executing selected gates.');
    }
  }
  writeFileSync(identityPath, JSON.stringify({ reused: Boolean(proof), proof }, null, 2) + '\n');
  appendFileSync(process.env.GITHUB_OUTPUT, 'reused=' + Boolean(proof) + '\n');
  if (proof) {
    console.log('FULL equivalent evidence verified:', JSON.stringify(proof));
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      '\n### FULL equivalent evidence reused (tests not re-executed)\n\n' +
      '- Candidate run: https://github.com/' + meta.repo + '/actions/runs/' + proof.run_id + '\n' +
      '- Attempt: ' + proof.run_attempt + '\n- Candidate head: `' + proof.source_head +
      '`\n- Identical tree: `' + proof.source_tree + '`\n- Target base: `' + proof.target_base + '`\n');
  } else console.log('No equivalent evidence admitted; selected gates must execute.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
