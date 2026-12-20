import { describe, expect, it } from 'vitest';
import { getUpcomingExpenses } from '../upcomingExpenses';
import type { RecurringExpense } from '../../types';
const bill: RecurringExpense = { id: 'bill', name: 'Internet', amount: 30, category: 'Bills', startDate: '2026-12-01', endDate: '2027-12-31', dayOfMonth: 25 };
describe('upcoming expenses', () => {
  it('shows only future unrecorded expenses, respecting skips and income', () => {
    const today = new Date(2026, 11, 20);
    const items = getUpcomingExpenses([bill, { ...bill, id: 'past', dayOfMonth: 10 }, { ...bill, id: 'income', type: 'income' }, { ...bill, id: 'skip', overrides: [{ monthKey: '2026-12', skipped: true }] }], [], today);
    expect(items.map((tx) => tx.title)).toEqual(['Internet']);
    expect(getUpcomingExpenses([bill], items, today)).toEqual([]);
  });
});
