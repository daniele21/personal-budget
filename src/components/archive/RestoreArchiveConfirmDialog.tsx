import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, X } from 'lucide-react';
import { AURA_ARCHIVE_CRYPTO, type PreparedRestore } from '../../domain/archive';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { downloadPortableArchive } from '../../services/archive/archiveDownload';
import type { BuiltPortableArchive } from '../../services/archive/archiveBuilder';
import { matchesSafetyCopy } from '../../services/archive/safetyCopyVerification';
import {
  assessCurrentRestoreImpact,
  restorePreparedArchive,
  type CurrentRestoreImpact,
  type RestorePhase,
} from '../../services/archive/restoreService';
import { Button } from '../ui';

interface RestoreArchiveConfirmDialogProps {
  isOpen: boolean;
  prepared: PreparedRestore;
  archivePassphrase?: string;
  onCancel: () => void;
  onComplete: () => void;
}

const PHASE_LABELS: Record<RestorePhase, string> = {
  preparing: 'Preparing restore protection…',
  'creating-safety-copy': 'Creating and verifying the safety copy…',
  'awaiting-safety-copy': 'Save and verify your safety copy before continuing.',
  staging: 'Staging the target workspace…',
  committing: 'Replacing local data…',
  verifying: 'Reading all persisted data back…',
  'rolling-back': 'Recovering the previous workspace…',
  complete: 'Restore verified.',
};

