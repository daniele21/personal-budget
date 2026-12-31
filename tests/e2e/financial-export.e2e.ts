import { expect, test } from '@playwright/test';
import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import { downloadToBuffer, seedPortableWorkspace } from './support/portableArchive';

test('exports every RAW transaction independently of the reporting lens @cross-browser', async ({ page }) => {
  await seedPortableWorkspace(page);
  await page.goto('/reports');
  await page.getByRole('button', { name: 'Export report' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export report' });
  await dialog.getByRole('button', { name: 'Custom' }).click();
  await dialog.getByLabel('Start date').fill('2026-07-01');
  await dialog.getByLabel('End date').fill('2026-07-31');
  await dialog.getByRole('button', { name: /Advanced options/ }).click();
  await dialog.getByLabel('Analysis lens').selectOption('normalized');
  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export Excel' }).click();
  const file = await downloadToBuffer(await pending);
  expect(file.name).toBe('Aura_2026-07-01_2026-07-31.xlsx');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(file.buffer);
  expect(workbook.worksheets).toHaveLength(9);
  const raw = workbook.getWorksheet('Transactions RAW')!;
  const ids = raw.getColumn(1).values;
  expect(ids).toContain('e2e-tx-extra');
  expect(ids).toContain('e2e-tx-reimbursement');
  const overview = workbook.getWorksheet('Overview')!;
  expect(overview.getCell('B4').value).toBe('normalized');

  await dialog.getByRole('radio', { name: /CSV data/ }).check();
  const csvPending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export CSV' }).click();
  const csv = await downloadToBuffer(await csvPending);
  const rows = Papa.parse<Record<string, string>>(csv.buffer.toString('utf8'), { header: true, skipEmptyLines: true }).data;
  expect(rows.map(row => row['Transaction ID'])).toContain('e2e-tx-extra');
  expect(rows).toHaveLength(raw.rowCount - 1);
});
