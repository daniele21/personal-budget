import type { Transaction } from '../../types';
import type { AnalyticsLens } from '../../domain/finance';
import { weeklyAwareness } from '../../domain/financialAwareness';
import { formatCurrency } from '../../utils/formatters';
import { Card } from '../ui';
import { Link } from 'react-router-dom';
import { getLocalDateInputValue } from '../../utils/dates';

export function WeeklyAwarenessCard({ transactions, lens, today = new Date() }: {
  transactions: Transaction[]; lens: AnalyticsLens; today?: Date;
}) {
  const report = weeklyAwareness(transactions, lens, today);
  const formatDay = (date: Date) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const maxDaily = Math.max(1, ...report.days.map(entry => entry.grossExpenses));
  const params = new URLSearchParams({ startDate: getLocalDateInputValue(report.start), endDate: getLocalDateInputValue(report.end), lens, preset: 'custom' });
  return (
    <Card as="section" aria-label="This week" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-sm font-bold text-on-surface">This week</h2><p className="text-xs text-on-surface-variant">{formatDay(report.start)} – {formatDay(report.end)} · {lens === 'actual' ? 'Actual' : lens === 'normalized' ? 'Net of extras' : 'Extras only'}</p></div>
        <Link className="flex min-h-11 items-center text-xs font-bold text-primary" to={`/history?${params}`}>View entries</Link>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div><p className="text-xs text-on-surface-variant">Spent this week</p><p className="break-words text-xl font-extrabold tabular-nums">{formatCurrency(report.totals.expenses)}</p></div>
        <div><p className="text-xs text-on-surface-variant">Net cash flow</p><p className="break-words text-lg font-bold tabular-nums">{formatCurrency(report.totals.net)}</p></div>
      </div>
      <p className="text-xs text-on-surface-variant">{report.change === null ? 'No comparable spending baseline yet.' : `${report.change === 0 ? 'Same spending as' : `${Math.abs(report.change).toFixed(0)}% ${report.change > 0 ? 'more' : 'less'} than`} the same days last week.`}</p>
      {report.count > 0 && <details className="border-t border-outline-variant/20 pt-1">
        <summary className="min-h-11 cursor-pointer py-3 text-xs font-bold text-primary">Daily spending before refunds</summary>
        <div className="space-y-2">
          {report.days.map(entry => <div key={getLocalDateInputValue(entry.date)} className="grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-2 text-xs">
            <span>{entry.date.toLocaleDateString('en-GB', {weekday:'short'})}</span>
            <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-surface-container-high"><div className="h-full rounded-full bg-primary" style={{width: `${entry.grossExpenses / maxDaily * 100}%`}}/></div>
            <span className="tabular-nums">{formatCurrency(entry.grossExpenses)}</span>
          </div>)}
        </div>
      </details>}
      {report.categories.length > 0 && <div className="space-y-2 border-t border-outline-variant/20 pt-2">
        <p className="text-xs font-bold">Top spending categories</p>
        {report.categories.map(item => <div key={item.category} className="flex items-center justify-between gap-3 text-xs"><span className="min-w-0 break-words">{item.category}</span><span className="shrink-0 font-semibold tabular-nums">{formatCurrency(item.amount)}</span></div>)}
      </div>}
      {report.count === 0 && <p className="text-xs text-on-surface-variant">No recorded activity this week.</p>}
    </Card>
  );
}
