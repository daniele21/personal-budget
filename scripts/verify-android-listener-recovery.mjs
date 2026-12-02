import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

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

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: projectDirectory,
    encoding: 'utf8',
    stdio: options.quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
}

function runAdb(args, options = {}) {
  const serialArguments = selectedSerial ? ['-s', selectedSerial] : [];
  return run(adb, [...serialArguments, ...args], options);
}

function tryAdb(args) {
  try {
    return runAdb(args, { quiet: true });
  } catch {
    return '';
  }
}

function assertDedicatedEmulator() {
  const devices = run(adb, ['devices'], { quiet: true })
    .split('\n')
    .slice(1)
    .filter((line) => line.endsWith('\tdevice'))
    .map((line) => line.split('\t')[0]);
  if (!selectedSerial) {
    throw new Error(
      'Set ANDROID_SERIAL to the dedicated API 36 emulator that may be rebooted.',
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
  if (sdk !== '36') {
    throw new Error(`Expected API 36, found API ${sdk || 'unknown'}.`);
  }
}

function startHarness(mode) {
  runAdb(
    [
      'shell',
      'am',
      'start',
      '-W',
      '-n',
      setupComponent,
      '--es',
      'mode',
      mode,
    ],
    { quiet: true },
  );
}

function postSyntheticNotification() {
  // This debug-only source entrypoint belongs to the external test APK, not
  // Aura. Starting it verifies listener recovery without first waking Aura UI.
  runAdb(
    ['shell', 'am', 'start', '-W', '-n', sourceActivity],
    { quiet: true },
  );
}

function readProbe() {
  startHarness('probe');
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
    const probe = readProbe();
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
  startHarness('isolated-prepare');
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
    postSyntheticNotification();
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
    postSyntheticNotification();
    await waitForIsolated(() => {
      const receipt = readIsolatedReceipt();
      return receipt?.pid === recreatedPid && receipt.callbacks > 0 && receipt.pending > 0;
    }, 'Persisted synthetic payment after detector process death');
    if (auraProcessPid(isolatedProcess) !== recreatedPid || !isListenerComponentLive(isolatedComponent)) {
      throw new Error('Recreated isolated listener did not remain live.');
    }
    console.log('Isolated synthetic listener system rebind and persistence after detector death: PASS');
  } finally {
    tryAdb(['shell', 'cmd', 'notification', 'disallow_listener', isolatedComponent]);
    startHarness('isolated-cleanup');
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

function cleanup() {
  try {
    startHarness('cleanup');
  } catch {
    // Cleanup is deliberately idempotent.
  }
  tryAdb(['shell', 'cmd', 'notification', 'disallow_listener', listenerComponent]);
  tryAdb(['shell', 'cmd', 'notification', 'disallow_listener', legacyListenerComponent]);
  tryAdb(['shell', 'cmd', 'notification', 'disallow_listener', isolatedComponent]);
  tryAdb(['uninstall', sourcePackage]);
}

async function main() {
  assertDedicatedEmulator();
  cleanup();

  run('bash', [
    'scripts/run-android-gradle.sh',
    ':app:assembleDebug',
    ':notification-test-source:assembleDebug',
  ]);
  runAdb(['install', '-r', auraApk]);
  runAdb(['install', '-r', sourceApk]);
  runAdb([
    'shell',
    'pm',
    'grant',
    sourcePackage,
    'android.permission.POST_NOTIFICATIONS',
  ]);
  runAdb([
    'shell',
    'cmd',
    'notification',
    'allow_listener',
    listenerComponent,
  ]);

  try {
    startHarness('simulate');
    await waitForProbe(
      (probe) => Number(probe.exact) >= 1,
      'Initial exact detection',
    );
    console.log('Initial V2 listener detection: PASS');

    const ownershipProbe = readProbe();
    if (
      ownershipProbe.currentConnected !== 'true' ||
      ownershipProbe.legacyConnected === 'true'
    ) {
      throw new Error('V2 did not exclusively own Aura runtime listener processing.');
    }
    console.log('V2 exclusively owns Aura runtime listener processing: PASS');

    const beforeBlackout = readProbe();
    runAdb([
      'shell',
      'cmd',
      'notification',
      'disallow_listener',
      listenerComponent,
    ]);
    await waitForListenerNotLive('Listener blackout setup');
    postSyntheticNotification();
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
    postSyntheticNotification();
    await delay(3000);
    if (auraProcessPid() !== recreatedPid || !isListenerLive()) {
      throw new Error('Recreated Aura listener did not remain live.');
    }
    const afterProcessRecreation = readProbe();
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
    postSyntheticNotification();
    await delay(1500);
    const afterReboot = readProbe();
    if (Number(afterReboot.exact) < 1) {
      throw new Error(
        'Detection after emulator reboot failed before Aura UI restart.',
      );
    }
    console.log('API 36 background reboot recovery: PASS');

    const beforeRevocation = readProbe();
    runAdb([
      'shell',
      'cmd',
      'notification',
      'disallow_listener',
      listenerComponent,
    ]);
    await delay(500);
    postSyntheticNotification();
    await delay(1500);
    const afterRevocation = readProbe();
    if (afterRevocation.exact !== beforeRevocation.exact) {
      throw new Error('A notification was processed after listener revocation.');
    }
    console.log('Listener revocation stops processing: PASS');

    await verifyIsolatedListener();
  } finally {
    cleanup();
  }
}

main().catch((error) => {
  cleanup();
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
