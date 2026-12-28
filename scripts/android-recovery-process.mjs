// AOSP API 30 grants runas_app PROCESS__SIGNAL, but not PROCESS__SIGKILL.
// The latter was explicitly added in AOSP commit 5a6c0a755d6d (2023-01-20).
// Use SIGTERM for API 28/29/30 and preserve the qualified API 36 path.
// The emulator jobs must prove delivery on each exact API; no permissive fallback.
// Signal delivery alone is NOT recovery evidence: callers must observe the old
// PID disappear and, for the listener, a fresh PID, framework binding and post.
const debugPackage = 'com.staituned.aura.debug';
const allowedProcesses = new Set([
  debugPackage,
  debugPackage + ':payment_detector_ipc_probe',
  debugPackage + ':payment_detector',
]);

export function recoveryTerminationSignal(api) {
  if (['28', '29', '30'].includes(api)) return '-15';
  if (api === '36') return '-9';
  throw new Error('Unqualified recovery termination API.');
}

export function terminateVerifiedRecoveryProcess({
  api, verifiedEmulator, processName, pid, readPid, runAdb,
}) {
  if (!verifiedEmulator || !allowedProcesses.has(processName) ||
      typeof pid !== 'string' || !/^[1-9]\d*$/.test(pid) || Number(pid) <= 1) {
    throw new Error('Expected a verified debug emulator process.');
  }
  const signal = recoveryTerminationSignal(api);
  if (readPid(processName) !== pid) {
    throw new Error('Expected exact debug process before termination.');
  }
  // run-as targets an existing same-package process, without force-stop,
  // grant revocation, Activity launch or a shell security-policy change.
  runAdb(['shell', 'run-as', debugPackage, 'kill', signal, pid], { quiet: true });
}
