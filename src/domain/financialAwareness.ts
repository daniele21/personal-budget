import type { Budget, RecurringExpense, Transaction } from '../types';
import { analyzeBudget, calculateTotals, filterByAnalyticsLens, filterByDateRange, spendingByCategory, type AnalyticsLens, type BudgetStatus } from './finance';
import { buildRecurringTransaction, getRecurringOccurrenceKey, getRecurringOccurrencesInMonth } from './recurring';
import { normalizePaymentMerchant } from './payment-detection/categorySuggestion';
import { getLocalDateInputValue } from '../utils/dates';

export interface HistoryRefinements {
  query: string;
  min: string;
  max: string;
  paymentMethod: string;
  attachment: 'all' | 'with' | 'without';
}

export function validAmountRange(min: string, max: string): boolean {
  const valid = (value: string) => value === '' || (value.trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= 0);
  return valid(min) && valid(max) && (min === '' || max === '' || Number(min) <= Number(max));
}

export function createHistoryMatcher(filters: HistoryRefinements): (tx: Transaction) => boolean {
  if (!validAmountRange(filters.min, filters.max)) return () => false;
  const words = normalizePaymentMerchant(filters.query).split(' ').filter(Boolean);
  const minimum = filters.min === '' ? -Infinity : Number(filters.min);
  const maximum = filters.max === '' ? Infinity : Number(filters.max);
  return tx => {
    if (tx.amount < minimum || tx.amount > maximum ||
        (filters.paymentMethod && tx.paymentMethod !== filters.paymentMethod) ||
        (filters.attachment !== 'all' && Boolean(tx.attachmentUrl) !== (filters.attachment === 'with'))) return false;
    if (words.length === 0) return true;
    const fields = [tx.title, tx.description, tx.category, tx.paymentMethod].map(value => normalizePaymentMerchant(value ?? ''));
    return words.every(word => fields.some(field => field.includes(word)));
  };
}

export function visibleSelection(ids: ReadonlySet<string>, visible: readonly Transaction[]): string[] {
  return visible.filter(tx => ids.has(tx.id)).map(tx => tx.id);
}

export interface CategoryReviewGroup {
  title: string;
  category: string;
  ids: string[];
  matchingTransactions: number;
  amount: number;
}

// The existing payment matcher supplies the exact local merchant normalization.
// Only unanimous, same-type, non-recurring history supplies a suggestion.
export function getCategoryReviewGroups(visible: readonly Transaction[], ledger: readonly Transaction[], activeCategories: readonly string[]): CategoryReviewGroup[] {
  const active = new Set(activeCategories.filter(category => category !== 'Uncategorized'));
  const history = new Map<string, Map<string, number>>();
  const keyOf = (tx: Transaction) => JSON.stringify([tx.type, normalizePaymentMerchant(tx.title)]);
  for (const tx of ledger) {
    if (tx.sourceRecurringId || !tx.category || tx.category === 'Uncategorized' || !normalizePaymentMerchant(tx.title)) continue;
    const key = keyOf(tx);
    const categories = history.get(key) ?? new Map<string, number>();
    categories.set(tx.category, (categories.get(tx.category) ?? 0) + 1);
    history.set(key, categories);
  }
  const groups = new Map<string, CategoryReviewGroup>();
  for (const tx of visible) {
    if (tx.sourceRecurringId || tx.category !== 'Uncategorized' || !normalizePaymentMerchant(tx.title)) continue;
    const key = keyOf(tx);
    const matches = history.get(key);
    if (!matches || matches.size !== 1) continue;
    const [category, matchingTransactions] = [...matches.entries()][0];
    if (!active.has(category)) continue;
    const group = groups.get(key) ?? { title: tx.title, category, ids: [], matchingTransactions, amount: 0 };
    group.ids.push(tx.id);
    group.amount += tx.amount;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a,b) => b.ids.length - a.ids.length || a.title.localeCompare(b.title));
}

function day(date: Date, offset = 0, end = false): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset, end ? 23 : 0, end ? 59 : 0, end ? 59 : 0, end ? 999 : 0);
}

export function weeklyAwareness(ledger: Transaction[], lens: AnalyticsLens, today: Date) {
  const elapsed = (today.getDay() + 6) % 7;
  const start = day(today, -elapsed);
  const end = day(today, 0, true);
  const previousStart = day(start, -7);
  const previousEnd = day(end, -7, true);
  const scoped = filterByAnalyticsLens(ledger, lens);
  const current = filterByDateRange(scoped, start, end);
  const previous = filterByDateRange(scoped, previousStart, previousEnd);
  const totals = calculateTotals(current);
  const prior = calculateTotals(previous);
  // Do not infer a baseline from a period before the first observed ledger entry.
  const baselineObserved = scoped.some(tx => new Date(tx.date) <= previousStart);
  const change = baselineObserved && prior.expenses > 0 ? (totals.expenses - prior.expenses) / prior.expenses * 100 : null;
  const days = Array.from({ length: elapsed + 1 }, (_, index) => {
    const date = day(start, index);
    const entries = filterByDateRange(current, date, day(date, 0, true));
    return { date, grossExpenses: entries.filter(tx => tx.type === 'expense').reduce((sum, tx) => sum + tx.amount, 0) };
  });
  return { start, end, previousStart, previousEnd, totals, prior, change, count: current.length, days,
    categories: spendingByCategory(current).slice(0, 3) };
}

