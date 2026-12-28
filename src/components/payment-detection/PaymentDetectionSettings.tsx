import React, { useEffect, useRef, useState } from 'react';
import {
  BellRing,
  ExternalLink,
  Pause,
  Play,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { ConfirmDialog } from '../ConfirmDialog';
import { Button, Switch } from '../ui';
import { useToast } from '../Toast';
import { usePaymentDetection } from '../../state/PaymentDetectionProvider';
import { classifyRestoreStatus, restorePaymentDetection, scanExistingNotifications, type RestoreResult } from './restorePaymentDetection';

export function PaymentDetectionSettings() {
  const {
    status,
    supportedApps,
    candidates,
    refreshDiagnostics,
    diagnosticsUpdatedAt,
    diagnosticsError,
    updateSelectedApps,
    setRequestedEnabled,
    requestNotificationPermission,
    openNotificationAccessSettings,
    repairNotificationListener,
    openPaymentAlertSettings,
    deleteAllCandidates,
  } = usePaymentDetection();
  const { toast } = useToast();
  const [showDisclosure, setShowDisclosure] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [restoreResult, setRestoreResult] = useState<RestoreResult | 'checking' | 'awaiting-access' | null>(null);
  const [scanResult, setScanResult] = useState<RestoreResult | 'checking' | null>(null);
  const restoreController = useRef<AbortController | null>(null);
  const accessOpenedAt = useRef<number | null>(null);

  useEffect(() => () => restoreController.current?.abort(), []);

  // The provider independently refreshes native health on Android resume.
  // Never claim success from the status captured before opening Settings.
  useEffect(() => {
    if (restoreResult !== 'awaiting-access' || !status || diagnosticsError ||
        diagnosticsUpdatedAt == null || accessOpenedAt.current == null ||
        diagnosticsUpdatedAt <= accessOpenedAt.current) return;
    if (classifyRestoreStatus(status) === 'verified') setRestoreResult('verified');
  }, [restoreResult, status, diagnosticsError, diagnosticsUpdatedAt]);

  if (!status) return null;

  const installedApps = supportedApps.filter((app) => app.installed);
  const accessGranted = status.osPermissionGranted;
  const listenerReady = status.listenerConnected;
  const upgradeRequired = status.listenerAccessUpgradeRequired;
  const alertsReady =
    status.auraNotificationPermissionGranted &&
    status.candidateNotificationsEnabled;
  const hasSelectedApps = status.selectedPackages.length > 0;
  const systemGrantMismatch = accessGranted && status.androidFrameworkV2Approved === false;
  const v2ServiceDisabled = status.androidV2ComponentEnabled === false;
  const submittedBindRequests =
    status.diagnostics?.recoveryBindRequestsSubmitted ??
    status.diagnostics?.recoveryAttempts ?? 0;
  const noV2StartupEvidence =
    submittedBindRequests > 0 &&
    status.diagnostics?.currentListenerServiceStarts === 0;
  const bindingStalledWithoutStartup =
    status.requestedEnabled && accessGranted && !listenerReady &&
    !upgradeRequired && noV2StartupEvidence &&
    submittedBindRequests >= 3;
  const shouldReviewAndroidAccess =
    systemGrantMismatch || bindingStalledWithoutStartup;
  const systemCheckLabel = (value: boolean | null | undefined) =>
    value == null ? 'Unavailable' : value ? 'Yes' : 'No';
  const enabled =
    status.requestedEnabled && hasSelectedApps && accessGranted && listenerReady;
  // A live binding alone is not proof that NotificationManager was probed.
  const snapshotVerified = classifyRestoreStatus(status) === 'verified' &&
    !diagnosticsError && diagnosticsUpdatedAt != null;
  const fullyOperational =
    enabled && !upgradeRequired && alertsReady && snapshotVerified;
  const detectionStateLabel = diagnosticsError
    ? 'Status stale'
    : upgradeRequired && status.requestedEnabled
    ? 'Access upgrade needed'
    : status.requestedEnabled && !hasSelectedApps
      ? 'No apps selected'
      : enabled
        ? alertsReady
          ? snapshotVerified ? 'Snapshot verified' : 'Bound · unverified'
          : 'Alerts blocked'
        : status.requestedEnabled
          ? systemGrantMismatch
            ? 'Android access mismatch'
            : v2ServiceDisabled
              ? 'V2 service disabled'
              : bindingStalledWithoutStartup
                ? 'Listener not binding'
                : accessGranted
                  ? 'Reconnecting'
                  : 'Access missing'
          : 'Paused';

  const handleDisclosureAccepted = async () => {
    setBusy(true);
    try {
      if (!status.auraNotificationPermissionGranted) {
        await requestNotificationPermission();
      }
      await openNotificationAccessSettings();
    } catch {
      toast('Android notification access could not be opened.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRepairAccess = async () => {
    setBusy(true);
    try {
      await openNotificationAccessSettings();
    } catch {
      toast('Android notification access could not be opened.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    if (restoreController.current || busy) return;
    const controller = new AbortController();
    restoreController.current = controller;
    setBusy(true);
    setScanResult(null);
    setRestoreResult('checking');
    try {
      const result = await restorePaymentDetection(refreshDiagnostics, controller.signal);
      if (!controller.signal.aborted) setRestoreResult(result);
    } finally {
      if (restoreController.current === controller) restoreController.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const handleScan = async () => {
    if (restoreController.current || busy || !listenerReady) return;
    const controller = new AbortController();
    restoreController.current = controller;
    setBusy(true);
    setRestoreResult(null);
    setScanResult('checking');
    try {
      const result = await scanExistingNotifications(refreshDiagnostics, controller.signal);
      if (!controller.signal.aborted) setScanResult(result);
    } finally {
      if (restoreController.current === controller) restoreController.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const handleRestoreAccess = async () => {
    setBusy(true);
    accessOpenedAt.current = Date.now();
    setScanResult(null);
    setRestoreResult('awaiting-access');
    try {
      await openNotificationAccessSettings();
    } catch {
      setRestoreResult('android-access');
      toast('Android notification access could not be opened.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRepairListener = async () => {
    setBusy(true);
    try {
      await repairNotificationListener();
      toast(
        upgradeRequired
          ? 'Enable Aura payment detection in Android settings to finish the one-time listener upgrade.'
          : 'Listener repair requested.',
        'success',
      );
    } catch {
      toast('Aura could not repair the Android notification listener.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenAlertSettings = async () => {
    setBusy(true);
    try {
      if (!status.auraNotificationPermissionGranted) {
        await requestNotificationPermission();
      }
      await openPaymentAlertSettings();
    } catch {
      toast('Aura payment alert settings could not be opened.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSource = async (packageName: string) => {
    const selected = status.selectedPackages.includes(packageName);
    const next = selected
      ? status.selectedPackages.filter((item) => item !== packageName)
      : [...status.selectedPackages, packageName];
    try {
      await updateSelectedApps(next);
    } catch {
      toast('The selected payment apps could not be updated.', 'error');
    }
  };

  const handleToggleEnabled = async () => {
    if (!accessGranted) {
      setShowDisclosure(true);
      return;
    }
    if (!status.requestedEnabled && status.selectedPackages.length === 0) {
      toast('Select a supported payment app first.', 'warning');
      return;
    }
    try {
      await setRequestedEnabled(!status.requestedEnabled);
      toast(
        status.requestedEnabled
          ? 'Payment detection paused.'
          : 'Payment detection enabled.',
        'success',
      );
    } catch {
      toast('Payment detection could not be updated.', 'error');
    }
  };

  return (
    <section
      aria-labelledby="payment-detection-settings-title"
      className="space-y-4"
    >
      <div className="flex items-start justify-between gap-4 px-1">
        <div>
          <p className="text-micro font-bold uppercase text-on-surface-variant">
            On-device detection
          </p>
          <h2
            id="payment-detection-settings-title"
            className="font-headline text-xl font-extrabold text-primary"
          >
            Detection controls
          </h2>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-micro font-extrabold ${
            fullyOperational
              ? 'bg-secondary/10 text-secondary'
              : 'bg-surface-container-high text-on-surface-variant'
          }`}
        >
          {detectionStateLabel}
        </span>
      </div>

      <div className="rounded-2xl border border-outline-variant/20 bg-surface-container-lowest p-4 space-y-2" role="status" aria-label="Detection status summary">
        <p className="text-sm font-semibold text-on-surface">
          {diagnosticsError ? 'Detection status could not be checked.' :
            !status.requestedEnabled ? 'Payment detection is paused.' :
            !hasSelectedApps ? 'Choose the apps you want Aura to monitor.' :
            !accessGranted || upgradeRequired ? 'Android notification access needs attention.' :
            !listenerReady ? 'New payments may be missed until Android reconnects.' :
            !snapshotVerified ? 'Android is connected, but detection has not been verified.' :
            !alertsReady ? 'Detection is connected, but payment alerts are unavailable.' :
            'Android connection and notification scan verified.'}
        </p>
        <p className="text-xs leading-relaxed text-on-surface-variant">
          {status.requestedEnabled && listenerReady && snapshotVerified
            ? 'A successful scan does not guarantee delivery of future payment notifications.'
            : 'Your recorded transactions are separate from detection.'}
        </p>
        <p className="text-xs font-medium text-on-surface-variant">{status.selectedPackages.length} selected {status.selectedPackages.length === 1 ? 'app' : 'apps'}</p>
      </div>

      {status.requestedEnabled && !hasSelectedApps && (
        <p role="status" className="rounded-2xl bg-surface-container-low p-3 text-xs text-on-surface-variant">
          No payment sources are selected. Choose at least one installed payment app below.
        </p>
      )}
      {status.requestedEnabled && accessGranted && !listenerReady &&
        !upgradeRequired && (
          <details className="space-y-2 rounded-2xl border border-outline-variant/20 p-3 text-xs text-on-surface-variant">
            <summary className="cursor-pointer min-h-12 py-3 font-semibold text-on-surface">Android connection details</summary>
            <p>
              {noV2StartupEvidence
                ? 'Android has not started the V2 listener during this diagnostic session, despite a recovery request.'
                : 'Android has not confirmed a live V2 listener connection.'}
              {' '}A requested rebind is not a successful connection.
            </p>
            <p>
              Android framework V2 approval: {systemCheckLabel(status.androidFrameworkV2Approved)}.
              {' '}V2 service enabled: {systemCheckLabel(status.androidV2ComponentEnabled)}.
              {' '}Android background restricted: {systemCheckLabel(status.androidBackgroundRestricted)}.
            </p>
            <p>
              {systemGrantMismatch
                ? 'Android does not confirm V2 approval even though the access list contains Aura. Open Android access and verify Aura payment detection (V2).'
                : v2ServiceDisabled
                  ? 'The V2 service is disabled in Android package settings and cannot bind.'
                  : status.androidBackgroundRestricted === true
                    ? 'Android reports background restriction. Review Aura app battery/background settings; this alone does not prove the cause.'
                    : 'If this persists, open Android access and re-enable Aura payment detection (V2). No app data reset is required. This does not guarantee Android will rebind.'}
            </p>
          </details>
        )}
      {enabled && (
        <p className="px-1 text-xs text-on-surface-variant">
          Bound means Android has connected the listener. A successful active
          snapshot verifies one read, but not delivery of new payment callbacks.
          Check local diagnostics after receiving a bank notification.
        </p>
      )}

      <div className="divide-y divide-outline-variant/20 overflow-hidden rounded-3xl border border-outline-variant/15 bg-surface-container-lowest">
        <div className="flex items-start gap-3 p-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-on-surface">
              Android notification access
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-on-surface-variant">
              {upgradeRequired
                ? 'This install still uses Aura’s legacy Android listener. Upgrade once to the new listener so Android starts from a fresh all-notification filter instead of carrying forward older alerting-only settings.'
                : accessGranted && !listenerReady
                  ? 'Android access is granted, but the listener is reconnecting. Aura probes the live listener, reconciles active selected notifications, and forces a rebind if that probe fails.'
                  : 'Android grants access to notifications generally. Aura filters locally and reads content only from supported apps you select.'}
            </p>
            {status.requestedEnabled && upgradeRequired && accessGranted && (
              <button
                type="button"
                onClick={() => void handleRepairListener()}
                disabled={busy}
                className="mt-2 min-h-12 rounded-xl px-3 text-xs font-bold text-primary hover:bg-primary/10 disabled:opacity-50"
              >
                Upgrade Android access
              </button>
            )}
            {status.requestedEnabled && hasSelectedApps && !upgradeRequired && (
              <div className="mt-3 space-y-2">
                <Button
                  fullWidth
                  disabled={busy}
                  onClick={() => void handleRestore()}
                >
                  {restoreResult === 'checking' ? 'Checking payment detection…' :
                    restoreResult === 'awaiting-access' ? 'Verify restoration' :
                      'Restore payment detection'}
                </Button>
                <Button
                  fullWidth
                  variant="secondary"
                  disabled={busy || !listenerReady || !accessGranted}
                  onClick={() => void handleScan()}
                >
                  {scanResult === 'checking' ? 'Scanning notifications…' : 'Scan existing notifications'}
                </Button>
                {!listenerReady && (
                  <p className="text-xs text-on-surface-variant">
                    Restore the Android connection before scanning existing notifications.
                  </p>
                )}
                {scanResult === 'checking' && (
                  <p role="status" className="text-xs text-on-surface-variant">Checking notifications visible to Android.</p>
                )}
                {(scanResult === 'verified' || restoreResult === 'verified') && snapshotVerified && (
                  <div role="status" className="space-y-2 rounded-xl bg-surface-container-low p-3 text-xs text-on-surface-variant">
                    <p className="font-bold text-on-surface">Latest verified notification scan</p>
                    {status.diagnostics?.lastSnapshotSupported != null &&
                    status.diagnostics.lastSnapshotEligible != null &&
                    status.diagnostics.lastSnapshotReplaySelected != null ? (
                      <>
                        <dl className="space-y-1">
                          <div className="flex justify-between gap-2"><dt>Supported notifications found</dt><dd className="font-bold tabular-nums">{status.diagnostics.lastSnapshotSupported}</dd></div>
                          <div className="flex justify-between gap-2"><dt>Eligible notifications</dt><dd className="font-bold tabular-nums">{status.diagnostics.lastSnapshotEligible}</dd></div>
                          <div className="flex justify-between gap-2"><dt>Selected for reprocessing</dt><dd className="font-bold tabular-nums">{status.diagnostics.lastSnapshotReplaySelected}</dd></div>
                        </dl>
                        <p>
                          {status.diagnostics.lastSnapshotSupported === 0
                            ? 'Android did not expose any supported notifications in this read.'
                            : status.diagnostics.lastSnapshotEligible === 0
                              ? 'Visible notifications were outside the recovery window or from unselected apps.'
                              : status.diagnostics.lastSnapshotReplaySelected === 0
                                ? 'No new replay was selected; eligible notifications may already have been processed.'
                                : 'Selected notifications are processed asynchronously. This count does not confirm new payments.'}
                        </p>
                      </>
                    ) : <p>This Android build does not provide per-snapshot counts.</p>}
                    <p>Pending payments now: {candidates.length}. This is the current queue, not a count recovered by this scan.</p>
                    <p>See local diagnostics for session-wide processing, ignored payments and duplicates.</p>
                  </div>
                )}
                {scanResult && scanResult !== 'checking' && scanResult !== 'cancelled' &&
                  (scanResult !== 'verified' || !snapshotVerified) && (
                  <p role="status" className="text-xs text-on-surface-variant">
                    Notification scan could not be verified. Restore payment detection or review Android access.
                  </p>
                )}
                {restoreResult === 'checking' && (
                  <p role="status" className="text-xs text-on-surface-variant">
                    Checking Android binding and active notifications. No payment data is deleted.
                  </p>
                )}
                {restoreResult === 'verified' && !diagnosticsError &&
                  classifyRestoreStatus(status) === 'verified' && (
                  <p role="status" className="text-xs text-on-surface-variant">
                    Listener connected and active notifications scanned. Aura rechecks eligible payments for Review. Future callback delivery is not guaranteed.
                  </p>
                )}
                {(restoreResult === 'android-access' || restoreResult === 'unverified' ||
                  restoreResult === 'awaiting-access' || (shouldReviewAndroidAccess && restoreResult !== 'checking')) && (
                  <div className="space-y-2 text-xs text-on-surface-variant">
                    <p role="status">
                      Android has not confirmed restoration. Open Android notification access,
                      {accessGranted ? ' turn Aura payment detection (V2) off and back on,' : ' enable Aura payment detection (V2),'}
                      {' '}then return to Aura and verify. Keep payment notifications in the tray.
                    </p>
                    {accessOpenedAt.current != null && restoreResult !== 'awaiting-access' && !listenerReady && (
                      <p role="status">
                        If you already re-enabled access and Android still has not started the listener,
                        restarting the phone may help. Aura cannot force Android to bind the service.
                      </p>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRestoreAccess()}
                      className="min-h-12 rounded-xl px-3 text-xs font-bold text-primary hover:bg-primary/10 disabled:opacity-50"
                    >
                      Review Android listener access
                    </button>
                  </div>
                )}
                {restoreResult === 'unavailable' && (
                  <p role="status" className="text-xs text-on-surface-variant">
                    Native status could not be verified. No restoration is confirmed. Try again or review Android access.
                  </p>
                )}
                {restoreResult === 'inactive' && (
                  <p role="status" className="text-xs text-on-surface-variant">
                    Detection is paused or has no selected sources. Restore does not change those choices.
                  </p>
                )}
              </div>
            )}
          </div>
          <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${
            accessGranted ? 'bg-secondary' : 'bg-tertiary'
          }`} aria-label={accessGranted ? 'Granted' : 'Not granted'} />
        </div>

        <div className="flex items-start gap-3 p-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <BellRing className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-on-surface">
              Aura payment alerts
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-on-surface-variant">
              {alertsReady
                ? 'Aura can show a local alert when a payment candidate is detected, including payments needing review.'
                : 'Android is blocking Aura payment alerts. Detection can still create pending candidates, but no Aura alert will appear.'}
            </p>
            {!alertsReady && (
              <button
                type="button"
                onClick={() => void handleOpenAlertSettings()}
                disabled={busy}
                className="mt-2 min-h-12 rounded-xl px-3 text-xs font-bold text-primary hover:bg-primary/10 disabled:opacity-50"
              >
                Open payment alert settings
              </button>
            )}
          </div>
          <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${
            alertsReady ? 'bg-secondary' : 'bg-tertiary'
          }`} aria-label={alertsReady ? 'Payment alerts enabled' : 'Payment alerts blocked'} />
        </div>

        <div className="p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-on-surface">Payment apps</p>
              <p className="text-xs text-on-surface-variant">
                Only installed and explicitly selected sources are processed.
              </p>
            </div>
          </div>

          {installedApps.length === 0 ? (
            <p className="rounded-2xl bg-surface-container-low p-3 text-xs leading-relaxed text-on-surface-variant">
              No supported payment app is installed. The controlled test
              source appears here only while the emulator simulation is active.
            </p>
          ) : (
            <div className="space-y-1">
              {installedApps.map((app) => (
                <div
                  key={app.id}
                  className="flex min-h-12 items-center justify-between gap-3 rounded-2xl px-3 py-2 hover:bg-surface-container-low"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-on-surface">
                      {app.displayName}
                    </p>
                    {app.syntheticOnly && (
                      <p className="text-micro font-bold uppercase text-on-surface-variant">
                        Controlled test source
                      </p>
                    )}
                  </div>
                  <Switch
                    checked={status.selectedPackages.includes(app.packageName)}
                    onChange={() => void handleToggleSource(app.packageName)}
                    label={`${status.selectedPackages.includes(app.packageName) ? 'Stop monitoring' : 'Monitor'} ${app.displayName}`}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {status.diagnostics && (
        <details className="rounded-2xl border border-outline-variant/15 bg-surface-container-lowest p-4">
          <summary className="cursor-pointer min-h-12 py-3 text-sm font-bold text-on-surface">
            Local detector diagnostics
          </summary>
          <p className="mt-2 text-xs leading-relaxed text-on-surface-variant">
            Content-free counters for this Android process and account. They
            reset on an account change or process restart, not repeat sign-in.
            Before the selection gate Aura counts only supported-app package
            metadata and never reads notification text. Successful snapshot
            reads do not prove real-time callback delivery, and Android cannot
            recover notifications already removed.
          </p>
          <button
            type="button"
            onClick={() => void refreshDiagnostics().catch(() => undefined)}
            className="mt-2 min-h-12 rounded-xl px-3 text-xs font-bold text-primary hover:bg-primary/10"
          >
            Refresh diagnostics
          </button>
          {diagnosticsError ? (
            <p role="alert" className="mt-2 text-xs text-tertiary">
              Diagnostics refresh failed. Counters below may be stale: {diagnosticsError}
            </p>
          ) : diagnosticsUpdatedAt != null ? (
            <p role="status" className="mt-2 text-xs text-on-surface-variant">
              Native status refreshed at {new Date(diagnosticsUpdatedAt).toLocaleTimeString()}.
              This does not prove receipt of payment notifications.
            </p>
          ) : (
            <p className="mt-2 text-xs text-on-surface-variant">
              No confirmed diagnostic refresh in this view.
            </p>
          )}
          {status.diagnostics.lastRecoveryResult && (
            <p className="mt-2 text-xs text-on-surface-variant">
              Last recovery result: {status.diagnostics.lastRecoveryResult}.
              {status.diagnostics.lastRecoveryResult === 'RECONCILED'
                ? ' An active-notification snapshot was read.'
                : ' The last recovery did not prove a healthy listener snapshot.'}
            </p>
          )}
          {(status.diagnostics.lastRecoveryResult === 'BIND_REQUESTED' ||
            status.diagnostics.lastRecoveryResult === 'BIND_WAITING' ||
            status.diagnostics.lastRecoveryResult === 'REBIND_REQUESTED') &&
            !listenerReady && !diagnosticsError && (
              <p className="mt-2 text-xs text-on-surface-variant">
                {status.diagnostics.lastRecoveryResult === 'BIND_WAITING'
                  ? 'Aura deferred another binding request while the previous attempt settles. Android still has not confirmed a listener connection.'
                  : 'Android has been asked to reconnect the payment listener but has not confirmed a live binding. A repair request is not proof of reconnection.'}
                {' '}Check Android notification access for Aura payment detection (V2) if this persists.
              </p>
            )}
          <p className="mt-2 text-xs leading-relaxed text-on-surface-variant">
            Service starts show that Android created the component, not that it
            connected. Connection callbacks prove a later binding stage; neither
            proves payment delivery. Counts reset on process or owner change.
          </p>
          <p className="mt-2 text-xs leading-relaxed text-on-surface-variant">
            Process history comes from Android and may describe an earlier app
            update or unrelated process exit. It does not reveal whether
            NotificationManager bound this listener; a missing record does not
            prove the process stayed alive. No crash trace or notification text
            is collected.
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
            {([
              ['Current Aura process age', ({
                UNDER_15_MIN: 'Under 15 min',
                '15_TO_60_MIN': '15–60 min',
                '1_TO_24_H': '1–24 hours',
                '1_TO_7_D': '1–7 days',
                OVER_7_D: 'Over 7 days',
              } as Record<string, string>)[status.diagnostics.currentProcessAge ?? ''] ?? 'Unavailable'],
              ['Previous Aura process exit', ({
                NO_RECORD: 'No OS record',
                CRASH: 'App crash',
                NATIVE_CRASH: 'Native crash',
                ANR: 'App not responding',
                LOW_MEMORY: 'Low memory',
                SIGNALED: 'Terminated by signal',
                USER_REQUESTED: 'User/system request',
                PACKAGE_UPDATED: 'App updated',
                PACKAGE_STATE_CHANGE: 'Component changed',
                PERMISSION_CHANGE: 'Permission changed',
                EXIT_SELF: 'App exited',
                DEPENDENCY_DIED: 'Dependency ended',
                OTHER_OR_UNRECOGNIZED: 'Other / unknown',
              } as Record<string, string>)[status.diagnostics.previousProcessExitReason ?? ''] ?? 'Unavailable'],
              ['Time since previous exit', ({
                UNDER_15_MIN: 'Under 15 min',
                '15_TO_60_MIN': '15–60 min',
                '1_TO_24_H': '1–24 hours',
                '1_TO_7_D': '1–7 days',
                OVER_7_D: 'Over 7 days',
              } as Record<string, string>)[status.diagnostics.previousProcessExitAge ?? ''] ?? 'Unavailable'],
              ['Recovery attempts', status.diagnostics.recoveryAttempts ?? 'Unavailable'],
              ['Recovery bind requests submitted', status.diagnostics.recoveryBindRequestsSubmitted ?? 'Unavailable'],
              ['Recovery bind requests deferred', status.diagnostics.recoveryBindRequestsDeferred ?? 'Unavailable'],
              ['V2 listener connection callbacks', status.diagnostics.currentListenerConnections ?? 'Unavailable'],
              ['Legacy listener connection callbacks', status.diagnostics.legacyListenerConnections ?? 'Unavailable'],
              ['V2 listener service starts', status.diagnostics.currentListenerServiceStarts ?? 'Unavailable'],
              ['Legacy listener service starts', status.diagnostics.legacyListenerServiceStarts ?? 'Unavailable'],
              ['V2 listener service stops', status.diagnostics.currentListenerServiceStops ?? 'Unavailable'],
              ['Legacy listener service stops', status.diagnostics.legacyListenerServiceStops ?? 'Unavailable'],
              ['Supported-app callbacks before Aura filters', status.diagnostics.supportedCallbacksObserved],
              ['Rejected: inactive listener generation', status.diagnostics.callbacksRejectedWrongGeneration],
              ['Rejected: account or source selection', status.diagnostics.callbacksRejectedBySettings],
              ['Successful active-notification snapshots', status.diagnostics.activeSnapshotReads],
              ['Failed active-notification snapshots', status.diagnostics.activeSnapshotFailures],
              ['Supported notifications visible in snapshots', status.diagnostics.activeSupportedNotifications],
              ['Selected notifications visible in snapshots', status.diagnostics.activeSelectedNotifications],
              ['Selected Android callbacks', status.diagnostics.selectedCallbacks],
              ['Active-notification replay attempts', status.diagnostics.activeNotificationReplays],
              ['Notifications processed', status.diagnostics.processedEnvelopes],
              ['Exact payments', status.diagnostics.exactMatches],
              ['Payments needing review', status.diagnostics.reviewMatches],
              ['Ignored by rules', status.diagnostics.ignoredMatches],
              ['Ignored: negative signal', status.diagnostics.ignoredNegativeSignals ?? 'Unavailable'],
              ['Ignored: no approved pattern', status.diagnostics.ignoredNoApprovedPattern ?? 'Unavailable'],
              ['Ignored: other parser reason', status.diagnostics.ignoredOtherReasons ?? 'Unavailable'],
              ['Candidates created', status.diagnostics.createdCandidates],
              ['Candidates updated', status.diagnostics.updatedCandidates],
              ['Duplicates suppressed', status.diagnostics.suppressedDuplicates],
              ['Aura alerts posted', status.diagnostics.postedAlerts],
              ['Aura alerts not posted', status.diagnostics.failedAlerts],
              ['Processing failures', status.diagnostics.processingFailures],
            ] as const).map(([label, count]) => (
              <div key={label} className="rounded-xl bg-surface-container-low px-3 py-2">
                <dt className="text-on-surface-variant">{label}</dt>
                <dd className="mt-1 text-base font-bold tabular-nums text-on-surface">{count}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Button
          variant={status.requestedEnabled ? 'secondary' : 'primary'}
          onClick={() => void handleToggleEnabled()}
          disabled={busy}
          fullWidth
        >
          {status.requestedEnabled ? (
            <Pause className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Play className="h-4 w-4" aria-hidden="true" />
          )}
          {status.requestedEnabled ? 'Pause detection' : 'Enable detection'}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            if (accessGranted) void handleRepairAccess();
            else setShowDisclosure(true);
          }}
          disabled={busy}
          fullWidth
        >
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          Android access
        </Button>
      </div>

      {candidates.length > 0 && (
        <button
          type="button"
          onClick={() => setShowDelete(true)}
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold text-tertiary transition-colors hover:bg-tertiary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tertiary/30"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Delete all pending candidates
        </button>
      )}

      <ConfirmDialog
        isOpen={showDisclosure}
        title="Allow payment detection?"
        message="To prepare expenses for your review, Aura will access the app source, title, text, and time of notifications from supported payment apps you select, including the amount and merchant when present. Android grants broad notification access at the system level, but Aura filters locally before reading content, does not save raw notification text, and does not send payment candidates off this device. Aura never creates a transaction without your confirmation. You can decline now, pause detection, remove apps, or delete pending suggestions later."
        confirmLabel="Agree and continue"
        cancelLabel="Not now"
        onCancel={() => setShowDisclosure(false)}
        onConfirm={() => void handleDisclosureAccepted()}
      />

      <ConfirmDialog
        isOpen={showDelete}
        title="Delete pending payments?"
        message="This permanently removes every pending candidate and its local deduplication record. Existing Aura transactions are not affected."
        confirmLabel="Delete candidates"
        cancelLabel="Keep them"
        variant="danger"
        onCancel={() => setShowDelete(false)}
        onConfirm={() => {
          void deleteAllCandidates()
            .then((count) => toast(`${count} pending candidates deleted.`, 'success'))
            .catch(() => toast('Pending candidates could not be deleted.', 'error'));
        }}
      />
    </section>
  );
}
