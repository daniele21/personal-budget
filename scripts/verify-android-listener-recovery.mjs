import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { executeRecoveryAdb, awaitRecoveryReceipt } from './android-recovery-adb.mjs';

const projectDirectory = process.cwd();
const androidSdk =
  process.env.ANDROID_HOME ||
  process.env.ANDROID_SDK_ROOT ||
  '/opt/homebrew/share/android-commandlinetools';
const adb = `${androidSdk}/platform-tools/adb`;
const auraPackage = 'com.staituned.aura.debug';
const sourcePackage = 'com.staituned.aura.syntheticnotifications';
const sourceActivity =
  `${sourcePackage}/com.staituned.aura.testsource.ShellSyntheticNotificationActivity`;
const listenerClass =
  'com.staituned.aura.paymentdetection.listener.AuraNotificationListenerServiceV2';
const legacyListenerClass =
  'com.staituned.aura.paymentdetection.listener.AuraNotificationListenerService';
const listenerComponent = `${auraPackage}/${listenerClass}`;
const legacyListenerComponent = `${auraPackage}/${legacyListenerClass}`;
const setupComponent =
  `${auraPackage}/com.staituned.aura.SyntheticPaymentDetectionSetupActivity`;
const auraApk = 'android/app/build/outputs/apk/debug/app-debug.apk';
const sourceApk =
  'android/notification-test-source/build/outputs/apk/debug/' +
  'notification-test-source-debug.apk';
const probeFile = 'files/aura_payment_detection_probe.txt';
const isolatedComponent = `${auraPackage}/com.staituned.aura.paymentdetection.ipc.PaymentDetectorIsolatedListenerProbe`;
const isolatedProcess = `${auraPackage}:payment_detector_ipc_probe`;
const isolatedReceipt = 'files/aura_isolated_listener_probe.txt';
let selectedSerial = process.env.ANDROID_SERIAL || null;
let dedicatedEmulatorVerified = false;
const expectedApi = process.env.AURA_RECOVERY_API || '36';
if (!['30', '36'].includes(expectedApi)) throw new Error('Unsupported qualification API.');
if (expectedApi !== '36' && process.argv.includes('--qualify-actual-topology')) {
  throw new Error('Actual topology qualification requires API 36.');
}
function grantSourceNotificationPermission() {
  if (Number(expectedApi) >= 33) {
    runAdb(['shell', 'pm', 'grant', sourcePackage, 'android.permission.POST_NOTIFICATIONS'], { quiet: true });
  }
}

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: projectDirectory,
    encoding: 'utf8',
    stdio: options.quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
}

function runAdb(args, options = {}) {
  return executeRecoveryAdb(adb, args, {
    serial: selectedSerial, cwd: projectDirectory, ...options,
  });
}

function tryAdb(args, options = {}) {
  try {
    return runAdb(args, { trace: false, ...options });
  } catch (error) {
    // A missing file/PID can be normal; a hung or broken ADB transport cannot.
    // Do not multiply a transport timeout by the number of polling attempts.
    if (error.kind !== 'exit') throw error;
    return '';
  }
}

function bestEffortAdb(args) {
  try {
    return runAdb(args, { timeoutMs: 5_000 });
  } catch {
    return '';
  }
}

function assertDedicatedEmulator() {
  const devices = executeRecoveryAdb(adb, ['devices'], { cwd: projectDirectory })
    .split('\n')
    .slice(1)
    .filter((line) => line.endsWith('\tdevice'))
    .map((line) => line.split('\t')[0]);
  if (!selectedSerial) {
    throw new Error(
      `Set ANDROID_SERIAL to the dedicated API ${expectedApi} emulator that may be rebooted.`,
    );
  }
  if (!devices.includes(selectedSerial)) {
    throw new Error(`ANDROID_SERIAL ${selectedSerial} is not a ready device.`);
  }
  if (
    runAdb(['shell', 'getprop', 'ro.kernel.qemu'], { quiet: true }).trim() !== '1'
  ) {
    throw new Error('Listener recovery verification is emulator-only.');
  }
  const sdk = runAdb(
    ['shell', 'getprop', 'ro.build.version.sdk'],
    { quiet: true },
  ).trim();
  if (sdk !== expectedApi) {
    throw new Error(`Expected API ${expectedApi}, found API ${sdk || 'unknown'}.`);
  }
  dedicatedEmulatorVerified = true;
}