function occurrenceIdentity(id: string, key: string): string {
  return JSON.stringify([id, key]);
}

export function recurringCostOverview(plans: readonly RecurringExpense[], ledger: readonly Transaction[], today: Date) {
  const todayKey = getLocalDateInputValue(today);
  const first = todayKey.slice(0, 7) + '-01';
  const after = getLocalDateInputValue(new Date(today.getFullYear(), today.getMonth() + 12, 1));
  const month = first.slice(0, 7);
  const recorded = new Map<string, Transaction>();
  const recordedMonths = new Map<string, Set<string>>();
  for (const tx of ledger) {
    if (!tx.sourceRecurringId || !tx.sourceMonthKey) continue;
    recorded.set(occurrenceIdentity(tx.sourceRecurringId, tx.sourceMonthKey), tx);
    if (tx.date.slice(0, 10) >= first && tx.date.slice(0, 10) < after) {
      const months = recordedMonths.get(tx.sourceRecurringId) ?? new Set<string>();
      months.add(tx.sourceMonthKey.slice(0, 7));
      recordedMonths.set(tx.sourceRecurringId, months);
    }
  }
  const rows = plans.map(plan => {
    const months = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const cursor = new Date(today.getFullYear(), today.getMonth() + i, 1);
      months.add(getLocalDateInputValue(cursor).slice(0, 7));
    }
    // Include original occurrence months for overrides moved into this window.
    for (const override of plan.overrides ?? []) {
      if (override.date && override.date.slice(0, 10) >= first && override.date.slice(0, 10) < after) {
        months.add((override.occurrenceKey ?? override.monthKey).slice(0, 7));
      }
    }
    // Account for linked ledger occurrences moved into this window as well.
    for (const key of recordedMonths.get(plan.id) ?? []) months.add(key);
    const seen = new Set<string>();
    let scheduledMonth = 0, scheduledYear = 0, pendingMonth = 0;
    let nextDate: string | null = null;
    for (const key of months) {
      if (!/^\d{4}-\d{2}$/.test(key)) continue;
      const [year, monthNumber] = key.split('-').map(Number);
      for (const date of getRecurringOccurrencesInMonth(plan, year, monthNumber - 1)) {
        const occurrence = getRecurringOccurrenceKey(plan, date);
        const identity = occurrenceIdentity(plan.id, occurrence);
        if (seen.has(identity)) continue;
        seen.add(identity);
        const generated = buildRecurringTransaction(plan, occurrence, date);
        if (!generated) continue;
        const existing = recorded.get(identity);
        const tx = existing ?? generated;
        const effective = tx.date.slice(0, 10);
        if (tx.type !== 'expense' || effective < first || effective >= after) continue;
        scheduledYear += tx.amount;
        if (effective.startsWith(month)) scheduledMonth += tx.amount;
        if (!existing && effective >= todayKey) {
          if (effective.startsWith(month)) pendingMonth += tx.amount;
          if (!nextDate || effective < nextDate) nextDate = effective;
        }
      }
    }
    return { id: plan.id, title: plan.name, scheduledMonth, scheduledYear, pendingMonth, nextDate };
  }).filter(row => row.scheduledYear > 0).sort((a,b) => b.scheduledYear - a.scheduledYear || a.title.localeCompare(b.title));
  const scheduledYear = rows.reduce((sum,row) => sum + row.scheduledYear,0);
  return { first, after, rows, scheduledYear, monthlyAverage: scheduledYear / 12,
    scheduledMonth: rows.reduce((sum,row) => sum + row.scheduledMonth,0),
    pendingMonth: rows.reduce((sum,row) => sum + row.pendingMonth,0) };
}

export function categoryBudgetAllowance(budget: Budget, monthTransactions: Transaction[], selectedMonth: Date, today: Date) {
  const status = analyzeBudget(budget, monthTransactions);
  const current = selectedMonth.getFullYear() === today.getFullYear() && selectedMonth.getMonth() === today.getMonth();
  const days = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate() + 1;
  return { ...status, over: Math.max(0, status.spent - status.limit),
    daily: current && status.limit > 0 ? status.remaining / days : null };
}

/** Match retained current-month notifications, including pre-upgrade daily keys. */
export function budgetAlertAlreadyRecorded(keys: readonly (string | undefined)[], month: string, category: string, status: BudgetStatus['status']): boolean {
  if (status === 'ok') return false;
  const statuses = status === 'warning' ? ['warning', 'exceeded'] : ['exceeded'];
  return keys.some(key => Boolean(key && statuses.some(candidate =>
    key === `budget:${month}:${category}:${candidate}` ||
    (key.startsWith(`budget:${month}-`) && /^\d{2}:/.test(key.slice(15)) && key.slice(17) === `:${category}:${candidate}`)
  )));
}
