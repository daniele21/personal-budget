import type { RecurringExpense, Transaction } from '../types';
import { buildRecurringTransaction, getRecurringOccurrenceKey, getRecurringOccurrencesInMonth } from './recurring';
import { getLocalDateInputValue } from '../utils/dates';

/** Only unmaterialized future expenses within the current calendar month. */
export function getUpcomingExpenses(recurring: readonly RecurringExpense[], transactions: readonly Transaction[], today: Date): Transaction[] {
  const todayKey = getLocalDateInputValue(today);
  const monthKey = todayKey.slice(0, 7);
  const recorded = new Set(transactions.filter((tx) => tx.sourceRecurringId && tx.sourceMonthKey)
    .map((tx) => JSON.stringify([tx.sourceRecurringId, tx.sourceMonthKey])));
  return recurring.flatMap((bill) =>
    getRecurringOccurrencesInMonth(bill, today.getFullYear(), today.getMonth()).flatMap((date) => {
      const occurrenceKey = getRecurringOccurrenceKey(bill, date);
      if (recorded.has(JSON.stringify([bill.id, occurrenceKey]))) return [];
      const tx = buildRecurringTransaction(bill, occurrenceKey, date);
      if (!tx || tx.type !== 'expense' || tx.date.slice(0, 7) !== monthKey || tx.date.slice(0, 10) <= todayKey) return [];
      return [tx];
    }),
  ).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}
