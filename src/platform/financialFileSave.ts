import { Capacitor, registerPlugin } from '@capacitor/core';
import { downloadBlob } from '../services/archive/archiveDownload';
import { MAX_EXPORT_BYTES } from '../domain/financialExport';

interface FinancialFilePlugin {
  save(options: { filename: string; mimeType: string; base64: string }): Promise<{ saved: boolean }>;
}
const FinancialFile = registerPlugin<FinancialFilePlugin>('FinancialFile');

export async function saveFinancialFile(blob: Blob, filename: string, mimeType: string): Promise<'saved' | 'cancelled' | 'download-started'> {
  if (blob.size === 0) throw new Error('The generated file is empty.');
  if (blob.size > MAX_EXPORT_BYTES) throw new Error('The file is too large.');
  if (!Capacitor.isNativePlatform()) {
    downloadBlob(blob, filename);
    return 'download-started';
  }
  if (!Capacitor.isPluginAvailable('FinancialFile')) throw new Error('File saving is unavailable in this app version.');
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read the file.'));
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.readAsDataURL(blob);
  });
  const result = await FinancialFile.save({ filename, mimeType, base64: dataUrl.slice(dataUrl.indexOf(',') + 1) });
  return result.saved ? 'saved' : 'cancelled';
}