async function launchNoDisplay(component, packageName, extras, label, options = {}) {
  const request = randomUUID().replaceAll('-', '');
  console.log('[recovery receipt] BEGIN ' + label);
  await awaitRecoveryReceipt({
    request, label, timeoutMs: options.timeoutMs ?? 20_000,
    start: (nonce, timeoutMs) => runAdb([
      'shell', 'am', 'start', '-n', component, ...extras,
      '--es', 'recovery_request', nonce,
    ], { timeoutMs }),
    read: remaining => tryAdb([
      'shell', 'run-as', packageName, 'cat', 'files/aura_recovery_receipt.txt',
    ], { timeoutMs: Math.min(remaining, 5_000) }),
  });
  console.log('[recovery receipt] OK ' + label);
}

async function startHarness(mode, options = {}) {
  await launchNoDisplay(setupComponent, auraPackage, ['--es', 'mode', mode], 'harness ' + mode, options);
}

async function postSyntheticNotification() {
  // This debug-only source entrypoint belongs to the external test APK, not
  // Aura. Require its publisher receipt without waking Aura UI.
  await launchNoDisplay(sourceActivity, sourcePackage, [], 'external notification');
}

async function readProbe() {
  await startHarness('probe');
  const output = runAdb(
    ['shell', 'run-as', auraPackage, 'cat', probeFile],
    { quiet: true },
  );
  return Object.fromEntries(
    output
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const separator = line.indexOf('=');
        return [line.slice(0, separator), line.slice(separator + 1)];
      }),
  );
}

async function waitForProbe(predicate, label, attempts = 40) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const probe = await readProbe();
    if (predicate(probe)) return probe;
    await delay(250);
  }
  throw new Error(`${label} did not complete.`);
}

function liveListenerSection() {
  const notificationDump = tryAdb(['shell', 'dumpsys', 'notification']);
  const liveSectionStart = notificationDump.indexOf(
    'Live notification listeners (',
  );
  if (liveSectionStart < 0) return '';

  const snoozedSectionStart = notificationDump.indexOf(
    'Snoozed notification listeners',
    liveSectionStart,
  );
  return notificationDump.slice(
    liveSectionStart,
    snoozedSectionStart >= 0 ? snoozedSectionStart : undefined,
  );
}

function isListenerComponentLive(component) {
  return liveListenerSection().includes(component);
}

function isListenerLive() {
  return isListenerComponentLive(listenerComponent);
}

async function waitForListenerLive(label, attempts = 60) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (isListenerLive()) return;
    await delay(500);
  }
  throw new Error(`${label} did not complete.`);
}

async function waitForListenerNotLive(label, attempts = 60) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (!isListenerLive()) return;
    await delay(500);
  }
  throw new Error(`${label} did not complete.`);
}

function auraProcessPid(processName = auraPackage) {
  const pid = tryAdb(['shell', 'pidof', processName]).trim();
  return /^\d+$/.test(pid) ? pid : null;
}

async function recreateAuraProcess() {
  const previousPid = auraProcessPid();
  if (!previousPid) {
    throw new Error('Expected a running Aura process before process-death test.');
  }
  runAdb(['shell', 'am', 'kill', auraPackage], { quiet: true });
  await delay(2000);
  // am kill is best-effort and may leave a bound service alive. Only the
  // dedicated debug emulator may use a same-UID signal as a fallback.
  if (auraProcessPid() === previousPid) {
    runAdb(['shell', 'run-as', auraPackage, 'kill', '-9', previousPid], {
      quiet: true,
    });
  }

  for (let attempt = 0; attempt < 120; attempt += 1) {
    const pid = auraProcessPid();
    if (pid && pid !== previousPid && isListenerLive()) return pid;
    await delay(500);
  }
  throw new Error('Aura did not recreate and rebind without an Activity launch.');
}

function readIsolatedReceipt() {
  const output = tryAdb(['shell', 'run-as', auraPackage, 'cat', isolatedReceipt]);
  const match = /^pid=(\d+)\npersistedCallbacks=(\d+)\npending=(\d+)\s*$/.exec(output);
  return match ? { pid: match[1], callbacks: Number(match[2]), pending: Number(match[3]) } : null;
}

async function waitForIsolated(predicate, label) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (predicate()) return;
    await delay(500);
  }
  throw new Error(label + ' did not complete.');
}

