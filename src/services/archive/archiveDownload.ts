import type { BuiltPortableArchive } from './archiveBuilder';

// Browser download initiation is asynchronous. A bounded grace period avoids
// revoking the URL in the same event-loop turn. It is not a completion signal.
export const DOWNLOAD_URL_GRACE_MS = 60_000;

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.hidden = true;
  try {
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_GRACE_MS);
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  } finally {
    link.remove();
  }
}

export function downloadPortableArchive(archive: BuiltPortableArchive): void {
  downloadBlob(archive.blob, archive.filename);
}
