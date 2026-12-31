import { getISOWeek, getISOWeekYear } from 'date-fns';
import type { AppData } from '../data/model';
import type { Transaction } from '../types';
import { getLocalDateInputValue } from '../utils/dates';
import { calculateTotals, filterByAnalyticsLens, filterByDateRange, getTransactionReportingClass, type AnalyticsLens } from './finance';
import { createCalendarMonthWindows } from './monthlyReporting';

export type ExportPreset = 'month' | 'last' | '3m' | '6m' | '12m' | 'year' | 'all' | 'custom';
export type ExportFormat = 'xlsx' | 'csv';
export type ExportCell = string | number | boolean | null;
export interface ExportTable { name: string; headers: string[]; rows: ExportCell[][] }
export interface ExportRange { start: string; end: string }
export const MAX_EXPORT_ROWS = 15000;
export const MAX_EXPORT_BYTES = 8 * 1024 * 1024;
const MAX_MONTHS = 1200;

function localDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T00:00:00');
  return Number.isFinite(date.getTime()) && getLocalDateInputValue(date) === value ? date : null;
}

export function exportBounds(range: ExportRange) {
  const start = localDate(range.start);
  const end = localDate(range.end);
  if (!start || !end || start > end) return null;
  const months = (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth() + 1;
  if (months > MAX_MONTHS) return null;
  end.setHours(23, 59, 59, 999);
  return { start, end };
}

export function presetExportRange(preset: Exclude<ExportPreset, 'custom'>, transactions: Transaction[], now = new Date()): ExportRange {
  let start = new Date(now.getFullYear(), now.getMonth(), 1);
  let end = now;
  if (preset === 'last') {
    start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    end = new Date(now.getFullYear(), now.getMonth(), 0);
  } else if (preset === 'year') {
    start = new Date(now.getFullYear(), 0, 1);
  } else if (preset === '3m' || preset === '6m' || preset === '12m') {
    start = new Date(now.getFullYear(), now.getMonth() - Number(preset.slice(0, -1)) + 1, 1);
  } else if (preset === 'all') {
    let earliest = Infinity;
    let latest = -Infinity;
    for (const transaction of transactions) {
      const time = new Date(transaction.date).getTime();
      if (Number.isFinite(time)) { earliest = Math.min(earliest, time); latest = Math.max(latest, time); }
    }
    if (Number.isFinite(earliest)) { start = new Date(earliest); end = new Date(latest); }
  }
  return { start: getLocalDateInputValue(start), end: getLocalDateInputValue(end) };
}

export function selectExportTransactions(transactions: Transaction[], range: ExportRange): Transaction[] {
  const bounds = exportBounds(range);
  if (!bounds) return [];
  return filterByDateRange(transactions, bounds.start, bounds.end).sort((a, b) =>
    new Date(a.date).getTime() - new Date(b.date).getTime() || a.id.localeCompare(b.id));
}

const rawHeaders = ['Transaction ID', 'Original date', 'Local date', 'Year', 'Month', 'ISO week year', 'ISO week', 'Weekday', 'Title', 'Description', 'Category', 'Type', 'Amount', 'Signed amount', 'Currency', 'Payment method', 'Reporting class', 'Stored reporting class', 'Recurring', 'Recurring ID', 'Recurring month key', 'Recurring edited', 'Verified', 'Reporting note', 'Attachment reference present'];
export function rawTransactionTable(transactions: Transaction[]): ExportTable {
  return { name: 'Transactions RAW', headers: rawHeaders, rows: transactions.map(t => {
    const date = new Date(t.date);
    return [t.id, t.date, getLocalDateInputValue(date), date.getFullYear(), date.getMonth() + 1,
      getISOWeekYear(date), getISOWeek(date), date.toLocaleDateString('en-GB', { weekday: 'long' }),
      t.title, t.description, t.category, t.type, t.amount, t.type === 'expense' ? -t.amount : t.amount,
      'EUR', t.paymentMethod, getTransactionReportingClass(t), t.reportingClass ?? null,
      Boolean(t.sourceRecurringId), t.sourceRecurringId ?? null, t.sourceMonthKey ?? null,
      t.recurringEdited ?? null, t.verified ?? null, t.reportingNote ?? null, Boolean(t.attachmentUrl)];
  }) };
}

function metrics(transactions: Transaction[]) {
  const totals = calculateTotals(transactions);
  let gross = 0, refunds = 0, recurring = 0, extra = 0;
  for (const t of transactions) {
    const cls = getTransactionReportingClass(t);
    if (t.type === 'expense') {
      gross += t.amount;
      if (t.sourceRecurringId) recurring += t.amount;
      if (cls === 'extra') extra += t.amount;
    } else if (cls === 'reimbursement') refunds += t.amount;
  }
  return [totals.income, gross, refunds, gross - refunds, totals.expenses, totals.net,
    extra, recurring, transactions.length, totals.income > 0 ? totals.net / totals.income : null];
}
const metricHeaders = ['Income EUR', 'Gross expenses EUR', 'Reimbursements EUR', 'Net expenses signed EUR', 'Reportable expenses EUR', 'Net cash flow EUR', 'Extra gross expenses EUR', 'Recurring gross expenses EUR', 'Transactions', 'Savings rate'];
function group(transactions: Transaction[], key: (t: Transaction) => string) {
  const result = new Map<string, Transaction[]>();
  for (const t of transactions) {
    const k = key(t);
    const bucket = result.get(k);
    if (bucket) bucket.push(t); else result.set(k, [t]);
  }
  return result;
}
function monthKey(t: Transaction) { return getLocalDateInputValue(new Date(t.date)).slice(0, 7); }
function groupTable(name: string, keyHeader: string, transactions: Transaction[], key: (t: Transaction) => string): ExportTable {
  return { name, headers: [keyHeader, ...metricHeaders], rows: [...group(transactions, key)].sort(([a], [b]) => a.localeCompare(b)).map(([k, rows]) => [k, ...metrics(rows)]) };
}

export function buildFinancialTables(data: Pick<AppData, 'transactions' | 'budgets' | 'recurring'>, range: ExportRange, lens: AnalyticsLens, now = new Date()): ExportTable[] {
  const bounds = exportBounds(range);
  if (!bounds) throw new Error('Choose a valid date range (up to 100 years).');
  const raw = selectExportTransactions(data.transactions, range);
  if (raw.length > MAX_EXPORT_ROWS) throw new Error('Too many transactions. Select a smaller date range.');
  const scoped = filterByAnalyticsLens(raw, lens);
  const windows = createCalendarMonthWindows(bounds.start, bounds.end, now);
  const months = group(scoped, monthKey);
  const firstObserved = scoped.length ? monthKey(scoped[0]) : null;
  const complete = windows.filter(w => w.isComplete && firstObserved !== null && w.key >= firstObserved);
  const mean = complete.length ? complete.reduce((sum, w) => sum + calculateTotals(months.get(w.key) ?? []).expenses, 0) / complete.length : null;
  const overviewMetrics = metrics(scoped);
  const overview: ExportTable = { name: 'Overview', headers: ['Metric', 'Value'], rows: [
    ['Start date', range.start], ['End date inclusive', range.end], ['Analysis lens', lens],
    ['RAW transaction count', raw.length], ...metricHeaders.map((h, i): ExportCell[] => [h, overviewMetrics[i]]),
    ['Actual reportable expenses EUR', calculateTotals(raw).expenses],
    ['Normalized reportable expenses EUR', calculateTotals(filterByAnalyticsLens(raw, 'normalized')).expenses],
    ['Complete observed months', complete.length], ['Average monthly reportable expenses EUR', mean],
  ] };
  const monthly: ExportTable = { name: 'Monthly analysis', headers: ['Month', 'Period status', 'Observed history', ...metricHeaders], rows: windows.map(w => [
    w.key, w.isComplete ? 'Complete' : 'Partial', firstObserved !== null && w.key >= firstObserved,
    ...metrics(months.get(w.key) ?? []),
  ]) };
  const categories = groupTable('Categories', 'Category', scoped, t => t.category);
  const categoryCompleteTotals = new Map<string, number>();
  for (const w of complete) {
    for (const [category, tx] of group(months.get(w.key) ?? [], t => t.category)) {
      categoryCompleteTotals.set(category, (categoryCompleteTotals.get(category) ?? 0) + calculateTotals(tx).expenses);
    }
  }
  const categoryTotal = categories.rows.reduce((sum, row) => sum + Number(row[5]), 0);
  categories.headers.push('Share of category reportable expenses', 'Complete observed months', 'Average monthly reportable expenses EUR');
  for (const row of categories.rows) {
    const average = complete.length >= 2 ? (categoryCompleteTotals.get(String(row[0])) ?? 0) / complete.length : null;
    row.push(categoryTotal > 0 ? Number(row[5]) / categoryTotal : null, complete.length, average);
  }
  const recurring = groupTable('Recurring', 'Recurring ID', scoped.filter(t => t.sourceRecurringId), t => t.sourceRecurringId!);
  recurring.headers.splice(1, 0, 'Current rule name');
  for (const row of recurring.rows) row.splice(1, 0, data.recurring.find(r => r.id === row[0])?.name ?? null);
  const budgets: ExportTable = { name: 'Budgets', headers: ['Category', 'Current monthly limit', 'Currency', 'Selected period reportable expenses EUR'], rows: data.budgets.map(b => [
    b.category, b.limit, b.currency, calculateTotals(scoped.filter(t => t.category === b.category)).expenses,
  ]) };
  const metadata: ExportTable = { name: 'Metadata', headers: ['Field', 'Definition'], rows: [
    ['Schema version', '1'], ['Generated at UTC', now.toISOString()],
    ['Local time zone', Intl.DateTimeFormat().resolvedOptions().timeZone || 'Unknown'],
    ['Date range', range.start + ' through ' + range.end + ' inclusive, local calendar days'],
    ['RAW scope', 'All recorded transactions in the selected date range; independent of analysis lens.'],
    ['Analysis lens', lens + ' (actual = all; normalized = excludes extras; extras = extras only)'],
    ['Currency', 'EUR; Aura ledger uses a single display currency.'],
    ['Original date', 'Unchanged persisted date string; time precision depends on the original entry.'],
    ['Local date', 'Calendar date in the export time zone.'],
    ['Signed amount', 'Income positive, expense negative; reimbursement is a positive cash inflow.'],
    ['Income', 'Excludes reimbursements.'],
    ['Net expenses signed', 'Gross expenses minus reimbursements; additive, may be negative.'],
    ['Reportable expenses', 'max(0, gross expenses minus reimbursements) per aggregation scope; not necessarily additive across categories or months.'],
    ['Net cash flow', 'Income + reimbursements - gross expenses; not a bank account balance.'],
    ['Savings rate', 'Net cash flow / income; blank if income is zero.'],
    ['Complete months', 'Entire calendar months before the current month; average excludes months before first observed scoped entry. Category average requires at least two such months.'],
    ['Extra / recurring gross expenses', 'Expense entries only, before reimbursements.'],
    ['Recurring', 'Recorded occurrences only; current rule name is descriptive, not a forecast.'],
    ['Budgets', 'Current configured monthly limits, not historical budgets; no historical variance inferred.'],
    ['Attachment reference present', 'Reference indicator only, not verified attachment availability. No attachment data or URLs exported.'],
    ['Missing values', 'Blank means absent or undefined, not zero or false.'],
  ] };
  return [overview, rawTransactionTable(raw), monthly, categories,
    { name: 'Category by month', headers: ['Month', 'Category', ...metricHeaders], rows: [...months].sort(([a], [b]) => a.localeCompare(b)).flatMap(([month, tx]) => [...group(tx, t => t.category)].sort(([a], [b]) => a.localeCompare(b)).map(([category, rows]) => [month, category, ...metrics(rows)])) },
    recurring, budgets, groupTable('Payment methods', 'Payment method', scoped, t => t.paymentMethod), metadata];
}
