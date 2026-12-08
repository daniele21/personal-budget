import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const GATES = ['regression', 'browser', 'android_host', 'android_release', 'android_emulator'];
const DOC = /^docs\/(?:00-discovery|releases)\/[A-Za-z0-9._/-]+\.md$/;
const UNIT = /^android\/app\/src\/test\/java\/.+\.kt$/;
const DEVICE = /^android\/app\/src\/androidTest\/java\/.+\.kt$/;
const DETECTOR = /^android\/app\/src\/(?:main|debug)\/java\/com\/staituned\/aura\/paymentdetection\/.+\.kt$/;
const WEB = /^(?:src\/|tests\/e2e\/).+\.(?:ts|tsx|css)$/;

function result(profile, reason, risks, required) {
  return {
    profile, reason, risks, required_gates: required,
    gates: Object.fromEntries(GATES.map(gate => [gate, required.includes(gate)])),
  };
}

export function selectValidation(paths, { full = false, stale = false, identity = true } = {}) {
  if (full || stale || !identity || !Array.isArray(paths) || paths.length === 0) {
    return result('full', 'Full checkpoint, stale/unknown base, or empty/unknown diff', ['checkpoint_or_unknown_scope'], GATES);
  }
  // No generic extension-based exclusions. Unknown executable/config paths,
  // deletions and renames outside known owners always fail safe.
  if (paths.every(path => DOC.test(path))) {
    return result('lean', 'Only historical discovery/release Markdown', ['documentation'], []);
  }
  const changed = paths.filter(path => !DOC.test(path));
  if (changed.every(path => UNIT.test(path) || DEVICE.test(path))) {
    const device = changed.some(path => DEVICE.test(path));
    return result('scoped', 'Only native test code; no product artifact changes',
      ['native_test_coverage', ...(device ? ['device_test_coverage'] : [])],
      ['regression', 'android_host', ...(device ? ['android_emulator'] : [])]);
  }
  if (changed.every(path => DETECTOR.test(path) || UNIT.test(path) || DEVICE.test(path))) {
    // Plan 18 requires the existing complete cross-boundary gates for detector
    // lifecycle, persistence and IPC; do not reduce them in this first slice.
    return result('strong', 'Native detector changes: Plan 18 cross-boundary gates',
      ['native_lifecycle', 'privacy_persistence', 'ipc_compatibility'], GATES);
  }
  if (changed.every(path => WEB.test(path))) {
    // React is embedded in the Android artifact; web changes can affect native
    // consumers. Narrower mappings need explicit consumer/critical-journey proof.
    return result('strong', 'Web application or journey changes: embedded runtime consumers',
      ['web_runtime', 'embedded_android', 'critical_journeys'], GATES);
  }
  return result('full', 'Unmapped path, mixed owners, build or validation machinery', ['unknown_or_global_scope'], GATES);
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).trimEnd();
}

export function selectGit({ head, base, full = false }) {
  // A malformed identity is never treated as a narrow diff.
  const sha = /^[0-9a-f]{40}$/;
  if (!sha.test(head ?? '') || !sha.test(base ?? '')) {
    return { ...selectValidation([], { identity: false }), head: head ?? null, base: base ?? null, tree: null };
  }
  let tree = null;
  try {
    if (git('rev-parse', 'HEAD') !== head) throw new Error('HEAD mismatch');
    tree = git('rev-parse', head + '^{tree}');
    const mergeBase = git('merge-base', base, head);
    const stale = mergeBase !== base;
    // --no-renames includes both old and new names, so a move out of an
    // allowlisted owner cannot evade the stronger gate.
    const raw = git('diff', '--raw', '-z', '--no-renames', base, head).split('\0').filter(Boolean);
    const paths = [];
    let unusual = raw.length % 2 !== 0;
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const match = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([AMD])$/.exec(raw[i]);
      const path = raw[i + 1];
      paths.push(path);
      // Do not narrow on executable-bit changes, symlinks, submodules,
      // non-regular file modes, or deletion of native test coverage.
      if (!match || ![match[1], match[2]].every(mode => ['000000', '100644'].includes(mode)) ||
          (match[3] === 'D' && !DOC.test(path))) unusual = true;
    }
    const dirty = Boolean(git('status', '--porcelain', '--untracked-files=normal'));
    return { ...selectValidation(paths, { full: full || unusual || dirty, stale }), head, base, tree, merge_base: mergeBase, dirty, changed_paths: paths.length };
  } catch {
    return { ...selectValidation([], { identity: false }), head, base, tree };
  }
}

function main() {
  const args = process.argv.slice(2);
  const arg = name => args[args.indexOf(name) + 1];
  if (!args.includes('--head') || !args.includes('--base')) throw new Error('Usage: select-validation.mjs --head SHA --base SHA [--full] [--github-output]');
  const report = selectGit({ head: arg('--head'), base: arg('--base'), full: args.includes('--full') });
  console.log(JSON.stringify(report, null, 2));
  if (args.includes('--github-output')) {
    if (!process.env.GITHUB_OUTPUT) throw new Error('Missing GITHUB_OUTPUT');
    appendFileSync(process.env.GITHUB_OUTPUT, [
      'profile=' + report.profile,
      ...Object.entries(report.gates).map(([key, value]) => key + '=' + value),
      '',
    ].join('\n'));
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
        '### Selected validation',
        '',
        '- Profile: **' + report.profile.toUpperCase() + '**',
        '- Reason: ' + report.reason,
        '- Head: `' + report.head + '`',
        '- Target base: `' + report.base + '`',
        '- Tree: `' + report.tree + '`',
        '- Required gates: ' + (report.required_gates.join(', ') || 'selector and identity checks only'),
        '',
      ].join('\n'));
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
