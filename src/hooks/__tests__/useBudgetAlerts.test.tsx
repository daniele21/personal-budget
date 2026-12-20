import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Budget, Transaction } from '../../types';
import { useBudgetAlerts } from '../useBudgetAlerts';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('../../components/Toast', () => ({ useToast: () => ({ toast }) }));

const budgets: Budget[] = [{ category: 'Food', limit: 100, spent: 999, currency: '€' }];
function entries(month: string, amount: number): Transaction[] {
  return [
    { id: 'spend', title: 'Food', description: '', category: 'Food', amount, type: 'expense', paymentMethod: 'Cash', date: month + '-10T12:00:00.000Z' },
    { id: 'refund', title: 'Refund', description: '', category: 'Food', amount: 20, type: 'income', reportingClass: 'reimbursement', paymentMethod: 'Cash', date: month + '-11T12:00:00.000Z' },
  ];
}

describe('useBudgetAlerts', () => {
  afterEach(() => { vi.useRealTimers(); toast.mockClear(); });

  it('uses net actual spend and resets threshold deduplication at the new month', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 20, 12));
    const { rerender } = renderHook(({ transactions }) => useBudgetAlerts(budgets, transactions), {
      initialProps: { transactions: entries('2026-12', 90) },
    });
    expect(toast).not.toHaveBeenCalled();
    rerender({ transactions: entries('2026-12', 100) });
    expect(toast).toHaveBeenCalledOnce();
    expect(toast.mock.calls[0][0]).toContain('80%');
    rerender({ transactions: entries('2026-12', 100) });
    expect(toast).toHaveBeenCalledOnce();
    rerender({ transactions: entries('2026-12', 120) });
    expect(toast).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date(2027, 0, 20, 12));
    rerender({ transactions: entries('2027-01', 100) });
    expect(toast).toHaveBeenCalledTimes(3);
  });
});
