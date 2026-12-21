import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  CalendarDays,
  ChartNoAxesColumn,
  ReceiptText,
  ChevronLeft,
  ChevronRight,
  Info,
  Wallet,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { cn } from '../lib/utils';
import { formatCurrency } from '../utils/formatters';
import { CategoryBadge } from '../components/ui/CategoryBadge';
import {
  Card,
  EmptyState,
  FocalSummaryCard,
  InfoPopover,
  LensSelector,
  Skeleton,
} from '../components/ui';
import { RadialGauge } from '../components/RadialGauge';
import { CashFlowPreview } from '../components/dashboard/CashFlowPreview';
import { useBudgetAlerts } from '../hooks/useBudgetAlerts';
import {
  calculateTotalsByLens,
  analyzeBudgets,
  filterByAnalyticsLens,
  formatMonthLabel,
  safeToSpendByLens,
} from '../domain/finance';
import { useAnimatedNumber } from '../hooks/useAnimatedNumber';
import { pageTransition } from '../utils/motion';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { TransactionDetailSheet } from '../components/transactions/TransactionDetailSheet';
import { Transaction } from '../types';
import { haptics } from '../utils/haptics';
import { useToast } from '../components/Toast';
import { DashboardSummarySection } from '../components/dashboard/DashboardSummarySection';
import { weeklyAwareness } from '../domain/financialAwareness';
import { getUpcomingExpenses } from '../domain/upcomingExpenses';
import { ExtraTransactionBadge } from '../components/ExtraTransactionBadge';

// ─── Dashboard ──────────────────────────────────────────────────────────────

