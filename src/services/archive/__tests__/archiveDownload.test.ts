import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOWNLOAD_URL_GRACE_MS, downloadBlob } from '../archiveDownload';

describe('archiveDownload', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('starts one attached-anchor download and keeps its URL alive for a bounded grace period', () => {
    vi.useFakeTimers();
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:aura-test');
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.isConnected).toBe(true);
      expect(this.download).toBe('aura-backup.aura');
    });
    downloadBlob(new Blob(['archive']), 'aura-backup.aura');
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(document.querySelector('a[download="aura-backup.aura"]')).toBeNull();
    vi.advanceTimersByTime(DOWNLOAD_URL_GRACE_MS - 1);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:aura-test');
  });

  it('releases the URL immediately if initiating the download throws', () => {
    vi.useFakeTimers();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:aura-failed');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => downloadBlob(new Blob(['archive']), 'blocked.aura')).toThrow('blocked');
    expect(document.querySelector('a[download="blocked.aura"]')).toBeNull();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:aura-failed');
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledOnce();
  });
});
