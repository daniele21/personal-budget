import { describe, expect, it, vi } from 'vitest';
import { encodeFinancialCsv, encodeFinancialWorkbook } from '../financialExport';
vi.mock('../../platform/financialFileSave', () => ({ saveFinancialFile: vi.fn() }));
describe('financial file encoding', () => {
  const table = { name: 'Transactions RAW', headers: ['Title', 'Signed amount'], rows: [['=1+1', -42], ['a,b', 12.5]] };
  it('escapes CSV formulas without converting numeric negatives into text', () => {
    const csv = encodeFinancialCsv(table);
    expect(csv).toContain("'=1+1,-42");
    expect(csv).toContain('"a,b",12.5');
  });
  it('writes literal strings and numeric cells in a readable Excel workbook', async () => {
    const { default: ExcelJS } = await import('exceljs');
    const blob = await encodeFinancialWorkbook([table]);
    const reader = new FileReader();
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = reject;
      reader.readAsArrayBuffer(blob);
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    const sheet = workbook.getWorksheet('Transactions RAW')!;
    expect(sheet.getCell('A2').value).toBe('=1+1');
    expect(sheet.getCell('B2').value).toBe(-42);
    expect(sheet.getCell('B3').value).toBe(12.5);
  });
});