function killVerifiedProcess(processName, pid) {
  if (!pid || auraProcessPid(processName) !== pid) {
    throw new Error('Expected exact debug process before termination.');
  }
  runAdb(['shell', 'run-as', auraPackage, 'kill', '-9', pid], { quiet: true });
}

async function verifyIsolatedListener() {
  // The actual product listener has already been revoked by the original test.
  // Never run the experimental component alongside the production listeners.
  await waitForListenerNotLive('Product listener teardown before isolation proof');
  if (isListenerComponentLive(legacyListenerComponent)) {
    throw new Error('Legacy listener must be absent during isolation proof.');
  }
  await startHarness('isolated-prepare');
  runAdb(['shell', 'cmd', 'notification', 'allow_listener', isolatedComponent]);
  try {
    await waitForIsolated(
      () => isListenerComponentLive(isolatedComponent) && !!auraProcessPid(isolatedProcess),
      'Isolated framework binding',
    );
    const detectorPid = auraProcessPid(isolatedProcess);
    const uiPid = auraProcessPid();
    if (!uiPid || !detectorPid || uiPid === detectorPid) {
      throw new Error('Expected separate UI and detector PIDs.');
    }
    killVerifiedProcess(auraPackage, uiPid);
    await waitForIsolated(() => auraProcessPid() !== uiPid, 'UI process termination');
    if (auraProcessPid(isolatedProcess) !== detectorPid || !isListenerComponentLive(isolatedComponent)) {
      throw new Error('Isolated listener died with UI process.');
    }

    // Only the external source starts here, never an Aura Activity.
    const before = readIsolatedReceipt();
    await postSyntheticNotification();
    await waitForIsolated(() => {
      const receipt = readIsolatedReceipt();
      return receipt?.pid === detectorPid && receipt.callbacks > (before?.callbacks ?? 0) && receipt.pending > 0;
    }, 'Persisted synthetic payment after UI process death');
    if (auraProcessPid() === uiPid || auraProcessPid(isolatedProcess) !== detectorPid ||
        !isListenerComponentLive(isolatedComponent)) {
      throw new Error('Isolated listener did not survive UI termination.');
    }
    console.log('Isolated synthetic listener persisted payment after UI process death: PASS');

    // Kill only the experimental process. Require Android to recreate its
    // real listener binding before posting a new notification or starting UI.
    killVerifiedProcess(isolatedProcess, detectorPid);
    await waitForIsolated(() => {
      const pid = auraProcessPid(isolatedProcess);
      return !!pid && pid !== detectorPid && isListenerComponentLive(isolatedComponent);
    }, 'Isolated detector system rebind');
    const recreatedPid = auraProcessPid(isolatedProcess);
    await postSyntheticNotification();
    await waitForIsolated(() => {
      const receipt = readIsolatedReceipt();
      return receipt?.pid === recreatedPid && receipt.callbacks > 0 && receipt.pending > 0;
    }, 'Persisted synthetic payment after detector process death');
    if (auraProcessPid(isolatedProcess) !== recreatedPid || !isListenerComponentLive(isolatedComponent)) {
      throw new Error('Recreated isolated listener did not remain live.');
    }
    console.log('Isolated synthetic listener system rebind and persistence after detector death: PASS');
  } finally {
    bestEffortAdb(['shell', 'cmd', 'notification', 'disallow_listener', isolatedComponent]);
    await startHarness('isolated-cleanup');
  }
}

async function waitForBoot() {
  runAdb(['wait-for-device'], { quiet: true });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const completed = tryAdb([
      'shell',
      'getprop',
      'sys.boot_completed',
    ]).trim();
    if (completed === '1') {
      await delay(1500);
      return;
    }
    await delay(1000);
  }
  throw new Error('Emulator did not finish booting within 120 seconds.');
}

async function cleanup() {
  try {
    await startHarness('cleanup', { timeoutMs: 5_000 });
  } catch {
    // Cleanup is deliberately idempotent.
  }
  bestEffortAdb(['shell', 'cmd', 'notification', 'disallow_listener', listenerComponent]);
  bestEffortAdb(['shell', 'cmd', 'notification', 'disallow_listener', legacyListenerComponent]);
  bestEffortAdb(['shell', 'cmd', 'notification', 'disallow_listener', isolatedComponent]);
  bestEffortAdb(['uninstall', sourcePackage]);
}

const qualifiedProcess = `${auraPackage}:payment_detector`;
const qualificationComponent =
  `${auraPackage}/com.staituned.aura.DetectorTopologyQualificationActivity`;
