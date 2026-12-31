import { describe, expect, it } from 'vitest';
import type { Transaction } from '../../types';
import { buildFinancialTables, exportBounds, presetExportRange, selectExportTransactions } from '../financialExport';
const tx = (id: string, amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id, amount, date: '2026-02-15T12:00:00', title: id, description: '', category: 'Food', type: 'expense', paymentMethod: 'Card', ...extra,
});
const range = { start: '2026-02-01', end: '2026-02-28' };
describe('financial export scope', () => {
  it('includes inclusive local boundaries and rejects invalid dates', () => {
    const transactions = [tx('start', 1, { date: '2026-02-01T00:00:00' }), tx('end', 2, { date: '2026-02-28T23:59:59.999' }), tx('outside', 3, { date: '2026-03-01T00:00:00' })];
    expect(selectExportTransactions(transactions, range).map(t => t.id)).toEqual(['start', 'end']);
    expect(exportBounds({ start: '2026-02-30', end: '2026-03-01' })).toBeNull();
    expect(exportBounds({ start: '2026-03-01', end: '2026-02-01' })).toBeNull();
    expect(presetExportRange('all', transactions)).toEqual({ start: '2026-02-01', end: '2026-03-01' });
  });
  it('keeps every RAW row while applying the lens only to analysis and reconciles refunds', () => {
    const transactions = [tx('ordinary', 100), tx('extra', 50, { reportingClass: 'extra' }), tx('refund', 120, { type: 'income', reportingClass: 'reimbursement' }), tx('salary', 500, { type: 'income' })];
    const tables = buildFinancialTables({ transactions, budgets: [], recurring: [] }, range, 'normalized', new Date(2026, 3, 1));
    expect(tables).toHaveLength(9);
    expect(tables[1].rows).toHaveLength(4);
    expect(tables[1].rows.find(r => r[0] === 'extra')).toContain('extra');
    const overview = Object.fromEntries(tables[0].rows.map(r => [String(r[0]), r[1]]));
    expect(overview).toMatchObject({ 'RAW transaction count': 4, 'Transactions': 3, 'Gross expenses EUR': 100, 'Reimbursements EUR': 120, 'Net expenses signed EUR': -20, 'Reportable expenses EUR': 0, 'Net cash flow EUR': 520 });
    expect(tables[2].rows[0][1]).toBe('Complete');
    expect(transactions).toHaveLength(4);
  });
  it('keeps absence distinct from false and omits attachment content', () => {
    const tables = buildFinancialTables({ transactions: [tx('a', 1, { attachmentUrl: 'secret', verified: false })], budgets: [], recurring: [] }, range, 'actual');
    const raw = tables[1];
    expect(raw.rows[0][raw.headers.indexOf('Verified')]).toBe(false);
    expect(raw.rows[0][raw.headers.indexOf('Attachment reference present')]).toBe(true);
    expect(raw.rows[0]).not.toContain('secret');
  });
});
