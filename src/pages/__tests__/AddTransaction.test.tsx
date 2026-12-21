import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AddTransaction } from '../AddTransaction';

const mockUseApp = vi.fn();

vi.mock('../../context/AppContext', () => ({ useApp: () => mockUseApp() }));
vi.mock('../../components/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('idb-keyval', () => ({
  get: vi.fn().mockResolvedValue(undefined),
  set: vi.fn(),
  del: vi.fn(),
  keys: vi.fn().mockResolvedValue([]),
}));

function renderPage(path = '/add') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/add" element={<AddTransaction />} />
        <Route path="/edit/:id" element={<AddTransaction />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AddTransaction progressive disclosure', () => {
  beforeEach(() => {
    mockUseApp.mockReturnValue({
      transactions: [],
      setTransactions: vi.fn(),
      createManualTransactionVerified: vi.fn().mockResolvedValue(undefined),
      recurring: [],
      setRecurring: vi.fn(),
      categories: ['Food', 'Travel'],
      addCategory: vi.fn(),
    });
  });

  it('keeps advanced fields collapsed for a new expense and uses contextual CTA copy', async () => {
    const user = userEvent.setup();
    renderPage();

    const options = screen.getByRole('button', { name: /More options/i });
    expect(options).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Payment method')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark as extra' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save expense' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Transaction type' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Category: Food/i })).toBeInTheDocument();
    expect(screen.getByLabelText('Date')).toBeInTheDocument();

    await user.click(options);

    expect(options).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Payment method')).toBeInTheDocument();
    expect(screen.getByLabelText('Notes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add receipt' })).toBeInTheDocument();
  });

  it('remembers explicit advanced option choices for the authenticated user', async () => {
    const user = userEvent.setup();
    mockUseApp.mockReturnValue({ ...mockUseApp(), user: { id: 'entry-preference-test' } });
    const first = renderPage();
    await user.click(screen.getByRole('button', { name: /More options/ }));
    expect(screen.getByLabelText('Payment method')).toBeInTheDocument();
    first.unmount();
    const second = renderPage();
    expect(screen.getByRole('button', { name: /More options/ })).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByRole('button', { name: /More options/ }));
    second.unmount();
    renderPage();
    expect(screen.getByRole('button', { name: /More options/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('switches transaction type in place and keeps one clear primary action', async () => {
    const user = userEvent.setup();
    renderPage();

    const typeControl = screen.getByRole('group', { name: 'Transaction type' });
    expect(typeControl).toHaveAttribute('data-tone', 'primary');
    expect(screen.getByRole('region', { name: 'Expense amount entry' })).toHaveAttribute('data-transaction-type', 'expense');

    await user.click(within(typeControl).getByRole('button', { name: 'Income' }));

    expect(within(typeControl).getByRole('button', { name: 'Income' })).toHaveAttribute('aria-pressed', 'true');
    expect(typeControl).toHaveAttribute('data-tone', 'positive');
    expect(screen.getByRole('region', { name: 'Income amount entry' })).toHaveAttribute('data-transaction-type', 'income');
    expect(screen.getByRole('button', { name: 'Save income' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark as refund' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Save (expense|income)/i })).toHaveLength(1);
  });

  it('makes the required title field explicit and focuses it after a blocked save', async () => {
    const user = userEvent.setup();
    renderPage();

    const titleInput = screen.getByLabelText('Transaction title');
    expect(titleInput).toHaveAttribute('placeholder', 'e.g. Weekly groceries');
    expect(titleInput).toBeRequired();
    expect(titleInput).toHaveAccessibleName('Transaction title');

    await user.click(screen.getByRole('button', { name: 'Save expense' }));

    expect(titleInput).toHaveFocus();
    expect(titleInput).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a title to describe this transaction.');
  });

  it('keeps date and treatment beside the amount and preserves the numeric modal', async () => {
    const user = userEvent.setup();
    renderPage();
    const entry = screen.getByRole('region', { name: 'Expense amount entry' });
    const extra = within(entry).getByRole('button', { name: 'Mark as extra' });
    await user.click(extra);
    expect(extra).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(entry).getByRole('button', { name: /Edit amount/ }));
    const keypad = screen.getByRole('dialog', { name: 'Enter amount' });
    await user.click(within(keypad).getByRole('button', { name: '2' }));
    await user.click(within(keypad).getByRole('button', { name: 'Confirm Amount' }));
    expect(within(entry).getByRole('button', { name: /Edit amount, currently.*2/ })).toBeInTheDocument();
    expect(extra).toHaveAttribute('aria-pressed', 'true');
    const date = within(entry).getByLabelText('Date');
    fireEvent.change(date, { target: { value: '2026-11-15' } });
    expect(date).toHaveValue('2026-11-15');
    await user.click(within(entry).getByRole('button', { name: /Edit amount/ }));
    await user.click(screen.getByRole('button', { name: 'Close keypad' }));
    expect(within(entry).getByRole('button', { name: /Edit amount, currently.*2/ })).toBeInTheDocument();
    expect(date).toHaveValue('2026-11-15');
    await user.click(extra);
    expect(extra).toHaveAttribute('aria-pressed', 'false');
  });

  it('compacts the focused title on a short viewport without losing draft or primary controls', async () => {
    const user = userEvent.setup();
    const height = Object.getOwnPropertyDescriptor(window, 'innerHeight');
    const resize = (value: number) => {
      Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value });
      act(() => window.dispatchEvent(new Event('resize')));
    };
    resize(800);
    try {
      renderPage();
      const title = screen.getByLabelText('Transaction title');
      await user.type(title, 'Lunch');
      // jsdom does not expose a software keyboard; simulate the resized layout.
      resize(400);
      expect(title.closest('form')).toHaveAttribute('data-entry-density', 'focused');
      expect(title).toHaveFocus();
      expect(screen.getByRole('button', { name: /Category: Food/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save expense' })).toBeInTheDocument();
      resize(800);
      expect(title.closest('form')).toHaveAttribute('data-entry-density', 'normal');
      expect(title).toHaveValue('Lunch');
    } finally {
      if (height) Object.defineProperty(window, 'innerHeight', height);
    }
  });

  it('keeps the form when verified saving fails', async () => {
    const user = userEvent.setup();
    const save = vi.fn().mockRejectedValue(new Error('storage unavailable'));
    mockUseApp.mockReturnValue({
      transactions: [], setTransactions: vi.fn(), recurring: [], setRecurring: vi.fn(),
      categories: ['Food'], addCategory: vi.fn(), createManualTransactionVerified: save,
    });
    renderPage();
    await user.type(screen.getByLabelText('Transaction title'), 'Lunch');
    await user.click(screen.getByRole('button', { name: /Edit amount/ }));
    await user.click(screen.getByRole('button', { name: '1' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Amount' }));
    await user.click(screen.getByRole('button', { name: 'Save expense' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save this transaction');
    expect(screen.getByLabelText('Transaction title')).toHaveValue('Lunch');
    expect(save).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Save expense' })).toBeEnabled();
  });

  it('shows explicit recent-category and title shortcuts without changing the amount', async () => {
    const user = userEvent.setup();
    mockUseApp.mockReturnValue({
      transactions: [
        { id: '1', amount: 8, type: 'expense', category: 'Travel', date: '2026-12-01', title: 'Train ticket', description: '', paymentMethod: 'Card' },
        { id: '2', amount: 9, type: 'expense', category: 'Archived', date: '2026-12-02', title: 'Train old', description: '', paymentMethod: 'Card' },
      ],
      setTransactions: vi.fn(), recurring: [], setRecurring: vi.fn(), categories: ['Food', 'Travel'],
      addCategory: vi.fn(), createManualTransactionVerified: vi.fn(),
    });
    renderPage();
    const title = screen.getByLabelText('Transaction title');
    expect(title).toHaveAttribute('placeholder', 'Train ticket');
    expect(title).toHaveValue('');
    expect(screen.queryByRole('listbox', { name: 'Recent titles' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save expense' }));
    expect(title).toHaveValue('');
    expect(title).toHaveAttribute('aria-invalid', 'true');
    expect(mockUseApp().createManualTransactionVerified).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole('group', { name: 'Recent categories' })).getByRole('button', { name: 'Travel' }));
    expect(screen.getByRole('button', { name: /Category: Travel/i })).toBeInTheDocument();
    await user.type(title, 'Tr');
    expect(title).toHaveValue('Tr');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Recent titles' })).not.toBeInTheDocument();
    expect(title).toHaveValue('Tr');
    await user.type(title, 'a');
    const titles = screen.getByRole('listbox', { name: 'Recent titles' });
    expect(within(titles).queryByRole('option', { name: 'Train old' })).not.toBeInTheDocument();
    await user.click(within(titles).getByRole('option', { name: 'Train ticket' }));
    expect(screen.queryByRole('listbox', { name: 'Recent titles' })).not.toBeInTheDocument();
    expect(title).toHaveValue('Train ticket');
    await user.clear(title);
    await user.type(title, 'Tr');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(title).toHaveValue('Train ticket');
    await user.clear(title);
    await user.type(title, 'Tr');
    await user.keyboard('{ArrowRight}');
    expect(title).toHaveValue('Train ticket');
    await user.clear(title);
    await user.type(title, 'Tr');
    await user.tab();
    expect(screen.queryByRole('listbox', { name: 'Recent titles' })).not.toBeInTheDocument();
    expect(title).toHaveValue('Tr');
    expect(screen.getByRole('button', { name: /Category: Travel/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Edit amount, currently.*0.00/ })).toBeInTheDocument();
  });

  it('opens advanced fields when editing meaningful existing values', () => {
    mockUseApp.mockReturnValue({
      transactions: [{
        id: 'tx-1',
        amount: 42,
        type: 'income',
        category: 'Travel',
        date: '2026-07-10T00:00:00.000Z',
        title: 'Refund',
        description: 'Delayed reimbursement',
        paymentMethod: 'Bank Transfer',
        reportingClass: 'reimbursement',
      }],
      setTransactions: vi.fn(),
      createManualTransactionVerified: vi.fn().mockResolvedValue(undefined),
      recurring: [],
      setRecurring: vi.fn(),
      categories: ['Food', 'Travel'],
      addCategory: vi.fn(),
    });

    renderPage('/edit/tx-1');

    expect(screen.getByRole('button', { name: /More options/i })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Mark as extra' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark as refund' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Payment method')).toHaveValue('Bank Transfer');
    expect(screen.getByRole('button', { name: 'Update income' })).toBeInTheDocument();
  });
});