const qualificationReceipt = 'files/aura_detector_topology_qualification.json';

async function topologyCommand(mode) {
  const request = randomUUID().replaceAll('-', '');
  runAdb(['shell', 'am', 'start', '-W', '-n', qualificationComponent,
    '--es', 'mode', mode, '--es', 'request', request], { quiet: true });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const raw = tryAdb(['shell', 'run-as', auraPackage, 'cat', qualificationReceipt]);
    let result;
    try {
      result = JSON.parse(raw);
    } catch {
      // Atomic receipt may not exist yet.
    }
    if (result?.request === request) {
      if (result.ok !== true) {
        const stages = ['route', 'seed', 'probe', 'checkpoint', 'exercise', 'owner-change', 'owner-register', 'owner-before-list', 'owner-stale-register', 'owner-switch', 'owner-after-list', 'owner-stale-update', 'owner-stale-purge', 'owner-logout', 'owner-scheduling', 'cleanup', 'register', 'settings', 'candidates', 'maintenance', 'acceptance', 'get-candidate', 'candidates-after-acceptance', 'fixture', 'diagnostics', 'access', 'receipt'];
        const errors = ['NATIVE_UNAVAILABLE', 'OWNER_SESSION_STALE', 'BULK_NO_SESSION', 'BULK_TRANSPORT', 'BULK_SERVER_BUSY', 'BULK_OWNER_SESSION_STALE', 'BULK_MALFORMED_RESPONSE', 'BULK_STALE_CLIENT', 'BULK_SERVER_UNAVAILABLE', 'PAYLOAD_UNAVAILABLE', 'CANDIDATE_NOT_FOUND', 'ARGUMENT_INVALID', 'CHECK_FAILED', 'UNEXPECTED'];
        const stage = stages.includes(result.stage) ? result.stage : 'unknown';
        const error = errors.includes(result.error) ? result.error : 'unknown';
        throw new Error('Topology command failed: ' + mode + ' / ' + stage + ' / ' + error);
      }
      return result;
    }
    await delay(500);
  }
  throw new Error('Topology command timed out: ' + mode);
}

async function waitForTopology(predicate, label) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const result = await topologyCommand('probe');
    if (predicate(result)) return result;
    await delay(500);
  }
  throw new Error(label + ' did not complete.');
}

function assertTopology(condition, label) {
  if (!condition) throw new Error(label);
}

