import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function readProjectFile(path: string): string {
  return readFileSync(resolve(process.cwd(), path), 'utf8');
}

function readProjectTree(path: string): string {
  const root = resolve(process.cwd(), path);
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:java|kt)$/.test(entry.name))
    .map((entry) => readFileSync(resolve(entry.parentPath, entry.name), 'utf8'))
    .join('\n');
}

describe('Android security configuration', () => {
  it('keeps the bundled runtime behind a restrictive CSP', () => {
    const html = readProjectFile('index.html');
    const hosting = JSON.parse(readProjectFile('firebase.json')) as {
      hosting: {
        headers: Array<{
          headers: Array<{ key: string; value: string }>;
        }>;
      };
    };
    const csp = hosting.hosting.headers[0].headers.find(
      ({ key }) => key === 'Content-Security-Policy',
    )?.value;

    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it('disables backup, cleartext traffic, and remote Capacitor runtime URLs', () => {
    const manifest = readProjectFile('android/app/src/main/AndroidManifest.xml');
    const legacyBackupRules = readProjectFile(
      'android/app/src/main/res/xml/backup_rules.xml',
    );
    const extractionRules = readProjectFile(
      'android/app/src/main/res/xml/data_extraction_rules.xml',
    );
    const networkPolicy = readProjectFile(
      'android/app/src/main/res/xml/network_security_config.xml',
    );
    const capacitorConfig = readProjectFile('capacitor.config.ts');

    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).toContain('android:dataExtractionRules="@xml/data_extraction_rules"');
    expect(manifest).toContain('android:fullBackupContent="@xml/backup_rules"');
    for (const domain of ['root', 'file', 'database', 'sharedpref', 'external']) {
      expect(legacyBackupRules).toContain(
        `<exclude domain="${domain}" path="." />`,
      );
      expect(extractionRules.match(
        new RegExp(`<exclude domain="${domain}" path="\\." />`, 'g'),
      )).toHaveLength(2);
    }
    expect(manifest).toContain('android:usesCleartextTraffic="false"');
    expect(networkPolicy).toContain('cleartextTrafficPermitted="false"');
    expect(capacitorConfig).not.toMatch(/\burl\s*:/);
  });

  it('enables release shrinking and strips Android log calls', () => {
    const build = readProjectFile('android/app/build.gradle');
    const rules = readProjectFile('android/app/proguard-rules.pro');

    expect(build).toContain("apply plugin: 'com.google.gms.google-services'");
    expect(build).not.toContain("file('google-services.json')");
    expect(build).toContain('minifyEnabled true');
    expect(build).toContain('shrinkResources true');
    expect(rules).toContain('-assumenosideeffects class android.util.Log');
  });

  it('keeps the M7 candidate bridge minimized and has no crash-reporting SDK', () => {
    const plugin = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/PaymentDetectionPrivacyPlugin.kt',
    );
    const mapper = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/bridge/PaymentDetectionBridgeContract.kt',
    );
    const packageManifest = JSON.parse(readProjectFile('package.json')) as {
      dependencies?: Record<string, string>;
    };
    const dependencies = Object.keys(packageManifest.dependencies ?? {});

    expect(plugin).toContain('fun registerOwner');
    expect(plugin).toContain('fun purgeForLogoutOrReset');
    expect(plugin).toContain('fun listCandidates');
    expect(plugin).toContain('fun beginAcceptance');
    expect(mapper).not.toMatch(
      /put\("(?:title|text|bigText|matchedRuleId|ruleVersion|technicalFingerprint|semanticFingerprint)"/,
    );
    expect(dependencies).not.toContain('@sentry/react');
    expect(dependencies).not.toContain('@sentry/capacitor');
    expect(dependencies).not.toContain('@react-native-firebase/crashlytics');
  });

  it('keeps the native detection path free of network, analytics, and content logs', () => {
    const detectionSources = [
      readProjectTree(
        'android/app/src/main/java/com/staituned/aura/paymentdetection',
      ),
      readProjectFile(
        'android/app/src/main/java/com/staituned/aura/PaymentDetectionPrivacyPlugin.kt',
      ),
    ].join('\n');

    expect(detectionSources).not.toMatch(
      /\b(?:java\.net|HttpURLConnection|okhttp|retrofit|Firebase|Gemini|Analytics)\b/,
    );
    expect(detectionSources).not.toMatch(/\bLog\.(?:v|d|i|w|e|wtf)\s*\(/);
  });

  it('keeps M7 notification actions internal, immutable, and redacted', () => {
    const manifest = readProjectFile('android/app/src/main/AndroidManifest.xml');
    const notifier = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/notification/PaymentCandidateNotifier.kt',
    );

    expect(manifest).toMatch(
      /<receiver[\s\S]*PaymentCandidateActionReceiver[\s\S]*android:exported="false"\s*\/>/,
    );
    expect(notifier).toContain('PendingIntent.FLAG_IMMUTABLE');
    expect(notifier).toContain('setPublicVersion(publicVersion)');
    expect(notifier).toContain('VISIBILITY_PRIVATE');
    expect(notifier).not.toMatch(/\b(amountMinorUnits|merchant|sourceAppId)\b/);
  });

  it('keeps the M4 listener system-bound and package visibility finite', () => {
    const manifest = readProjectFile('android/app/src/main/AndroidManifest.xml');
    const catalog = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/data/SupportedPaymentAppCatalog.kt',
    );
    const listener = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/listener/AuraNotificationListenerService.kt',
    );
    const accessController = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/listener/NotificationAccessController.kt',
    );
    const plugin = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/PaymentDetectionPrivacyPlugin.kt',
    );
    const recoveryWorker = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/service/PaymentListenerRecoveryWorker.kt',
    );
    const recoveryCoordinator = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/service/PaymentListenerRecoveryCoordinator.kt',
    );
    const maintenanceCommands = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/service/PaymentDetectorMaintenanceCommands.kt',
    );
    const cleanupWorker = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/service/CandidateCleanupWorker.kt',
    );
    const gate = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/listener/PaymentNotificationGate.kt',
    );
    const notifier = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/notification/PaymentCandidateNotifier.kt',
    );
    const mainActivity = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/MainActivity.java',
    );

    expect(manifest).toContain(
      'android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"',
    );
    expect(manifest).toContain(
      'android:name=".paymentdetection.listener.AuraNotificationListenerService"',
    );
    expect(manifest).toContain(
      'android:name=".paymentdetection.listener.AuraNotificationListenerServiceV2"',
    );
    expect(manifest).not.toContain('QUERY_ALL_PACKAGES');
    expect(manifest).not.toContain('android.permission.READ_SMS');
    expect(manifest).not.toContain('android.permission.BIND_ACCESSIBILITY_SERVICE');
    expect(catalog).toContain('com.staituned.aura.syntheticnotifications');
    expect(catalog).toContain('com.latuabancaperandroid');
    expect(catalog).toContain('com.google.android.apps.walletnfcrel');
    expect(catalog).toContain('com.paypal.android.p2pmobile');
    expect(catalog.match(/packageName = "/g)).toHaveLength(4);
    expect(manifest).toContain(
      'android.service.notification.default_filter_types',
    );
    expect(manifest).toContain(
      'android:value="conversations|alerting|silent|ongoing"',
    );
    expect(manifest).not.toContain(
      'android.service.notification.disabled_filter_types',
    );
    expect(listener).toContain('migrateNotificationFilter(');
    expect(listener).toContain('FLAG_FILTER_TYPE_SILENT');
    expect(listener).toContain('PaymentListenerGeneration.LEGACY');
    expect(listener).toContain('PaymentListenerGeneration.CURRENT');
    expect(listener).toContain('probeAndReconcile()');
    expect(listener).toContain('override fun retireBinding()');
    expect(listener).toContain('PaymentDetectionListenerRuntime.retireBinding');
    expect(listener).toContain('activeNotifications.toList()');
    expect(listener).toContain('recoveryWindowStartedAt()');
    expect(listener).toContain('.filter { settingsStore.isProcessingAllowed(it.packageName) }');
    expect(listener).toContain('.sortedByDescending { it.postTime }');
    expect(listener).toContain('MAX_RECOVERY_NOTIFICATIONS');
    expect(listener).toContain('hasEvidenceOfMissedSelectedCallback');
    expect(listener).toContain('MISSED_CALLBACK_RECOVERED');
    expect(listener).toContain('HEALTH_HEARTBEAT_INTERVAL_MS = 60_000L');
    expect(listener).toContain('scheduleReconnectSettleReconciliations');
    expect(listener).toContain('RECONNECT_SETTLE_DELAYS_MS');
    expect(listener).toContain('longArrayOf(1_000L, 3_000L, 7_000L)');
    expect(listener).toContain(
      'mainHandler.removeCallbacks(reconnectSettleReconciliation)',
    );
    expect(listener).toContain('wasNotificationProcessed');
    expect(listener).toContain('markNotificationProcessed');
    expect(listener).toContain('it.postTime');
    expect(listener).not.toContain('markNotificationObserved');
    expect(accessController).toContain('forceRebindIfGranted');
    expect(accessController).toContain('NotificationListenerService.requestUnbind');
    expect(accessController).toContain('setComponentEnabledSetting');
    expect(accessController).toContain('COMPONENT_ENABLED_STATE_DISABLED');
    expect(accessController).toContain('synchronizeComponentLifecycle');
    const listenerComponent = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/listener/CurrentNotificationListenerComponent.kt',
    );
    expect(listenerComponent).toContain('AuraNotificationListenerServiceV2::class.java');
    expect(accessController).toContain('currentNotificationListenerComponent(context)');
    expect(accessController).toContain('migrationRequired');
    const nativeController = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/service/PaymentDetectionNativeController.kt',
    );
    expect(nativeController).toContain('recoverNotificationListenerIfNeeded');
    expect(nativeController).toContain('PaymentListenerRecoveryCoordinator(context).recoverNow()');
    expect(plugin).toContain('native.getStatusSettings()');
    expect(plugin).toContain('native.repairNotificationListener()');
    expect(nativeController).not.toContain('com.getcapacitor');
    const endpoint = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/service/PaymentDetectionNativeEndpoint.kt',
    );
    const settingsUi = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/service/PaymentDetectionSettingsUi.kt',
    );
    expect(nativeController).toContain(': PaymentDetectionNativeEndpoint');
    expect(plugin).toContain('private val native: PaymentDetectionNativeEndpoint');
    expect(plugin).toContain('get() = nativeStartup.get()');
    expect(plugin).toContain('settingsUi.openNotificationAccessSettings()');
    expect(plugin).toContain('settingsUi.openPaymentAlertSettings()');
    expect(endpoint).not.toMatch(/fun openNotificationAccessSettings|fun openPaymentAlertSettings|import android\.content\.Intent|import com\.getcapacitor/);
    expect(settingsUi).toContain('currentNotificationListenerComponent(context).flattenToString()');
    expect(settingsUi).toContain('Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS');
    expect(settingsUi).toContain('Application.getProcessName() == this.context.packageName');
    expect(settingsUi).not.toMatch(/NotificationAccessController\(|PaymentDetectionPrivacyStore|PaymentDetectionSettingsStore|PaymentCandidateRepository/);
    expect(plugin).not.toMatch(/PaymentCandidateRepository|PaymentDetectionPrivacyStore|PaymentDetectionSettingsStore/);
    expect(plugin).toContain('repairNotificationListener');
    expect(plugin).toContain('listenerAccessUpgradeRequired');
    expect(plugin).toContain('candidateNotificationsEnabled');
    expect(plugin).toContain('openPaymentAlertSettings');
    expect(recoveryWorker).toContain('PeriodicWorkRequestBuilder<PaymentListenerRecoveryWorker>');
    expect(recoveryWorker).toContain('15,');
    expect(recoveryWorker).toContain('TimeUnit.MINUTES');
    expect(recoveryCoordinator).toContain('settings.requestedEnabled');
    expect(recoveryCoordinator).toContain('synchronizeComponentLifecycle');
    expect(recoveryCoordinator).toContain('PaymentDetectionListenerRuntime.retireBinding');
    expect(recoveryCoordinator).toContain('PaymentDetectionListenerRuntime.armHealthHeartbeat');
    expect(recoveryCoordinator).toContain('PaymentDetectionListenerRuntime.probeAndReconcile');
    expect(recoveryCoordinator).toContain('forceRebindIfGranted()');
    expect(recoveryCoordinator).toContain('PaymentListenerProbeResult.MISSED_CALLBACK_RECOVERED');
    expect(recoveryCoordinator).toContain('RECONCILED_AND_REBIND_REQUESTED');
    expect(recoveryCoordinator).not.toContain('PaymentDetectionListenerRuntime.isConnected()');
    expect(recoveryWorker).not.toMatch(/PaymentDetectionPrivacyStore|PaymentDetectionSettingsStore|PaymentDetectionListenerRuntime/);
    expect(cleanupWorker).not.toMatch(/PaymentCandidateRepository|PaymentDetectionPrivacyStore/);
    expect(recoveryWorker).toContain('PaymentDetectorMaintenanceRoute.endpoint(applicationContext).recoverListener()');
    expect(recoveryWorker).toContain('PaymentDetectorMaintenanceRoute.endpoint(appContext).recoveryScheduling()');
    expect(recoveryWorker).toContain('reconciler.request(');
    expect(recoveryWorker).toContain('reconciler.invalidateAndRun { cancelCurrent(context) }');
    expect(recoveryWorker).toContain('PaymentDetectorSchedulerOwner.requireDefaultProcess(appContext)');
    expect(cleanupWorker).toContain('PaymentDetectorSchedulerOwner.requireDefaultProcess(context)');
    const schedulingReconciler = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/service/RecoveryScheduleReconciler.kt',
    );
    expect(schedulingReconciler).toContain('request.generation == generation');
    expect(schedulingReconciler).toContain('pending = Request(++generation, read, apply)');
    expect(schedulingReconciler).toContain('pending = null');
    expect(schedulingReconciler).toContain('RecoverySchedulingDecision.PRESERVE_EXISTING');
    expect(cleanupWorker).toContain('PaymentDetectorMaintenanceRoute.endpoint(applicationContext).cleanupCandidates()');
    expect(cleanupWorker).toContain('CandidateCleanupOutcome.UNAVAILABLE -> Result.retry()');
    expect(maintenanceCommands).toContain('PaymentListenerRecoveryCoordinator(context).recoverNow()');
    expect(maintenanceCommands).toContain('PaymentCandidateRepository(context = context, privacyStore = privacyStore).cleanup()');
    expect(maintenanceCommands).not.toMatch(/import androidx\.work|com\.getcapacitor/);
    expect(gate).toContain('?.shutdown()');
    expect(gate).toContain('RejectedExecutionException');
    expect(gate).not.toContain('shutdownNow()');
    expect(mainActivity).toContain('PaymentListenerRecoveryScheduler.sync(this)');
    expect(recoveryWorker).toContain('fun sync(context: Context)');
    expect(recoveryWorker).toContain('fun cancel(context: Context)');
    expect(recoveryWorker).toContain('cancelUniqueWork(PERIODIC_WORK)');
    expect(notifier).toContain('getNotificationChannel(CHANNEL_ID)');
    expect(notifier).toContain('NotificationManager.IMPORTANCE_NONE');
    expect(notifier).toContain('ACTION_CHANNEL_NOTIFICATION_SETTINGS');
    expect(listener.indexOf('notification.packageName')).toBeLessThan(
      listener.indexOf('notification.notification'),
    );
  });

  it('keeps Wallet simulation emulator-only and self-cleaning', () => {
    const packageManifest = JSON.parse(readProjectFile('package.json')) as {
      scripts: Record<string, string>;
    };
    const simulation = readProjectFile(
      'scripts/simulate-wallet-notification.mjs',
    );
    const testSourceBuild = readProjectFile(
      'android/notification-test-source/build.gradle',
    );
    const debugSourceManifest = readProjectFile(
      'android/notification-test-source/src/debug/AndroidManifest.xml',
    );

    expect(
      packageManifest.scripts['android:simulate:wallet-notification'],
    ).toContain('simulate-wallet-notification.mjs');
    expect(simulation).toContain("getprop', 'ro.kernel.qemu");
    expect(simulation).toContain('ANDROID_SERIAL');
    expect(simulation).toContain('disallow_listener');
    expect(simulation).toContain('AuraNotificationListenerServiceV2');
    expect(simulation).toContain('legacyListenerComponent');
    expect(simulation).toContain("uninstall', sourcePackage");
    expect(simulation).toContain('finally');
    expect(testSourceBuild).toContain('variantBuilder.buildType != "debug"');
    expect(debugSourceManifest).toContain('ShellSyntheticNotificationActivity');
    expect(debugSourceManifest).toContain('android:exported="true"');
  });

  it('keeps the synthetic IPC probe private and out of release sources', () => {
    const mainManifest = readProjectFile('android/app/src/main/AndroidManifest.xml');
    const debugManifest = readProjectFile('android/app/src/debug/AndroidManifest.xml');
    const probe = readProjectFile(
      'android/app/src/debug/java/com/staituned/aura/paymentdetection/ipc/PaymentDetectorIpcProbeProvider.kt',
    );
    expect(mainManifest).not.toContain('PaymentDetectorIpcProbeProvider');
    expect(debugManifest).toMatch(
      /<provider\s+android:name="\.paymentdetection\.ipc\.PaymentDetectorIpcProbeProvider"[\s\S]*?android:exported="false"\s+android:grantUriPermissions="false"\s+android:process=":payment_detector_ipc_probe"\s*\/>/,
    );
    expect(probe).toContain('Binder.getCallingUid() != Process.myUid()');
    expect(probe).toContain('private const val NAMESPACE = PaymentDetectorIsolatedProbeState.NAMESPACE');
    expect(probe).not.toContain('NativePurgeReason.TOTAL_DELETION');
    const isolated = readProjectFile(
      'android/app/src/debug/java/com/staituned/aura/paymentdetection/ipc/PaymentDetectorIsolatedListenerProbe.kt',
    );
    expect(mainManifest).not.toContain('PaymentDetectorIsolatedListenerProbe');
    expect(debugManifest).toMatch(
      /<service\s+android:name="\.paymentdetection\.ipc\.PaymentDetectorIsolatedListenerProbe"[\s\S]*?android:exported="false"\s+android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"\s+android:process=":payment_detector_ipc_probe"/,
    );
    expect(isolated).toContain('source == PaymentDetectorIsolatedProbeState.SYNTHETIC_SOURCE');
    expect(isolated).toContain('const val NAMESPACE = "payment_detector_ipc_probe"');
    expect(isolated).toContain('databaseName = owner.candidateDatabaseName');
    expect(isolated).not.toContain('PaymentCandidateNotifier');
    expect(probe).not.toMatch(/PaymentCandidateRepository|NotificationListenerService|com\.getcapacitor/);
    const recoveryCommands = readProjectFile(
      'android/app/src/debug/java/com/staituned/aura/paymentdetection/ipc/SyntheticAcceptanceRecoveryCommands.kt',
    );
    expect(probe).toContain('SyntheticAcceptanceRecoveryCommands(appContext)');
    expect(recoveryCommands).toContain('Application.getProcessName() ==');
    expect(recoveryCommands).toContain(':payment_detector_ipc_probe');
    expect(recoveryCommands).toContain('namespace = PaymentDetectorIsolatedProbeState.NAMESPACE');
    expect(recoveryCommands).toContain('databaseName = owner.candidateDatabaseName');
    expect(recoveryCommands).toContain('synchronized(PaymentDetectorIsolatedProbeState.lock)');
    expect(recoveryCommands).not.toMatch(/PRODUCTION_NAMESPACE|DEFAULT_DATABASE_NAME|TOTAL_DELETION|PaymentCandidateNotifier|NotificationListenerService|com\.getcapacitor/);
  });

  it('keeps large IPC response probes fixed, synthetic and out of the release manifest', () => {
    const probe = readProjectFile(
      'android/app/src/debug/java/com/staituned/aura/paymentdetection/ipc/PaymentDetectorResponseProbe.kt',
    );
    const provider = readProjectFile(
      'android/app/src/debug/java/com/staituned/aura/paymentdetection/ipc/PaymentDetectorIpcProbeProvider.kt',
    );
    const manifest = readProjectFile('android/app/src/main/AndroidManifest.xml');
    expect(provider).toContain('PaymentDetectorResponseProbe.respond(method, arg, extras, ::reply)');
    expect(probe).toContain('candidateFixture()');
    expect(probe).toContain('recoveryFixture()');
    expect(probe).toContain('memory.setProtect(OsConstants.PROT_READ)');
    expect(probe).toContain('BUFFER_TOO_SMALL');
    expect(probe).not.toMatch(/PaymentCandidateRepository|PaymentDetectionPrivacyStore|NotificationListenerService|com\.getcapacitor/);
    expect(manifest).not.toContain('PaymentDetectorResponseProbe');
  });

  it('routes remote candidate invalidation without a financial payload or exported receiver', () => {
    const channel = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/events/PaymentCandidateInvalidation.kt',
    );
    const bus = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/events/PaymentCandidateEventBus.kt',
    );
    const plugin = readProjectFile('android/app/src/main/java/com/staituned/aura/PaymentDetectionPrivacyPlugin.kt');
    expect(channel).toContain('ContextCompat.registerReceiver(app, receiver, IntentFilter(action(app)), ContextCompat.RECEIVER_NOT_EXPORTED)');
    expect(channel).not.toMatch(/\b(?:ContextCompat|Context)\.RECEIVER_EXPORTED\b/);
    expect(channel).toContain('Intent(action(app)).setPackage(app.packageName)');
    expect(channel).toContain('Application.getProcessName() == app.packageName');
    expect(channel).toContain('pending.compareAndSet(false, true)');
    expect(channel).toContain('app.unregisterReceiver(receiver)');
    expect(channel).not.toMatch(/putExtra|putExtras|PaymentCandidateRepository|PaymentDetectionPrivacyStore/);
    expect(bus).toContain('PaymentCandidateInvalidation.signalFromDetector(context)');
    expect(plugin).toContain('PaymentCandidateInvalidation.subscribe(context)');
    expect(plugin).toContain('invalidationSubscription?.close()');
    expect(plugin).toContain('JSObject().put("reason", "updated")');
  });

  it('keeps the maintenance IPC endpoint fixed, private and bounded', () => {
    const client = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/ipc/PaymentDetectorMaintenanceIpcClient.kt',
    );
    const protocol = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/ipc/PaymentDetectorMaintenanceProtocol.kt',
    );
    const bounded = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/ipc/BoundedDetectorCall.kt',
    );
    const connection = readProjectFile(
      'android/app/src/main/java/com/staituned/aura/paymentdetection/ipc/PrivateDetectorConnection.kt',
    );
    expect(connection).toContain('acquireUnstableContentProviderClient(authority)');
    expect(connection).toContain('provider.exported || provider.grantUriPermissions');
    expect(connection).toContain('provider.applicationInfo.uid != app.applicationInfo.uid');
    expect(connection).toContain('Looper.myLooper() == Looper.getMainLooper()');
    expect(client).toContain('PrivateDetectorConnection(context, authority, detectorProcess, bounded)');
    expect(client).toContain('RecoverySchedulingDecision.PRESERVE_EXISTING');
    expect(client).toContain('CandidateCleanupOutcome.UNAVAILABLE');
    expect(client).not.toMatch(/PaymentCandidateRepository|PaymentDetectionPrivacyStore|PaymentDetectionSettingsStore/);
    expect(protocol).toContain('Binder.getCallingUid() != Process.myUid()');
    expect(protocol).toContain('extras.keySet() != setOf("version")');
    expect(bounded).toContain('ArrayBlockingQueue<Runnable>(1)');
    expect(bounded).toContain('Lane.COMMAND -> commands');
    expect(bounded).toContain('Lane.MAINTENANCE -> maintenance');
    expect(client).toContain('BoundedDetectorCall(lane = BoundedDetectorCall.Lane.MAINTENANCE)');
    expect(bounded).toContain('task.get(timeoutMillis, TimeUnit.MILLISECONDS)');
    expect(bounded).toContain('executor.remove(task)');
  });

  it('streams complete bulk responses through a private bounded pipe without replay', () => {
    const root = 'android/app/src/main/java/com/staituned/aura/paymentdetection/ipc/';
    const protocol = readProjectFile(root + 'PaymentDetectorBulkProtocol.kt');
    const client = readProjectFile(root + 'PaymentDetectorBulkIpcClient.kt');
    const frames = readProjectFile(root + 'PaymentDetectorBulkFrames.kt');
    const pipe = readProjectFile(root + 'DeadlineDetectorPipe.kt');
    expect(protocol).toContain('Binder.getCallingUid() != Process.myUid()');
    expect(protocol.indexOf('slot.tryAcquire()')).toBeLessThan(protocol.indexOf('owner.recoverAcceptance(ids)'));
    expect(protocol).toContain('PaymentRecoveryIpcPayload::decode');
    expect(protocol).toContain('destination.use');
    expect(client).toContain('ParcelFileDescriptor.createPipe()');
    expect(client).toContain('reader.use');
    expect(client).toContain('writer.use');
    expect(client).toContain('PrivateDetectorConnection');
    expect(client).not.toMatch(/PaymentCandidateRepository|PaymentDetectionPrivacyStore|retry/);
    expect(frames).toContain('input.readInt() == END_MAGIC && input.read() == -1');
    expect(frames).not.toMatch(/MAX_RECORDS|MAX_BYTES|List\(count\)|take\(/);
    expect(pipe).toContain('OsConstants.S_ISFIFO');
    expect(pipe).toContain('OsConstants.O_NONBLOCK');
    expect(pipe).toContain('Os.poll');
  });

  it('keeps the complete native IPC client typed and private', () => {
    const root = 'android/app/src/main/java/com/staituned/aura/paymentdetection/ipc/';
    const protocol = readProjectFile(root + 'PaymentDetectorNativeProtocol.kt');
    const client = readProjectFile(root + 'PaymentDetectionNativeIpcClient.kt');
    const values = readProjectFile(root + 'PaymentDetectorSmallValues.kt');
    expect(protocol).toContain('Binder.getCallingUid() != Process.myUid()');
    expect(protocol).toContain('exact("version", *keys.toTypedArray())');
    expect(protocol.indexOf('prepare(command, args)')).toBeLessThan(protocol.indexOf('prepared.operation(endpoint())'));
    expect(protocol.indexOf('ownerBoundary.requireCurrent')).toBeLessThan(protocol.indexOf('prepared.operation(endpoint())'));
    expect(client).toContain('PaymentDetectorBulkEndpoint by PaymentDetectorBulkIpcClient');
    expect(client).toContain('PrivateDetectorConnection');
    expect(client).not.toMatch(/PaymentCandidateRepository|PaymentDetectionPrivacyStore|PaymentDetectionSettingsStore/);
    expect(values).not.toMatch(/Serializable|Parcelable|PaymentCandidateEntity|technicalFingerprint|semanticFingerprint/);
    expect(readProjectFile('android/app/src/main/AndroidManifest.xml')).not.toContain('SyntheticNativeEndpoint');
  });

  it('fences private owner-dependent commands and detached responses', () => {
    const root = 'android/app/src/main/java/com/staituned/aura/paymentdetection/';
    const store = readProjectFile(root + 'data/PaymentDetectionPrivacyStore.kt');
    const small = readProjectFile(root + 'ipc/PaymentDetectorNativeProtocol.kt');
    const bulk = readProjectFile(root + 'ipc/PaymentDetectorBulkProtocol.kt');
    const client = readProjectFile(root + 'ipc/PaymentDetectorBulkIpcClient.kt');
    const gate = readProjectFile(root + 'ipc/DetectorOwnerSessionGate.kt');
    expect(store).toContain('.putString(OWNER_SESSION_KEY, SecureOpaqueId.create())');
    expect(store).toContain('state.containsKey(PURGE_JOURNAL_KEY)');
    expect(small).toContain('ownerBoundary.run');
    expect(small).toContain('OWNER_SESSION_STALE');
    expect(bulk.indexOf('ownerBoundary.requireCurrent(session)')).toBeLessThan(bulk.indexOf('owner.recoverAcceptance(ids)'));
    expect(client.indexOf('decode(stream)')).toBeLessThan(client.indexOf('DetectorNativeMethod.VERIFY_SESSION.wire'));
    expect(client).toContain('sessions.isCurrent(ticket)');
    expect(gate).toContain('invalidateAll()');
    expect(gate).toContain('transition.tryLock()');
  });

  it('routes maintenance and scheduling through their single process owners', () => {
    const root = 'android/app/src/main/java/com/staituned/aura/paymentdetection/';
    const owner = readProjectFile(root + 'data/PaymentDetectorStorageOwner.kt');
    const route = readProjectFile(root + 'service/PaymentDetectorMaintenanceRoute.kt');
    const signals = readProjectFile(root + 'service/PaymentDetectorScheduleSignals.kt');
    const receiver = readProjectFile(root + 'service/PaymentDetectorScheduleSignalReceiver.kt');
    const controller = readProjectFile(root + 'service/PaymentDetectionNativeController.kt');
    const manifest = readProjectFile('android/app/src/main/AndroidManifest.xml');
    expect(owner).toContain('Application.getProcessName() != productionProcessName(context)');
    expect(owner).toContain('fun productionProcessName(context: Context): String');
    expect(owner).toContain('R.bool.payment_detector_qualification');
    expect(owner).toContain('return context.packageName');
    expect(owner).toContain('ApplicationInfo.FLAG_DEBUGGABLE');
    expect(route).toContain('PaymentDetectorSchedulerOwner.requireDefaultProcess(app)');
    expect(route).toContain('if (ownerProcess == app.packageName)');
    expect(route).toContain('PaymentDetectorMaintenanceIpcClient(app, PaymentDetectorStorageOwner.productionAuthority(app), ownerProcess)');
    expect(route).not.toMatch(/catch\s*\(|getOrElse/);
    expect(controller).not.toContain('PaymentListenerRecoveryScheduler.');
    expect(controller).toContain('PaymentDetectorScheduleSignals.cancel(context)');
    expect(controller).toContain('PaymentDetectorScheduleSignals.repair(context)');
    expect(signals).toContain('PaymentDetectorStorageOwner.requireProductionProcess(app)');
    expect(signals).toContain('app.sendBroadcast(intent(app, hint))');
    expect(signals).not.toMatch(/putExtra|putExtras|import androidx\.work|WorkManager\.getInstance/);
    expect(receiver).toContain('PaymentDetectorSchedulerOwner.requireDefaultProcess(app)');
    expect(receiver).toContain('if (PaymentDetectorStorageOwner.productionProcessName(app) == app.packageName) return');
    expect(receiver).toContain('PaymentListenerRecoveryScheduler.syncForRepair(app)');
    expect(manifest).toMatch(/<receiver\s+android:name="\.paymentdetection\.service\.PaymentDetectorScheduleSignalReceiver"\s+android:exported="false"\s*\/>/);
  });

  it('rechecks deferred notification admission under storage exclusion before reading extras', () => {
    const root = 'android/app/src/main/java/com/staituned/aura/paymentdetection/';
    const listener = readProjectFile(root + 'listener/AuraNotificationListenerService.kt');
    const gate = readProjectFile(root + 'listener/PaymentNotificationGate.kt');
    const admission = readProjectFile(root + 'listener/OwnerNotificationAdmission.kt');
    const store = readProjectFile(root + 'data/PaymentDetectionPrivacyStore.kt');
    const repository = readProjectFile(root + 'data/PaymentCandidateRepository.kt');
    const settings = readProjectFile(root + 'data/PaymentDetectionSettingsStore.kt');
    const dispatcher = readProjectFile(root + 'ipc/PaymentDetectorCommandDispatcher.kt');
    const provider = readProjectFile(root + 'ipc/PaymentDetectorCommandProvider.kt');
    const manifest = readProjectFile('android/app/src/main/AndroidManifest.xml');
    expect(gate).toContain('admission.runIfCurrent { sink(packageName, extract()) }');
    expect(admission).toContain('privacyStore.notificationOwnerStamp() == ownerStamp');
    expect(admission).toContain('settingsStore.notificationAdmissionWindow(packageName) == admissionWindow');
    expect(admission).toContain('PaymentDetectorStorageSerial.run');
    expect(listener).toContain('ownerNotificationAdmission(');
    expect(listener).toContain('.forEach { enqueueNotification(it, ownerStamp, windowStartedAt, isReplay = true) }');
    expect(listener).toContain('shouldProcess = {');
    expect(listener).toContain('!isReplay || !PaymentDetectionListenerRuntime.wasNotificationProcessed(');
    expect(admission).toContain('shouldProcess()');
    expect(store).toContain('fun purge(reason: NativePurgeReason) = PaymentDetectorStorageSerial.run');
    expect(repository).toContain('): T = PaymentDetectorStorageSerial.run');
    expect(settings).toContain('return PaymentDetectorStorageSerial.tryRun');
    expect(dispatcher).toContain('Binder.getCallingUid() != Process.myUid()');
    expect(dispatcher).toContain('PaymentDetectorBulkProtocol.respond(method, arg, extras, ownerBoundary, bulk)');
    expect(provider).toContain('check(PaymentDetectorStorageOwner.productionProcessName(app) != app.packageName)');
    expect(provider).toContain('PaymentDetectorStorageOwner.requireProductionProcess(app)');
    expect(manifest).not.toContain('PaymentDetectorCommandProvider');
  });

  it('initializes the detector adapter on the serial Capacitor worker, not during UI load', () => {
    const root = 'android/app/src/main/java/com/staituned/aura/paymentdetection/';
    const startup = readProjectFile(root + 'service/DetectorEndpointStartup.kt');
    const route = readProjectFile(root + 'service/PaymentDetectionNativeRoute.kt');
    const owner = readProjectFile(root + 'data/PaymentDetectorStorageOwner.kt');
    const plugin = readProjectFile('android/app/src/main/java/com/staituned/aura/PaymentDetectionPrivacyPlugin.kt');
    expect(plugin).toContain('execute { runCatching { native } }');
    expect(plugin).toContain('nativeStartup.close()');
    expect(plugin).not.toContain('native.initialize()');
    expect(plugin).not.toContain('PaymentDetectionNativeController(');
    expect(plugin).toContain('ACCESS_STATUS_UNAVAILABLE');
    expect(plugin).toContain('SUPPORTED_APPS_UNAVAILABLE');
    expect(startup).toContain('requireWorker()');
    expect(startup).toContain('check(!closed)');
    expect(startup).toContain('initialize(value)');
    expect(route).toContain('Looper.myLooper() != Looper.getMainLooper()');
    expect(route).toContain('PaymentDetectorSchedulerOwner.requireDefaultProcess(app)');
    expect(route).toContain('PaymentDetectorStorageOwner.productionProcessName(app)');
    expect(route).toContain('PaymentDetectionNativeIpcClient(app, PaymentDetectorStorageOwner.productionAuthority(app), ownerProcess)');
    expect(owner).toContain('fun productionAuthority(context: Context)');
    expect(route).not.toMatch(/catch\s*\(|getOrElse/);
  });

  it('qualifies the actual detector topology only in an opt-in debug build', () => {
    const gradle = readProjectFile('android/app/build.gradle');
    const main = readProjectFile('android/app/src/main/AndroidManifest.xml');
    const debug = readProjectFile('android/app/src/debug/AndroidManifest.xml');
    const qualified = readProjectFile('android/app/src/detectorQualification/AndroidManifest.xml');
    const verifier = readProjectFile('scripts/verify-android-listener-recovery.mjs');
    expect(gradle).toContain('if (auraReleaseTaskRequested && auraDetectorQualificationEnabled)');
    expect(gradle).toContain('resValue "bool", "payment_detector_qualification", "false"');
    expect(gradle).toContain('debug.manifest.srcFile("src/detectorQualification/AndroidManifest.xml")');
    expect(main).not.toContain('PaymentDetectorCommandProvider');
    expect(debug).not.toContain('PaymentDetectorCommandProvider');
    expect(main).not.toContain('DetectorTopologyQualificationActivity');
    expect(qualified).toMatch(/android:name="\.paymentdetection\.ipc\.PaymentDetectorCommandProvider"[\s\S]*?android:exported="false"\s+android:grantUriPermissions="false"\s+android:process=":payment_detector"/);
    expect(qualified).toMatch(/android:name="\.paymentdetection\.listener\.AuraNotificationListenerServiceV2"\s+android:process=":payment_detector"/);
    expect(qualified).toMatch(/android:name="\.paymentdetection\.listener\.AuraNotificationListenerService"\s+android:process=":payment_detector"/);
    expect(qualified).toMatch(/android:name="\.paymentdetection\.notification\.PaymentCandidateActionReceiver"\s+android:process=":payment_detector"/);
    expect(qualified).not.toContain('PaymentDetectorIpcProbeProvider');
    expect(qualified).not.toContain('SyntheticPaymentDetectionSetupActivity');
    expect(verifier).toContain("if (process.argv.includes('--qualify-actual-topology')) await verifyActualDetectorTopology()");
    expect(readProjectFile('.github/workflows/internal-testing-preflight.yml')).toContain('npm run android:verify:listener-recovery -- --qualify-actual-topology');
    expect(verifier).toContain('files/aura_detector_topology_host_opt_in');
    expect(verifier).toContain('Actual V2 grant revocation stops processing: PASS');
    const topologyHarness = readProjectFile('android/app/src/debug/java/com/staituned/aura/DetectorTopologyQualificationActivity.kt');
    expect(topologyHarness).toContain('nativeEndpoint ?: PaymentDetectionNativeRoute.endpoint(app)');
    expect(topologyHarness).toContain('if (registered) return');
    expect(topologyHarness).toContain('fixture.payload.amountMinorUnits == 1234L');
    expect(topologyHarness).toContain('native.getCandidate(id)');
    expect(topologyHarness).toContain('rejectedUpdate.ownerSessionStale');
    expect(topologyHarness).toContain('rejectedPurge.ownerSessionStale');
    expect(topologyHarness).toContain('is DetectorBulkUnavailableException -> "BULK_" + failure.failure.name');
    expect(verifier).toContain('afterDetectorDeath.uiPid === afterUiDeath.uiPid');
    expect(verifier).toContain('Actual V2 topology upgrade preserves grant and encrypted candidate: PASS');
    expect(verifier).toContain('Actual V2 topology rollback preserves grant and encrypted candidate: PASS');
    expect(verifier).toContain('Actual V2 detector persists after UI process death: PASS');
    expect(verifier).toContain('Actual V2 detector rebinds and persists after detector process death: PASS');
    expect(verifier).toContain('if (dedicatedEmulatorVerified) await cleanup()');
  });

  it('keeps listener recovery verification emulator-only and redacted', () => {
    const packageManifest = JSON.parse(readProjectFile('package.json')) as {
      scripts: Record<string, string>;
    };
    const verification = readProjectFile(
      'scripts/verify-android-listener-recovery.mjs',
    );
    const harness = readProjectFile(
      'android/app/src/debug/java/com/staituned/aura/SyntheticRecoveryHarness.kt',
    );

    expect(packageManifest.scripts['android:verify:listener-recovery']).toContain(
      'verify-android-listener-recovery.mjs',
    );
    expect(verification).toContain('ANDROID_SERIAL');
    expect(verification).toContain("getprop', 'ro.kernel.qemu");
    expect(verification).toContain("getprop', 'ro.build.version.sdk");
    expect(verification).toContain("runAdb(['reboot']");
    expect(verification).toContain("'dumpsys', 'notification'");
    expect(verification).toContain('waitForListenerLive(');
    expect(verification.indexOf("await waitForBoot()")).toBeLessThan(
      verification.indexOf(
        "await waitForListenerLive('Listener system rebind after emulator reboot')",
      ),
    );
    expect(
      verification.indexOf(
        "await waitForListenerLive('Listener system rebind after emulator reboot')",
      ),
    ).toBeLessThan(
      verification.indexOf('postSyntheticNotification();', verification.indexOf("runAdb(['reboot']")),
    );
    expect(verification).toContain('waitForListenerNotLive');
    expect(verification).toContain('Missed active payment reconciliation: PASS');
    expect(verification).toContain('Isolated synthetic listener persisted payment after UI process death: PASS');
    expect(verification).toContain('Isolated synthetic listener system rebind and persistence after detector death: PASS');
    expect(verification).toContain('AuraNotificationListenerServiceV2');
    expect(verification).toContain('liveListenerSection');
    expect(verification).toContain('ownershipProbe.currentConnected');
    expect(verification).toContain('ownershipProbe.legacyConnected');
    expect(verification).toContain(
      'V2 exclusively owns Aura runtime listener processing: PASS',
    );
    expect(verification).toContain("'am', 'kill', auraPackage");
    expect(verification).not.toContain("'am', 'force-stop', auraPackage");
    expect(verification).toContain('SyntheticNotificationRecoveryReceiver');
    expect(verification).toContain('SyntheticRecoveryReceiver');
    expect(verification).toContain('invokeRecoveryBroadcast(runAdb, setupComponent');
    expect(verification).toContain('invokeRecoveryBroadcast(runAdb, sourceReceiver');
    const transport = readProjectFile('scripts/android-recovery-adb.mjs');
    expect(transport).toContain("'shell', 'am', 'broadcast'");
    expect(transport).toContain('Broadcast completed: result=-1, data="');
    expect(transport).toContain("'--es', 'recovery_request', request");
    const receiver = readProjectFile('android/app/src/debug/java/com/staituned/aura/SyntheticRecoveryReceiver.kt');
    expect(receiver).toContain('isOrderedBroadcast');
    expect(receiver).toContain('pending.setResult(Activity.RESULT_OK');
    expect(receiver).toContain('pending.finish()');
    const debugManifest = readProjectFile('android/app/src/debug/AndroidManifest.xml');
    const mainManifest = readProjectFile('android/app/src/main/AndroidManifest.xml');
    const qualifiedManifest = readProjectFile('android/app/src/detectorQualification/AndroidManifest.xml');
    const sourceManifest = readProjectFile('android/notification-test-source/src/debug/AndroidManifest.xml');
    expect(debugManifest).toMatch(/<receiver\s+android:name="\.SyntheticRecoveryReceiver"\s+android:exported="true"\s+android:permission="android.permission.DUMP"\s*\/>/);
    expect(sourceManifest).toMatch(/<receiver\s+android:name="\.SyntheticNotificationRecoveryReceiver"\s+android:exported="true"\s+android:permission="android.permission.DUMP"\s*\/>/);
    expect(mainManifest).not.toContain('SyntheticRecoveryReceiver');
    expect(qualifiedManifest).not.toContain('SyntheticRecoveryReceiver');
    expect(verification).not.toContain("'run-as',\n      auraPackage");
    expect(verification).toContain('disallow_listener');
    expect(verification).toContain('finally');
    expect(harness).toContain('MODE_PROBE');
    expect(harness).toContain('currentConnected=');
    expect(harness).toContain('legacyConnected=');
    expect(harness).not.toContain('rawNotification');
  });
});
