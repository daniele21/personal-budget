import Papa from 'papaparse';
import type { AppData } from '../data/model';
import type { AnalyticsLens } from '../domain/finance';
import { buildFinancialTables, exportBounds, MAX_EXPORT_BYTES, MAX_EXPORT_ROWS, rawTransactionTable, selectExportTransactions, type ExportFormat, type ExportRange, type ExportTable } from '../domain/financialExport';
import { escapeSpreadsheetFormula } from '../domain/transactionCsvExport';
import { saveFinancialFile } from '../platform/financialFileSave';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const CSV_MIME = 'text/csv';

export function encodeFinancialCsv(table: ExportTable): string {
  return '\uFEFF' + Papa.unparse({
    fields: table.headers,
    data: table.rows.map(row => row.map(cell => typeof cell === 'string' ? escapeSpreadsheetFormula(cell) : cell)),
  }, { newline: '\r\n' });
}

export async function encodeFinancialWorkbook(tables: ExportTable[]): Promise<Blob> {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Aura Finance';
  for (const table of tables) {
    const sheet = workbook.addWorksheet(table.name, { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.addRow(table.headers);
    for (const row of table.rows) {
      if (row.some(cell => typeof cell === 'string' && cell.length > 32767)) throw new Error('A text field is too long for Excel. Try CSV instead.');
      sheet.addRow(row.map((cell, index) => table.headers[index] === 'Local date' && typeof cell === 'string'
        ? new Date(cell + 'T00:00:00.000Z') : cell));
    }
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF245B47' } };
    sheet.getRow(1).height = 25;
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, sheet.rowCount), column: table.headers.length } };
    table.headers.forEach((header, i) => {
      const column = sheet.getColumn(i + 1);
      column.width = header === 'Description' || header === 'Definition' || header === 'Value' ? 45 : Math.min(34, Math.max(15, header.length + 3));
      if (header === 'Local date') column.numFmt = 'yyyy-mm-dd';
      if (header.includes('EUR') || ['Amount', 'Signed amount', 'Current monthly limit'].includes(header)) column.numFmt = '#,##0.00;[Red]-#,##0.00';
      if (header === 'Savings rate' || header.startsWith('Share of')) column.numFmt = '0.0%';
    });
    if (table.name === 'Overview') {
      for (let i = 2; i <= sheet.rowCount; i++) {
        const label = String(sheet.getCell(i, 1).value);
        if (label === 'Savings rate') sheet.getCell(i, 2).numFmt = '0.0%';
        else if (label.includes('EUR')) sheet.getCell(i, 2).numFmt = '#,##0.00;[Red]-#,##0.00';
      }
    }
  }
  const bytes = await workbook.xlsx.writeBuffer();
  return new Blob([new Uint8Array(bytes)], { type: XLSX_MIME });
}

export async function exportFinancialReport(data: Pick<AppData, 'transactions' | 'budgets' | 'recurring'>, range: ExportRange, lens: AnalyticsLens, format: ExportFormat) {
  if (!exportBounds(range)) throw new Error('Choose a valid date range.');
  if (data.transactions.some(t => !Number.isFinite(new Date(t.date).getTime()))) throw new Error('A stored transaction has an invalid date. Correct it before exporting.');
  const raw = selectExportTransactions(data.transactions, range);
  if (!raw.length) throw new Error('No transactions in this date range.');
  if (raw.length > MAX_EXPORT_ROWS) throw new Error('Too many transactions. Select a smaller date range.');
  if (raw.some(t => !Number.isFinite(t.amount))) throw new Error('A transaction has an invalid amount.');
  // Bound text before allocating workbook cells. Attachment content is never included.
  const table = rawTransactionTable(raw);
  let characters = 0;
  for (const row of table.rows) for (const cell of row) if (typeof cell === 'string') characters += cell.length;
  if (characters > MAX_EXPORT_BYTES / 2) throw new Error('The selected data is too large. Select a smaller date range.');
  const blob = format === 'csv'
    ? new Blob([encodeFinancialCsv(table)], { type: CSV_MIME })
    : await encodeFinancialWorkbook(buildFinancialTables(data, range, lens));
  if (blob.size > MAX_EXPORT_BYTES) throw new Error('The file is too large. Select a smaller date range.');
  const filename = 'Aura_' + range.start + '_' + range.end + '.' + format;
  return saveFinancialFile(blob, filename, format === 'csv' ? CSV_MIME : XLSX_MIME);
}