async function verifyActualDetectorTopology() {
  // Runs only after the baseline verifier on the dedicated API36 emulator.
  // Never clear or install on a tester's phone. Preserve the same debug app
  // ID, signing key, notification grant and data across each APK replacement.
  assertDedicatedEmulator();
  const temp = mkdtempSync(join(tmpdir(), 'aura-detector-qualification-'));
  const baseline = join(temp, 'baseline.apk');
  const qualified = join(temp, 'qualified.apk');
  copyFileSync(auraApk, baseline);
  try {
    runAdb(['shell', 'pm', 'clear', auraPackage], { quiet: true });
    runAdb(['shell', 'run-as', auraPackage, 'mkdir', '-p', 'files'], { quiet: true });
    runAdb(['shell', 'run-as', auraPackage, 'touch', 'files/aura_detector_topology_host_opt_in'], { quiet: true });
    runAdb(['install', '-r', sourceApk], { quiet: true });
    runAdb(['shell', 'pm', 'grant', sourcePackage, 'android.permission.POST_NOTIFICATIONS'], { quiet: true });
    await topologyCommand('seed');
    runAdb(['shell', 'cmd', 'notification', 'allow_listener', listenerComponent]);
    await waitForListenerLive('Baseline V2 binding');
    await postSyntheticNotification();
    await waitForTopology(p => p.pending === 1 && p.connected, 'Baseline synthetic fixture');
    const checkpoint = await topologyCommand('checkpoint');
    assertTopology(checkpoint.sameFixture && !checkpoint.qualified, 'Baseline checkpoint invalid');

    run('bash', ['scripts/run-android-gradle.sh', '-PauraDetectorQualification=true', ':app:assembleDebug']);
    copyFileSync(auraApk, qualified);
    runAdb(['install', '-r', qualified], { quiet: true });
    await waitForIsolated(() => !!auraProcessPid(qualifiedProcess) && isListenerLive(), 'Actual V2 binding after topology upgrade');
    const upgraded = await topologyCommand('probe');
    assertTopology(upgraded.qualified && upgraded.sameFixture && upgraded.approved &&
      upgraded.connected && upgraded.legacyConnections === 0, 'Upgrade lost grant, data or V2 ownership');
    console.log('Actual V2 topology upgrade preserves grant and encrypted candidate: PASS');

    const detectorPid = auraProcessPid(qualifiedProcess);
    const uiPid = auraProcessPid();
    assertTopology(detectorPid && uiPid && detectorPid !== uiPid, 'Expected separate actual detector and UI PIDs');
    killVerifiedProcess(auraPackage, uiPid);
    await waitForIsolated(() => auraProcessPid() !== uiPid, 'Actual UI process termination');
    assertTopology(auraProcessPid(qualifiedProcess) === detectorPid && isListenerLive(), 'Actual V2 died with UI');
    // No Aura Activity is started between death, binding check and post.
    await delay(1100);
    await postSyntheticNotification();
    await delay(2000);
    const afterUiDeath = await waitForTopology(p => p.selectedCallbacks > upgraded.selectedCallbacks &&
      p.persisted > upgraded.persisted && p.sameFixture, 'Actual V2 persistence after UI death');
    assertTopology(auraProcessPid(qualifiedProcess) === detectorPid && isListenerLive() && afterUiDeath.connected,
      'Actual V2 did not survive UI death');
    console.log('Actual V2 detector persists after UI process death: PASS');

    killVerifiedProcess(qualifiedProcess, detectorPid);
    await waitForIsolated(() => {
      const pid = auraProcessPid(qualifiedProcess);
      return !!pid && pid !== detectorPid && isListenerLive();
    }, 'Actual V2 detector recreation and system binding');
    const recreated = auraProcessPid(qualifiedProcess);
    await delay(1100);
    await postSyntheticNotification();
    await delay(2000);
    const afterDetectorDeath = await waitForTopology(p => p.selectedCallbacks > 0 && p.persisted > 0 &&
      p.sameFixture && p.connected, 'Actual V2 persistence after detector death');
    assertTopology(auraProcessPid(qualifiedProcess) === recreated && afterDetectorDeath.approved &&
      afterDetectorDeath.uiPid === afterUiDeath.uiPid,
      'Recreated actual detector or retained UI client not stable');
    console.log('Actual V2 detector rebinds and persists after detector process death: PASS');

    const exercised = await topologyCommand('exercise');
    assertTopology(exercised.sameFixture, 'Actual IPC acceptance recovery lost fixture');
    console.log('Actual private IPC maintenance, acceptance recovery and invalidation: PASS');

    const beforeRevocation = await topologyCommand('probe');
    runAdb(['shell', 'cmd', 'notification', 'disallow_listener', listenerComponent]);
    await waitForListenerNotLive('Actual V2 revocation');
    await postSyntheticNotification();
    await delay(1500);
    const revoked = await topologyCommand('probe');
    assertTopology(!revoked.approved && !revoked.connected &&
      revoked.selectedCallbacks === beforeRevocation.selectedCallbacks &&
      revoked.exact === beforeRevocation.exact && revoked.sameFixture, 'Actual V2 processed after grant revocation');
    console.log('Actual V2 grant revocation stops processing: PASS');
    runAdb(['shell', 'cmd', 'notification', 'allow_listener', listenerComponent]);
    await waitForListenerLive('Actual V2 restored binding');

    runAdb(['install', '-r', baseline], { quiet: true });
    await waitForListenerLive('Actual V2 binding after rollback');
    const rolledBack = await topologyCommand('probe');
    assertTopology(!rolledBack.qualified && rolledBack.sameFixture && rolledBack.approved &&
      rolledBack.connected, 'Rollback lost grant or encrypted candidate');
    console.log('Actual V2 topology rollback preserves grant and encrypted candidate: PASS');

    runAdb(['install', '-r', qualified], { quiet: true });
    await waitForIsolated(() => !!auraProcessPid(qualifiedProcess) && isListenerLive(), 'Reinstall qualified topology');
    const boundary = await topologyCommand('owner-change');
    assertTopology(boundary.ownerIsolation, 'Actual IPC owner transition failed');
    console.log('Actual private IPC owner change and logout isolation: PASS');
  } finally {
    // Restore the baseline topology even on a qualification failure, then
    // clean only the debug emulator fixture. Rebuild normal debug output.
    try {
      bestEffortAdb(['shell', 'cmd', 'notification', 'disallow_listener', listenerComponent]);
      runAdb(['install', '-r', baseline], { quiet: true });
      await topologyCommand('cleanup');
    } finally {
      bestEffortAdb(['shell', 'run-as', auraPackage, 'rm', '-f', 'files/aura_detector_topology_host_opt_in', qualificationReceipt]);
      bestEffortAdb(['uninstall', sourcePackage]);
      rmSync(temp, { recursive: true, force: true });
      run('bash', ['scripts/run-android-gradle.sh', ':app:assembleDebug']);
    }
  }
}