export const Dashboard = () => {
  const {
    user,
    transactions,
    setTransactions,
    budgets,
    recurring,
    monthlyBudget,
    monthlyTransactions,
    expenseMomChange,
    netMomChange,
    recentTransactions,
    isHydrated,
    selectedMonth,
    setSelectedMonth,
    analyticsLens: lens,
    setAnalyticsLens: setLens,
  } = useApp();
  const navigate = useNavigate();
  const { toast } = useToast();

  // Side-effect hooks (budget alerts)
  useBudgetAlerts(budgets, transactions);

  // ── Derived state ─────────────────────────────────────────────────
  const [detailTransaction, setDetailTransaction] = useState<Transaction | null>(null);
  const [transactionToDelete, setTransactionToDelete] = useState<string | null>(null);
  const filteredTransactions = useMemo(
    () => filterByAnalyticsLens(transactions, lens),
    [transactions, lens],
  );
  const safeToSpendTotals = useMemo(
    () => calculateTotalsByLens(monthlyTransactions, lens),
    [monthlyTransactions, lens],
  );
  const safeToSpendData = useMemo(
    () => safeToSpendByLens(monthlyBudget, monthlyTransactions, lens),
    [monthlyBudget, monthlyTransactions, lens],
  );
  const { remaining: safeAmount, usedPercent, effectiveLimit } = safeToSpendData;
  const animatedSafeAmount = useAnimatedNumber(safeAmount);
  const hasMonthlyBudget = effectiveLimit > 0;
  const isOverBudget = hasMonthlyBudget && safeToSpendTotals.expenses > effectiveLimit;
  const homeInsights = [
    isOverBudget ? `Spending is ${formatCurrency(safeToSpendTotals.expenses - effectiveLimit)} over the monthly limit.` : null,
    !isOverBudget && usedPercent >= 80 ? `${usedPercent}% of the monthly limit has been used.` : null,
    expenseMomChange !== null && Math.abs(expenseMomChange) >= 10
      ? expenseMomChange >= 0
        ? `Spending is ${expenseMomChange.toFixed(0)}% lower than last month.`
        : `Spending is ${Math.abs(expenseMomChange).toFixed(0)}% higher than last month.`
      : null,
  ].filter((insight): insight is string => insight !== null).slice(0, 2);

  const today = new Date();
  const selectedMonthStart = new Date(selectedMonth.getFullYear(), selectedMonth.getMonth(), 1);
  const currentMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const daysInSelectedMonth = new Date(
    selectedMonth.getFullYear(),
    selectedMonth.getMonth() + 1,
    0,
  ).getDate();
  const periodStatus = selectedMonthStart < currentMonthStart
    ? 'Month closed'
    : selectedMonthStart > currentMonthStart
      ? `${daysInSelectedMonth} days in month`
      : `${daysInSelectedMonth - today.getDate() + 1} days including today`;

  const isCurrentMonth = selectedMonthStart.getTime() === currentMonthStart.getTime();
  const daysLeft = daysInSelectedMonth - today.getDate() + 1;
  const dailyBudget = isCurrentMonth && monthlyBudget > 0 && safeAmount > 0
    ? Math.floor(safeAmount * 100 / daysLeft) / 100 : null;
  const budgetsToWatch = analyzeBudgets(budgets, filterByAnalyticsLens(monthlyTransactions, lens))
    .filter((budget) => budget.status !== 'ok' && budget.limit > 0)
    .sort((a, b) => b.percent - a.percent);
  const upcoming = isCurrentMonth ? getUpcomingExpenses(recurring, transactions, today) : [];
  const overBudgetCount = budgetsToWatch.filter(budget => budget.spent > budget.limit).length;
  const exceededCount = budgetsToWatch.filter(budget => budget.status === 'exceeded').length;
  const overBudgetTotal = budgetsToWatch.reduce((sum, budget) => sum + Math.max(0, budget.spent - budget.limit), 0);
  const upcomingTotal = upcoming.reduce((sum, item) => sum + item.amount, 0);
  const weekly = isCurrentMonth ? weeklyAwareness(transactions, lens, today) : null;
  const weeklyComparison = weekly?.change == null ? 'No comparable baseline' :
    weekly.change === 0 ? 'Same as last week to date' :
    `${Math.abs(weekly.change).toFixed(0)}% ${weekly.change > 0 ? 'more' : 'less'} vs last week to date`;

  // ── Month navigation ───────────────────────────────────────────────
  const handlePrevMonth = () => {
    const prev = new Date(selectedMonth.getFullYear(), selectedMonth.getMonth() - 1, 1);
    setSelectedMonth(prev);
  };

  const handleNextMonth = () => {
    const next = new Date(selectedMonth.getFullYear(), selectedMonth.getMonth() + 1, 1);
    setSelectedMonth(next);
  };

  // ── Transaction handlers ───────────────────────────────────────────
  const handleDeleteTransaction = (id: string) => {
    const deleted = transactions.find((t) => t.id === id);
    if (!deleted) return;
    const remaining = transactions.filter((t) => t.id !== id);
    setTransactions(remaining);
    setTransactionToDelete(null);
    haptics.warning();
    toast('Transaction deleted', 'info', 5000, {
      label: 'Undo',
      onClick: () => {
        setTransactions([...remaining, deleted]);
        haptics.success();
      },
    });
  };

  // ── Group recent transactions by date label ────────────────────────
  const groupedRecent = useMemo(() => {
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);

    const groups: { label: string; transactions: Transaction[] }[] = [];
    const seen = new Map<string, number>();

    for (const t of recentTransactions) {
      const txDate = new Date(`${t.date.slice(0, 10)}T00:00:00`);
      let label: string;
      if (txDate.toDateString() === today.toDateString()) label = 'Today';
      else if (txDate.toDateString() === yesterday.toDateString()) label = 'Yesterday';
      else label = txDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

      if (!seen.has(label)) {
        seen.set(label, groups.length);
        groups.push({ label, transactions: [] });
      }
      groups[seen.get(label)!].transactions.push(t);
    }
    return groups;
  }, [recentTransactions]);

  // ─────────────────────────────────────────────────────────────────────────
  return (
    <motion.div {...pageTransition} className="space-y-3 pb-24">
      {/* ── 1. Month navigator ─────────────────────────────────────────── */}
      <div
        data-tour-id="home-period"
        className="aura-control-surface grid grid-cols-[2rem_minmax(0,1fr)_auto_2rem] items-center gap-2 rounded-2xl px-3 py-2.5"
      >
        <button onClick={handlePrevMonth} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/6 text-primary transition-colors hover:bg-primary/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25" aria-label="Previous month">
          <ChevronLeft className="h-4 w-4 text-primary" />
        </button>
        <p className="min-w-0 truncate text-center text-sm font-semibold text-primary sm:text-base">
          {formatMonthLabel(selectedMonth)}
        </p>
        <LensSelector value={lens} onChange={setLens} showInfo className="mx-0 w-[7.5rem] shrink-0" />
        <button onClick={handleNextMonth} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/6 text-primary transition-colors hover:bg-primary/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25" aria-label="Next month">
          <ChevronRight className="h-4 w-4 text-primary" />
        </button>
      </div>

      {/* ── 2. Safe to Spend Hero ─────────────────────────────────────── */}
      <Link to="/budgets" data-tour-id="safe-to-spend" className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 active:opacity-90">
        <FocalSummaryCard
          tone={isOverBudget ? 'danger' : usedPercent > 80 ? 'warning' : 'primary'}
          className="py-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-1.5">
                <h2 className="font-headline text-sm font-medium text-inverse-on-surface-variant">Available to spend</h2>
                <InfoPopover
                  title="Available to Spend Calculation"
                  eyebrow="Safe-to-Spend"
                  subtitle="How your remaining monthly spending power is calculated."
                  iconClassName="text-inverse-on-surface-variant/70 hover:text-inverse-on-surface"
                >
                  <div className="space-y-3">
                    <p>
                      Your <strong>Available to Spend</strong> amount shows how much money you can safely spend during the rest of the current month without going over budget.
                    </p>
                    <section className="rounded-2xl border border-primary/15 bg-primary/5 p-3">
                      <p className="font-bold text-on-surface">Formula:</p>
                      <p className="mt-1 font-mono text-xs text-primary font-semibold">
                        Monthly Budget − Net Spent Expenses
                      </p>
                    </section>
                    <p className="text-on-surface-variant">
                      The daily figure divides the remaining budget by the days left, including today. It does not deduct future scheduled expenses or estimate your bank balance. Income is shown separately in cash flow and does not change your monthly spending limit. Refunds reduce net spent expenses, while the result never exceeds your configured budget.
                    </p>
                  </div>
                </InfoPopover>
              </div>
              {isHydrated ? (
                <p
                  className={cn(
                    'font-headline text-4xl font-bold leading-none tracking-tight tabular-nums',
                    'text-inverse-on-surface',
                  )}
                >
                  {hasMonthlyBudget ? formatCurrency(animatedSafeAmount) : '—'}
                </p>
              ) : (
                <Skeleton className="h-10 w-32 bg-white/15" />
              )}
              <p className="text-xs font-normal text-inverse-on-surface-variant">
                {hasMonthlyBudget ? `${formatCurrency(safeToSpendTotals.expenses)} spent of ${formatCurrency(effectiveLimit)}` : `${formatCurrency(safeToSpendTotals.expenses)} spent`}
              </p>
              <p className="text-xs font-normal text-inverse-on-surface-variant">
                {periodStatus}
              </p>
              {isHydrated && dailyBudget !== null && (
                <p className="text-sm font-semibold text-inverse-on-surface">
                  {formatCurrency(dailyBudget)} / day of remaining budget
                </p>
              )}
              {isHydrated && monthlyBudget <= 0 && (
                <p className="text-xs text-inverse-on-surface-variant">Set a monthly budget to see your spending allowance.</p>
              )}
            </div>
            {/* Gauge with hidden text labels below it for mockup matching */}
            <div className="shrink-0 scale-90 origin-right">
              <RadialGauge percent={usedPercent} value={`${usedPercent}%`} label="used" hideText inverse />
              <p className={cn(
                'mt-1 justify-center text-center text-xs',
                isOverBudget ? 'aura-status-danger' : usedPercent > 80 ? 'aura-status-warning' : 'aura-status-primary',
              )}>
                {hasMonthlyBudget ? `${usedPercent}% used · ${isOverBudget ? 'Over budget' : 'On track'}` : 'No budget set'}
              </p>
            </div>
          </div>
        </FocalSummaryCard>
      </Link>

      {isHydrated && isCurrentMonth && budgetsToWatch.length > 0 && (
        <DashboardSummarySection userId={user?.id} section="home.budgets" title="Budgets to watch"
          description={overBudgetCount > 0 ? `${overBudgetCount} over budget · ${budgetsToWatch.length} to watch` :
            `${budgetsToWatch.length} at or near limit`}
          summary={overBudgetCount > 0 ? `+${formatCurrency(overBudgetTotal)}` : undefined}
          icon={<AlertTriangle className="h-5 w-5" />} tone={exceededCount > 0 ? 'danger' : 'warning'}
          defaultOpen to="/budgets" linkLabel="View budgets">
          {budgetsToWatch.slice(0, 3).map((budget) => (
            <div key={budget.category} className="grid min-h-10 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-1">
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-1">
                  <p className="min-w-0 break-words text-xs font-semibold text-on-surface">{budget.category}</p>
                  <span className={cn('shrink-0 text-xs font-semibold tabular-nums', budget.status === 'exceeded' ? 'text-tertiary' : 'aura-warning-text')}>{Math.round(budget.percent)}%</span>
                </div>
                <div aria-hidden="true" className="mt-1 h-1.5 overflow-hidden rounded-full bg-outline-variant/40">
                  <div className={cn('h-full rounded-full', budget.status === 'exceeded' ? 'bg-tertiary' : 'bg-accent-amber')} style={{ width: `${Math.min(100, Math.max(0, budget.percent))}%` }} />
                </div>
              </div>
              <p className={cn('text-right text-xs font-semibold tabular-nums', budget.spent > budget.limit ? 'text-tertiary' : 'text-on-surface')}>
                {budget.spent > budget.limit ? `${formatCurrency(budget.spent - budget.limit)} over` : `${formatCurrency(budget.remaining)} left`}
              </p>
            </div>
          ))}
          {budgetsToWatch.length > 3 && <p className="text-xs text-on-surface-variant">Showing 3 of {budgetsToWatch.length} budgets</p>}
        </DashboardSummarySection>
      )}

      {isHydrated && upcoming.length > 0 && (
        <DashboardSummarySection userId={user?.id} section="home.upcoming" title="Upcoming expenses"
          description={`${upcoming.length} scheduled this month`} summary={formatCurrency(upcomingTotal)}
          icon={<CalendarDays className="h-5 w-5" />} tone="primary" defaultOpen={false} to="/planning" linkLabel="View plan">
          {upcoming.slice(0, 3).map((item) => (
            <div key={item.id} className="grid min-h-9 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 py-1 text-xs">
              <p className="min-w-0 break-words font-medium text-on-surface">{item.title}</p>
              <span className="text-on-surface-variant">{new Date(item.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>
              <span className="text-right font-semibold tabular-nums">{formatCurrency(item.amount)}</span>
            </div>
          ))}
          <p className="text-xs text-on-surface-variant">{upcoming.length > 3 ? `Showing 3 of ${upcoming.length} · ` : ''}Not yet recorded</p>
        </DashboardSummarySection>
      )}

      {isHydrated && weekly && (
        <Link to="/reports" className={cn('aura-summary-surface flex min-h-12 items-center gap-2 rounded-2xl px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
          weekly.change === null || weekly.change === 0 ? 'aura-card-tone-neutral' : weekly.change < 0 ? 'aura-card-tone-positive' : 'aura-card-tone-warning')}>
          <ChartNoAxesColumn aria-hidden="true" className="aura-summary-accent h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block font-bold">This week's spending</span>
            <span className="block text-xs text-on-surface-variant">{weeklyComparison}</span>
          </span>
          <span className="text-right text-sm font-semibold tabular-nums">{formatCurrency(weekly.totals.expenses)}</span>
          <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-on-surface-variant" />
        </Link>
      )}

      {/* ── 3. Monthly summary ─────────────────────────────────────────── */}
      <Card data-tour-id="home-monthly-summary" className="grid grid-cols-2 p-0">
        <Link to="/transactions?type=income" className="aura-metric-positive min-w-0 px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/30">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-on-surface-variant">Income</p>
            </div>
            <div className="mt-1 truncate text-base font-semibold text-secondary">
                {isHydrated ? formatCurrency(safeToSpendTotals.income) : <Skeleton className="h-4 w-12" />}
            </div>
        </Link>
        <Link to="/transactions?type=expense" className="aura-metric-divider aura-metric-neutral relative min-w-0 px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/30">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-on-surface-variant">Spent</p>
            </div>
            <div className="mt-1 truncate text-base font-semibold text-on-surface">
                {isHydrated ? formatCurrency(safeToSpendTotals.expenses) : <Skeleton className="h-4 w-12" />}
            </div>
        </Link>
      </Card>

      {/* ── 5. Cash flow chart ─────────────────────────────────────────── */}
      <DashboardSummarySection userId={user?.id} section="home.cash-flow" title="Cash flow"
        description={formatMonthLabel(selectedMonth)} summary={isHydrated ? `${safeToSpendTotals.net >= 0 ? '+' : ''}${formatCurrency(safeToSpendTotals.net)}` : '—'}
        icon={<ChartNoAxesColumn className="h-5 w-5" />} tone="neutral" defaultOpen={false}
        to="/reports" linkLabel="View report" tourId="home-cash-flow">
        <CashFlowPreview
          transactions={filteredTransactions}
          month={selectedMonth}
          netAmount={safeToSpendTotals.net}
          netMomChange={netMomChange}
        />
      </DashboardSummarySection>

      {homeInsights.length > 0 && (
        <section className="rounded-2xl border border-primary/15 bg-primary/5 p-4" aria-label="Monthly insights">
          <h3 className="text-sm font-semibold text-primary">Worth noting</h3>
          <ul className="mt-2 space-y-1.5">
            {homeInsights.map((insight) => (
              <li key={insight} className="text-xs leading-relaxed text-on-surface-variant">{insight}</li>
            ))}
          </ul>
        </section>
      )}

      {/* ── 8. Recent transactions ─────────────────────────────────────── */}
      <DashboardSummarySection userId={user?.id} section="home.recent" title="Recent transactions"
        description={`${recentTransactions.length} recent entries`} icon={<ReceiptText className="h-5 w-5" />}
        defaultOpen to="/transactions" linkLabel="View all" tourId="home-recent">
        {groupedRecent.length > 0 ? (
          <div className="space-y-1">
            {groupedRecent.map((group) => (
              <div key={group.label}>
                {(() => {
                  const netTotal = group.transactions.reduce(
                    (sum, t) => sum + (t.type === 'income' ? t.amount : -t.amount),
                    0,
                  );
                  return (
                    <div className="tx-date-group">
                      <span>{group.label}</span>
                      <span className="text-xs font-medium text-on-surface-variant/60 tabular-nums">
                        {netTotal >= 0 ? '+' : '-'}
                        {formatCurrency(Math.abs(netTotal))}
                      </span>
                    </div>
                  );
                })()}

                {/* Transactions — hairline divider on wrapper, flex layout on button */}
                {group.transactions.map((t) => (
                  <div
                    key={t.id}
                    className="border-b border-outline-variant/20 last:border-b-0"
                  >
                    <button
                      onClick={() => setDetailTransaction(t)}
                      className="flex w-full items-center gap-2.5 bg-transparent px-1 py-2.5 text-left transition-colors active:bg-surface-container-low"
                    >
                      <CategoryBadge category={t.category} size="md" className="shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <p className="min-w-0 truncate text-sm font-semibold text-on-surface">
                            {t.title}
                          </p>
                          <ExtraTransactionBadge transaction={t} className="shrink-0" />
                        </div>
                        <p className="text-xs font-medium text-on-surface-variant">
                          {t.category}
                        </p>
                      </div>
                      <p
                        className={cn(
                          'shrink-0 text-sm font-semibold tabular-nums',
                          t.type === 'income' ? 'text-secondary' : 'text-on-surface',
                        )}
                      >
                        {t.type === 'income' ? '+' : '-'}{formatCurrency(t.amount)}
                      </p>
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Wallet className="h-10 w-10" />}
            title="No transactions yet"
            description="Start with an income or expense to populate your dashboard."
            action={{ label: 'Add transaction', to: '/add' }}
          />
        )}
      </DashboardSummarySection>

      {/* ── Dialogs ───────────────────────────────────────────────────── */}
      <ConfirmDialog
        isOpen={transactionToDelete !== null}
        title="Delete Transaction"
        message="Are you sure you want to delete this transaction?"
        confirmLabel="Delete"
        variant="danger"
        onConfirm={() => transactionToDelete && handleDeleteTransaction(transactionToDelete)}
        onCancel={() => setTransactionToDelete(null)}
      />
      <TransactionDetailSheet
        transaction={detailTransaction}
        onClose={() => setDetailTransaction(null)}
        onEdit={(transaction) => {
          setDetailTransaction(null);
          navigate(`/edit/${transaction.id}`);
        }}
        onDelete={(id) => {
          setDetailTransaction(null);
          setTransactionToDelete(id);
        }}
      />
    </motion.div>
  );
};