export function RestoreArchiveConfirmDialog({
  isOpen,
  prepared,
  archivePassphrase,
  onCancel,
  onComplete,
}: RestoreArchiveConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [impact, setImpact] = useState<CurrentRestoreImpact | null>(null);
  const [safetyPassphrase, setSafetyPassphrase] = useState(archivePassphrase ?? '');
  const [confirmed, setConfirmed] = useState(false);
  const [warningsAccepted, setWarningsAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<RestorePhase>('preparing');
  const [error, setError] = useState<string | null>(null);
  const [safetyArchive, setSafetyArchive] = useState<BuiltPortableArchive | null>(null);
  const [downloadRequested, setDownloadRequested] = useState(false);
  const [verifiedFile, setVerifiedFile] = useState<File | null>(null);
  const [checkingFile, setCheckingFile] = useState(false);
  const mounted = useRef(false);
  const running = useRef(false);
  const pending = useRef<((file: File | null) => void) | null>(null);
  const cancelRequested = useRef(false);
  const selectionVersion = useRef(0);

  const clearHandoff = useCallback((file: File | null) => {
    const resolve = pending.current;
    pending.current = null;
    selectionVersion.current += 1;
    setSafetyArchive(null);
    setVerifiedFile(null);
    setDownloadRequested(false);
    setCheckingFile(false);
    resolve?.(file);
  }, []);

  const cancel = useCallback(() => {
    if (running.current) {
      if (!pending.current) return; // building or committing cannot be dismissed
      cancelRequested.current = true;
      clearHandoff(null);
    } else {
      onCancel();
    }
  }, [clearHandoff, onCancel]);

  useFocusTrap(dialogRef, isOpen, cancel);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    mounted.current = true;
    setImpact(null);
    setSafetyPassphrase(archivePassphrase ?? '');
    setConfirmed(false);
    setWarningsAccepted(false);
    setError(null);
    void assessCurrentRestoreImpact().then(
      (result) => active && setImpact(result),
      (nextError) => active && setError(nextError instanceof Error ? nextError.message : 'Aura could not inspect the current workspace.'),
    );
    return () => {
      active = false;
      mounted.current = false;
      selectionVersion.current += 1;
      const resolve = pending.current;
      pending.current = null;
      resolve?.(null);
    };
  }, [archivePassphrase, isOpen]);

  useEffect(() => {
    if (safetyArchive) dialogRef.current?.querySelector<HTMLButtonElement>('[data-safety-download]')?.focus();
  }, [safetyArchive]);

  const safetyPassphraseValid = !impact?.hasMeaningfulData || (
    safetyPassphrase.length >= AURA_ARCHIVE_CRYPTO.minPassphraseLength &&
    safetyPassphrase.length <= AURA_ARCHIVE_CRYPTO.maxPassphraseLength
  );
  const warningsReady = prepared.warnings.length === 0 || warningsAccepted;
  const canRestore = Boolean(impact) &&
    !busy &&
    confirmed &&
    warningsReady &&
    safetyPassphraseValid &&
    impact?.canCreateCompleteSafetyCopy !== false;

  const restore = useCallback(async () => {
    if (!canRestore || !impact || running.current) return;
    running.current = true;
    cancelRequested.current = false;
    setBusy(true);
    setError(null);
    try {
      await restorePreparedArchive(prepared, {
        acceptWarnings: warningsAccepted,
        confirmReplaceExisting: confirmed,
        safetyCopyPassphrase: safetyPassphrase,
        onSafetyArchiveReady: (archive) => {
          if (!mounted.current) return Promise.resolve(null);
          return new Promise<File | null>((resolve) => {
            pending.current = resolve;
            setSafetyArchive(archive);
          });
        },
        onProgress: (nextPhase) => { if (mounted.current) setPhase(nextPhase); },
      });
      if (mounted.current) onComplete();
    } catch (nextError) {
      if (mounted.current) {
        if (cancelRequested.current) onCancel();
        else setError(nextError instanceof Error ? nextError.message : 'Aura could not restore this archive.');
      }
    } finally {
      running.current = false;
      if (mounted.current) {
        clearHandoff(null);
        setBusy(false);
      }
    }
  }, [canRestore, confirmed, impact, onCancel, onComplete, prepared, safetyPassphrase, warningsAccepted, clearHandoff]);

  const requestSafetyDownload = () => {
    if (!safetyArchive || !pending.current) return;
    try {
      downloadPortableArchive(safetyArchive);
      setDownloadRequested(true);
      setError(null);
    } catch {
      setError('Could not start the download. Try again before replacing data.');
    }
  };

  const verifySelectedFile = async (file: File | undefined) => {
    if (!file || !safetyArchive || !pending.current || !downloadRequested) return;
    const version = ++selectionVersion.current;
    setVerifiedFile(null);
    setCheckingFile(true);
    setError(null);
    try {
      const matches = await matchesSafetyCopy(safetyArchive, file);
      if (version !== selectionVersion.current || !mounted.current) return;
      if (matches) setVerifiedFile(file);
      else setError('This file does not match the safety copy. Select the file you just saved.');
    } catch {
      if (version === selectionVersion.current && mounted.current) setError('Could not read the file. Select it again.');
    } finally {
      if (version === selectionVersion.current && mounted.current) setCheckingFile(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[175] flex items-end justify-center bg-black/55 sm:items-center sm:p-6">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="restore-confirm-title"
        className="relative max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-surface-container-lowest p-5 shadow-2xl sm:rounded-3xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="restore-confirm-title" className="font-headline text-lg font-bold text-primary">Replace current Aura data</h2>
            <p className="mt-1 text-xs text-on-surface-variant">This is a complete replacement, not a merge.</p>
          </div>
          <button type="button" disabled={busy && !safetyArchive} onClick={cancel} aria-label="Close" className="rounded-full p-2 hover:bg-surface-container-low disabled:opacity-50">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          {!impact && !error && <div role="status" className="flex items-center gap-2 text-sm text-on-surface"><Loader2 className="h-4 w-4 animate-spin" />Inspecting current data…</div>}

          {impact?.hasMeaningfulData && (
            <div className="space-y-3 rounded-2xl bg-surface-container-low p-4">
              <div className="flex items-start gap-3">
                <RotateCcw className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-bold text-on-surface">Safety copy required</p>
                  <p className="mt-1 text-xs text-on-surface-variant">Save a copy of the current workspace, then select that file so Aura can verify it before replacing anything.</p>
                </div>
              </div>
              {impact.canCreateCompleteSafetyCopy ? (
                <label className="block space-y-1.5 text-xs font-bold text-on-surface">
                  Safety-copy passphrase
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={safetyPassphrase}
                    disabled={busy}
                    onChange={(event) => setSafetyPassphrase(event.target.value)}
                    className="w-full rounded-xl border border-outline-variant/25 bg-surface-container-lowest p-3 text-sm"
                  />
                  <span className="block font-normal text-on-surface-variant">At least {AURA_ARCHIVE_CRYPTO.minPassphraseLength} characters. It may match the imported archive passphrase.</span>
                </label>
              ) : (
                <div role="alert" className="flex items-start gap-2 rounded-xl bg-tertiary/10 p-3 text-xs text-tertiary"><AlertTriangle className="h-4 w-4 shrink-0" />Restore is blocked because the current workspace cannot be captured completely.</div>
              )}
            </div>
          )}

          {prepared.warnings.length > 0 && (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-accent-amber/10 p-3 text-xs text-on-surface">
              <input type="checkbox" checked={warningsAccepted} disabled={busy} onChange={(event) => setWarningsAccepted(event.target.checked)} />
              <span>I reviewed the {prepared.warnings.length} archive warning{prepared.warnings.length === 1 ? '' : 's'} and want to restore the valid data.</span>
            </label>
          )}

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-tertiary/20 p-3 text-xs text-on-surface">
            <input type="checkbox" checked={confirmed} disabled={busy} onChange={(event) => setConfirmed(event.target.checked)} />
            <span>I understand that current Aura data and attachments will be replaced. I have access to the imported archive passphrase, if applicable.</span>
          </label>

          {safetyArchive && (
            <section aria-label="Save and verify safety copy" className="space-y-3 rounded-2xl border border-primary/25 p-4">
              <p className="text-sm font-bold text-on-surface">1. Save your safety copy</p>
              <p className="break-all text-xs text-on-surface-variant">{safetyArchive.filename}</p>
              <Button fullWidth data-safety-download="true" onClick={requestSafetyDownload} disabled={checkingFile || Boolean(verifiedFile)}>
                {downloadRequested ? 'Download safety copy again' : 'Download safety copy'}
              </Button>
              <p className="text-sm font-bold text-on-surface">2. Verify the saved file</p>
              <p className="text-xs text-on-surface-variant">Open Downloads and select the safety copy you just saved. Aura checks the exact file, not just its name.</p>
              <label className="block space-y-1 text-xs font-bold text-on-surface">
                Select saved safety copy
                <input type="file" disabled={!downloadRequested || checkingFile}
                  className="block min-h-12 w-full max-w-full rounded-xl bg-surface-container-low p-2 text-sm"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    void verifySelectedFile(file);
                  }} />
              </label>
              {checkingFile && <p role="status" className="text-sm">Checking saved file…</p>}
              {verifiedFile && <p role="status" className="flex items-center gap-2 text-sm text-secondary"><CheckCircle2 className="h-4 w-4 shrink-0" />Saved safety copy verified.</p>}
              <p className="text-xs text-on-surface-variant">Nothing has been replaced yet. Keep the saved file and its passphrase.</p>
            </section>
          )}
          {busy && !safetyArchive && <div role="status" className="flex items-center gap-2 rounded-xl bg-primary/5 p-3 text-sm text-on-surface"><Loader2 className="h-4 w-4 animate-spin" />{PHASE_LABELS[phase]}</div>}
          {phase === 'complete' && <div className="flex items-center gap-2 text-sm text-secondary"><CheckCircle2 className="h-4 w-4" />Restore verified.</div>}
          {error && <div role="alert" className="rounded-xl bg-tertiary/10 p-3 text-sm text-tertiary">{error}</div>}

          {safetyArchive ? (
            <Button fullWidth variant="danger" disabled={!verifiedFile || checkingFile}
              onClick={() => { if (verifiedFile && !checkingFile && pending.current) clearHandoff(verifiedFile); }}>
              Replace with verified archive
            </Button>
          ) : (
            <Button fullWidth variant={impact?.hasMeaningfulData ? 'primary' : 'danger'} disabled={!canRestore} onClick={() => void restore()}>
              {busy
                ? <><Loader2 className="h-4 w-4 animate-spin" />{PHASE_LABELS[phase]}</>
                : impact?.hasMeaningfulData
                  ? 'Prepare safety copy'
                  : 'Replace with verified archive'}
            </Button>
          )}
          <Button fullWidth variant="ghost" disabled={busy && !safetyArchive} onClick={cancel}>Cancel</Button>
        </div>
      </div>
    </div>
  );
}