async function main() {
  assertDedicatedEmulator();
  await cleanup();

  run('bash', [
    'scripts/run-android-gradle.sh',
    ':app:assembleDebug',
    ':notification-test-source:assembleDebug',
  ]);
  runAdb(['install', '-r', auraApk]);
  runAdb(['install', '-r', sourceApk]);
  grantSourceNotificationPermission();
  runAdb([
    'shell',
    'cmd',
    'notification',
    'allow_listener',
    listenerComponent,
  ]);

  try {
    await startHarness('simulate');
    await waitForProbe(
      (probe) => Number(probe.exact) >= 1,
      'Initial exact detection',
    );
    console.log('Initial V2 listener detection: PASS');

    const ownershipProbe = await readProbe();
    if (
      ownershipProbe.currentConnected !== 'true' ||
      ownershipProbe.legacyConnected === 'true'
    ) {
      throw new Error('V2 did not exclusively own Aura runtime listener processing.');
    }
    console.log('V2 exclusively owns Aura runtime listener processing: PASS');

    const beforeBlackout = await readProbe();
    runAdb([
      'shell',
      'cmd',
      'notification',
      'disallow_listener',
      listenerComponent,
    ]);
    await waitForListenerNotLive('Listener blackout setup');
    await postSyntheticNotification();
    await delay(750);
    runAdb([
      'shell',
      'cmd',
      'notification',
      'allow_listener',
      listenerComponent,
    ]);
    await waitForListenerLive('Listener reconnect after missed notification');
    await waitForProbe(
      (probe) => Number(probe.exact) > Number(beforeBlackout.exact),
      'Missed active notification reconciliation',
      80,
    );
    console.log('Missed active payment reconciliation: PASS');

    const recreatedPid = await recreateAuraProcess();
    // Do not open the probe Activity before observing a new PID and a live
    // framework binding. Post from the external source first.
    await postSyntheticNotification();
    await delay(3000);
    if (auraProcessPid() !== recreatedPid || !isListenerLive()) {
      throw new Error('Recreated Aura listener did not remain live.');
    }
    const afterProcessRecreation = await readProbe();
    if (
      auraProcessPid() !== recreatedPid ||
      afterProcessRecreation.currentConnected !== 'true' ||
      !(Number(afterProcessRecreation.selectedCallbacks) >= 1) ||
      !(Number(afterProcessRecreation.exact) >= 1)
    ) {
      throw new Error(
        'Fresh process did not observe a selected posted callback and exact match.',
      );
    }
    console.log('Verified process recreation, background rebind and posted callback: PASS');

    runAdb(['reboot'], { quiet: true });
    await waitForBoot();
    await waitForListenerLive('Listener system rebind after emulator reboot');
    await postSyntheticNotification();
    await delay(1500);
    const afterReboot = await readProbe();
    if (Number(afterReboot.exact) < 1) {
      throw new Error(
        'Detection after emulator reboot failed before Aura UI restart.',
      );
    }
    console.log(`API ${expectedApi} background reboot recovery: PASS`);

    const beforeRevocation = await readProbe();
    runAdb([
      'shell',
      'cmd',
      'notification',
      'disallow_listener',
      listenerComponent,
    ]);
    await delay(500);
    await postSyntheticNotification();
    await delay(1500);
    const afterRevocation = await readProbe();
    if (afterRevocation.exact !== beforeRevocation.exact) {
      throw new Error('A notification was processed after listener revocation.');
    }
    console.log('Listener revocation stops processing: PASS');

    await verifyIsolatedListener();
  } finally {
    await cleanup();
  }
  if (process.argv.includes('--qualify-actual-topology')) await verifyActualDetectorTopology();
}

main().catch(async (error) => {
  if (dedicatedEmulatorVerified) await cleanup();
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
