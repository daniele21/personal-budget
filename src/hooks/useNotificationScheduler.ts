import { useEffect } from 'react';
import { STORAGE_KEYS } from '../data/storageKeys';
import { analyzeBudgets, filterByMonth } from '../domain/finance';
import { budgetAlertAlreadyRecorded } from '../domain/financialAwareness';
import { getRecurringReminderCandidates } from '../domain/recurring';
import { Budget, RecurringExpense, Transaction } from '../types';
import { useLocalStorage } from './useLocalStorage';
import { useNotifications } from './useNotifications';

interface SchedulerInput {
  transactions: Transaction[];
  recurring: RecurringExpense[];
  budgets: Budget[];
}

function dateKey(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function daysUntil(date: Date, today: Date): number {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return Math.round((target - start) / 86_400_000);
}

function hasRecordedRecurringOccurrence(
  transactions: Transaction[],
  recurringId: string,
  occurrenceKey: string,
): boolean {
  return transactions.some((transaction) => (
    transaction.sourceRecurringId === recurringId &&
    transaction.sourceMonthKey === occurrenceKey
  ));
}

export function useNotificationScheduler({ transactions, recurring, budgets }: SchedulerInput) {
  const notifications = useNotifications();
  const [lastCheck, setLastCheck] = useLocalStorage<string | null>(STORAGE_KEYS.lastNotificationCheck, null);

  useEffect(() => {
    if (!notifications.preferences.enabled) return;
    const today = new Date();
    const todayKey = dateKey(today);
    if (lastCheck === todayKey) return;

    const existingKeys = new Set(notifications.records.map((record) => record.dedupeKey).filter(Boolean));

    const emit = async (record: { title: string; body: string; type: 'budget' | 'recurring' | 'reminder'; route: string; dedupeKey: string }) => {
      if (existingKeys.has(record.dedupeKey)) return;
      const created = notifications.addRecord(record);
      existingKeys.add(record.dedupeKey);
      await notifications.notifyNative(created);
    };

    if (notifications.preferences.budgetAlerts) {
      const monthKey = todayKey.slice(0, 7);
      analyzeBudgets(budgets, filterByMonth(transactions, today))
        .filter((budget) => budget.limit > 0 && (budget.status === 'warning' || budget.status === 'exceeded'))
        .forEach((budget) => {
          // Honor previous daily dedupe keys in the same month as well.
          if (budgetAlertAlreadyRecorded(notifications.records.map(record => record.dedupeKey), monthKey, budget.category, budget.status)) return;
          emit({
            title: budget.status === 'exceeded' ? `${budget.category} budget limit reached` : `${budget.category} budget warning`,
            body: `${Math.round(budget.percent)}% of the monthly budget has been used.`,
            type: 'budget',
            route: '/budgets',
            dedupeKey: `budget:${monthKey}:${budget.category}:${budget.status}`,
          });
        });
    }

    if (notifications.preferences.recurringReminders) {
      getRecurringReminderCandidates(recurring, today)
        .filter(({ bill, occurrenceKey }) => !hasRecordedRecurringOccurrence(transactions, bill.id, occurrenceKey))
        .forEach(({ bill, daysUntilDue, occurrenceKey }) => {
          const body = daysUntilDue === 0
            ? `${bill.category} recurring item is due today.`
            : `${bill.category} recurring item is due in ${daysUntilDue} day(s).`;

          emit({
            title: `${bill.name} reminder`,
            body,
            type: 'recurring',
            route: '/planning/recurring',
            dedupeKey: `recurring:${todayKey}:${bill.id}:${occurrenceKey}`,
          });
        });
    }

    if (notifications.preferences.customReminders) {
      notifications.reminders
        .filter((reminder) => !reminder.completed)
        .forEach((reminder) => {
          const remainingDays = daysUntil(new Date(reminder.date), today);
          if (remainingDays < 0 || remainingDays > notifications.preferences.reminderLeadDays) return;
          emit({
            title: reminder.title,
            body: reminder.note || (remainingDays === 0 ? 'Reminder due today.' : `Reminder due in ${remainingDays} day(s).`),
            type: 'reminder',
            route: '/profile',
            dedupeKey: `reminder:${todayKey}:${reminder.id}`,
          });
        });
    }

    setLastCheck(todayKey);
  }, [budgets, lastCheck, notifications, recurring, setLastCheck, transactions]);
}
