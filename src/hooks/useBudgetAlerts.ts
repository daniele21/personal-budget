import { useEffect, useRef } from 'react';
import { Budget, Transaction } from '../types';
import { analyzeBudgets, filterByMonth } from '../domain/finance';
import { useToast } from '../components/Toast';
import { formatCurrency } from '../utils/formatters';
import { getLocalDateInputValue } from '../utils/dates';

/** Actual current-month net expenses, independent of the selected report lens. */
export function useBudgetAlerts(budgets: Budget[], transactions: Transaction[]) {
  const { toast } = useToast();
  const alertedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const now = new Date();
    const month = getLocalDateInputValue(now).slice(0, 7);
    for (const key of alertedRef.current) if (!key.startsWith(month + ':')) alertedRef.current.delete(key);
    for (const budget of analyzeBudgets(budgets, filterByMonth(transactions, now))) {
      if (budget.limit <= 0 || budget.status === 'ok') continue;
      const key100 = JSON.stringify([budget.category, 'exceeded']);
      const key80 = JSON.stringify([budget.category, 'warning']);
      if (budget.status === 'exceeded' && !alertedRef.current.has(month + ':' + key100)) {
        alertedRef.current.add(month + ':' + key100);
        alertedRef.current.add(month + ':' + key80);
        toast(`${budget.category} budget limit reached. ${formatCurrency(budget.spent)} of ${formatCurrency(budget.limit)}`, 'error', 5000);
      } else if (budget.status === 'warning' && !alertedRef.current.has(month + ':' + key80)) {
        alertedRef.current.add(month + ':' + key80);
        toast(`${budget.category} at ${Math.round(budget.percent)}% — ${formatCurrency(budget.remaining)} left`, 'warning', 4000);
      }
    }
  }, [budgets, transactions, toast]);
}
