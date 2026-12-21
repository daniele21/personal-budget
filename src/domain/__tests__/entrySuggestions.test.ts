import { describe, expect, it } from 'vitest';
import { getEntrySuggestions } from '../entrySuggestions';
import type { Transaction } from '../../types';
const base: Transaction = { id: '1', amount: 4, title: 'Lunch', category: 'Food', type: 'expense', date: '2026-12-01', description: '', paymentMethod: 'Card' };
describe('local entry shortcuts', () => {
  it('filters archived categories, other types and recurring entries without mutating history', () => {
    const rows: Transaction[] = [base, { ...base, id: '2', category: 'Old', title: 'Lunch old' }, { ...base, id: '3', type: 'income', title: 'Lunch refund' }, { ...base, id: '4', sourceRecurringId: 'bill', title: 'Lunch bill' }, { ...base, id: '5', title: 'Lunch out', date: '2026-12-02' }];
    expect(getEntrySuggestions(rows, ['Food'], 'expense', 'Lu')).toEqual({ categories: ['Food'], titles: ['Lunch out', 'Lunch'], titleHint: 'Lunch out' });
    expect(rows[0]).toBe(base);
    expect(getEntrySuggestions(rows, ['Food'], 'expense', '')).toEqual({ categories: ['Food'], titles: [], titleHint: 'Lunch out' });
  });

  it('does not offer a placeholder from another type, archived category or recurring entry', () => {
    expect(getEntrySuggestions([{ ...base, type: 'income' }, { ...base, category: 'Old' }, { ...base, sourceRecurringId: 'bill' }], ['Food'], 'expense', '')).toEqual({ categories: [], titles: [], titleHint: '' });
  });
});
