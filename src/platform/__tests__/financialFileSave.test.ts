import { beforeEach, describe, expect, it, vi } from 'vitest';
const native = vi.hoisted(() => ({ isNative: vi.fn(), available: vi.fn(), save: vi.fn(), download: vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: native.isNative, isPluginAvailable: native.available }, registerPlugin: () => ({ save: native.save }) }));
vi.mock('../../services/archive/archiveDownload', () => ({ downloadBlob: native.download }));
import { saveFinancialFile } from '../financialFileSave';

describe('financial file delivery', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    native.isNative.mockReturnValue(false);
    native.available.mockReturnValue(true);
  });
  const blob = new Blob(['abc'], { type: 'text/csv' });
  const filename = 'Aura_2026-01-01_2026-01-31.csv';
  it('rejects empty files before opening any destination', async () => {
    for (const isNative of [false, true]) {
      native.isNative.mockReturnValue(isNative);
      await expect(saveFinancialFile(new Blob([]), filename, 'text/csv')).rejects.toThrow('empty');
    }
    expect(native.download).not.toHaveBeenCalled();
    expect(native.save).not.toHaveBeenCalled();
  });
  it('distinguishes browser download dispatch from confirmed save', async () => {
    await expect(saveFinancialFile(blob, filename, 'text/csv')).resolves.toBe('download-started');
    expect(native.download).toHaveBeenCalledWith(blob, filename);
  });
  it('uses the native document picker and preserves cancellation', async () => {
    native.isNative.mockReturnValue(true);
    native.save.mockResolvedValue({ saved: false });
    await expect(saveFinancialFile(blob, filename, 'text/csv')).resolves.toBe('cancelled');
    expect(native.save).toHaveBeenCalledWith({ filename, mimeType: 'text/csv', base64: 'YWJj' });
    expect(native.download).not.toHaveBeenCalled();
  });
  it('fails explicitly when the native plugin is unavailable', async () => {
    native.isNative.mockReturnValue(true);
    native.available.mockReturnValue(false);
    await expect(saveFinancialFile(blob, filename, 'text/csv')).rejects.toThrow('unavailable');
  });
});
