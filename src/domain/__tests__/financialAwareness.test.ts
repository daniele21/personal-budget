import { describe, expect, it } from 'vitest';
import type { Budget, RecurringExpense, Transaction } from '../../types';
import { budgetAlertAlreadyRecorded, categoryBudgetAllowance, getCategoryReviewGroups, createHistoryMatcher, recurringCostOverview, validAmountRange, visibleSelection, weeklyAwareness, type HistoryRefinements } from '../financialAwareness';

const tx = (id: string, extra: Partial<Transaction> = {}): Transaction => ({
  id, title: 'Caffè Roma', description: 'Lunch break', amount: 25, type: 'expense', category: 'Food',
  date: new Date(2026, 11, 16, 12).toISOString(), paymentMethod: 'Debit Card', ...extra,
});
const filters: HistoryRefinements = { query: '', min: '', max: '', paymentMethod: '', attachment: 'all' };
const plan = (extra: Partial<RecurringExpense> = {}): RecurringExpense => ({
  id: 'rent', name: 'Rent', category: 'Housing', amount: 100, type: 'expense', frequency: 'monthly',
  startDate: '2026-12-01T00:00:00.000Z', endDate: '2027-02-28T00:00:00.000Z', dayOfMonth: 20, ...extra,
});

describe('Financial Awareness', () => {
  it('combines normalized search, inclusive amounts, payment method and receipt reference', () => {
    const row = tx('one', { attachmentUrl: 'idb:receipt' });
    expect(createHistoryMatcher({ ...filters, query: 'CAFFE lunch', min: '25', max: '25', paymentMethod: 'Debit Card', attachment: 'with' })(row)).toBe(true);
    expect(createHistoryMatcher({ ...filters, max: '24.99' })(row)).toBe(false);
    expect(createHistoryMatcher({ ...filters, paymentMethod: 'Cash' })(row)).toBe(false);
    expect(createHistoryMatcher({ ...filters, attachment: 'without' })(row)).toBe(false);
    expect(validAmountRange('20', '10')).toBe(false);
    expect(validAmountRange('-1', '')).toBe(false);
    expect(validAmountRange('Infinity', '')).toBe(false);
    expect(visibleSelection(new Set(['one', 'hidden']), [row])).toEqual(['one']);
  });

  it('suggests only unanimous matching active categories, never conflicting or recurring entries', () => {
    const visible = [tx('a', { category: 'Uncategorized' }), tx('b', { category: 'Uncategorized', title: 'CAFFE ROMA' }), tx('rec', { category: 'Uncategorized', sourceRecurringId: 'r' })];
    const ledger = [tx('history'), tx('income', { type: 'income', category: 'Salary' }), ...visible];
    expect(getCategoryReviewGroups(visible, ledger, ['Food'])).toEqual([
      { title: 'Caffè Roma', category: 'Food', ids: ['a','b'], matchingTransactions: 1, amount: 50 },
    ]);
    expect(getCategoryReviewGroups(visible, [...ledger, tx('conflict', { category: 'Archived' })], ['Food'])).toEqual([]);
    expect(getCategoryReviewGroups(visible, ledger, ['Travel'])).toEqual([]);
  });

  it('compares Monday through today to the same elapsed days, honors refunds and lens', () => {
    const at = (day: number) => new Date(2026, 11, day, 12).toISOString();
    const ledger = [
      tx('baseline', { date: at(1) }), tx('prior', { date: at(8), amount: 100 }),
      tx('prior-weekend', { date: at(13), amount: 200 }),
      tx('current', { date: at(15), amount: 60 }),
      tx('refund', { date: at(16), amount: 10, type: 'income', reportingClass: 'reimbursement' }),
      tx('extra', { date: at(16), amount: 50, reportingClass: 'extra' }),
      tx('future', { date: at(17), amount: 500 }),
    ];
    const today = new Date(2026, 11, 16, 18);
    const result = weeklyAwareness(ledger, 'normalized', today);
    expect(result.start.getDate()).toBe(14);
    expect(result.previousStart.getDate()).toBe(7);
    expect(result.previousEnd.getDate()).toBe(9);
    expect(result.totals.expenses).toBe(50);
    expect(result.change).toBe(-50);
    expect(result.days.map(entry => entry.grossExpenses)).toEqual([0,60,0]);
    expect(weeklyAwareness(ledger, 'actual', today).totals.expenses).toBe(100);
    expect(weeklyAwareness(ledger.slice(1), 'normalized', today).change).toBeNull();
    expect(weeklyAwareness([], 'actual', today).change).toBeNull();
  });

  it('counts exact scheduled occurrences once, respects skip/end/type and moved overrides', () => {
    const plans = [
      plan({ overrides: [{ monthKey: '2027-01', skipped: true }, { monthKey: '2027-02', amount: 150 }] }),
      plan({ id: 'income', type: 'income', amount: 900 }),
      plan({ id: 'moved', startDate: '2026-11-01T00:00:00.000Z', endDate: '2026-11-30T00:00:00.000Z',
        amount: 40, overrides: [{ monthKey: '2026-11', date: '2026-12-24T00:00:00.000Z' }] }),
    ];
    const ledger = [tx('recorded', { amount: 100, date: '2026-12-20T00:00:00.000Z', sourceRecurringId: 'rent', sourceMonthKey: '2026-12' })];
    const report = recurringCostOverview(plans, ledger, new Date(2026,11,16));
    expect(report.scheduledMonth).toBe(140);
    expect(report.pendingMonth).toBe(40);
    expect(report.scheduledYear).toBe(290);
    expect(report.rows.find(row => row.id === 'rent')?.nextDate).toBe('2027-02-20');
    expect(report.rows.map(row => row.id)).not.toContain('income');
    expect(report.monthlyAverage).toBeCloseTo(290 / 12);
  });

  it('counts real daily, weekly and yearly dates rather than multiplying a monthly price', () => {
    const report = recurringCostOverview([
      plan({ id: 'day', frequency: 'daily', amount: 2, startDate: '2026-12-29T00:00:00.000Z', endDate: '2027-01-02T00:00:00.000Z' }),
      plan({ id: 'week', frequency: 'weekly', amount: 3, startDate: '2026-12-07T00:00:00.000Z', endDate: '2026-12-21T00:00:00.000Z' }),
      plan({ id: 'year', frequency: 'yearly', amount: 12, startDate: '2026-12-20T00:00:00.000Z', endDate: '2028-12-20T00:00:00.000Z' }),
    ], [], new Date(2026,11,20));
    expect(report.scheduledMonth).toBe(6 + 9 + 12);
    expect(report.scheduledYear).toBe(10 + 9 + 12);
    expect(report.pendingMonth).toBe(6 + 3 + 12);
  });

  it('uses net category spending and only provides daily allowance for the current month', () => {
    const budget: Budget = { category: 'Food', limit: 100, spent: 999, currency: '€' };
    const ledger = [tx('spend', { amount: 100 }), tx('refund', { type: 'income', amount: 20, reportingClass: 'reimbursement' })];
    const now = new Date(2026,11,22);
    const result = categoryBudgetAllowance(budget, ledger, now, now);
    expect(result).toMatchObject({ spent: 80, remaining: 20, daily: 2, status: 'warning', over: 0 });
    expect(categoryBudgetAllowance(budget, ledger, new Date(2026,10,1), now).daily).toBeNull();
    expect(categoryBudgetAllowance(budget, [tx('over', { amount: 120 })], now, now)).toMatchObject({ over: 20, daily: 0, status: 'exceeded' });
  });

  it('deduplicates monthly alerts including retained legacy daily keys and allows escalation', () => {
    expect(budgetAlertAlreadyRecorded(['budget:2026-12-03:Food:warning'], '2026-12', 'Food', 'warning')).toBe(true);
    expect(budgetAlertAlreadyRecorded(['budget:2026-12-03:Food:warning'], '2026-12', 'Food', 'exceeded')).toBe(false);
    expect(budgetAlertAlreadyRecorded(['budget:2026-12:Food:exceeded'], '2026-12', 'Food', 'warning')).toBe(true);
    expect(budgetAlertAlreadyRecorded(['budget:2026-11:Food:exceeded'], '2026-12', 'Food', 'warning')).toBe(false);
  });
});
