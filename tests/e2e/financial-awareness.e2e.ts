import { expect, test } from '@playwright/test';
import { seedImportWorkspace, syntheticTransaction } from './support/transactionImport';

test.describe('Financial Awareness journeys', () => {
  test('filters history and confirms only matching uncategorized entries @cross-browser @mobile', async ({ page }) => {
    if (test.info().project.name.startsWith('mobile')) await page.setViewportSize({ width: 320, height: 740 });
    const date = new Date().toISOString();
    await seedImportWorkspace(page, [
      syntheticTransaction('history-known', { date, title: 'Cafe Roma', category: 'Food', amount: 10 }),
      syntheticTransaction('review-one', { date, title: 'Café Roma', category: 'Uncategorized', amount: 25, paymentMethod: 'Cash' }),
      syntheticTransaction('review-two', { date, title: 'Cafe Roma', category: 'Uncategorized', amount: 55, paymentMethod: 'Bank Transfer' }),
      syntheticTransaction('unmatched', { date, title: 'Unknown shop', category: 'Uncategorized', amount: 20 }),
    ]);
    await page.goto('/history');
    await page.getByRole('button', { name: 'Review all' }).click();
    // Regression: the Reset control previously expanded mobile layout from
    // 320 to 402 CSS px before the sheet was even opened.
    const expectNoHorizontalOverflow = async () => {
      const expectedWidth = page.viewportSize()!.width;
      await expect.poll(() => page.evaluate(width => {
        const root = document.documentElement;
        return window.innerWidth <= width + 1 && root.scrollWidth <= root.clientWidth + 1;
      }, expectedWidth)).toBe(true);
    };
    await expectNoHorizontalOverflow();
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    const filters = page.getByRole('dialog', { name: 'Filters' });
    await filters.getByLabel('Minimum amount (€)').fill('20');
    await filters.getByLabel('Maximum amount (€)').fill('30');
    await filters.getByLabel('Payment method').selectOption('Cash');
    await expectNoHorizontalOverflow();
    const done = filters.getByRole('button', { name: 'Done', exact: true });
    await expect(done).toBeInViewport({ ratio: 1 });
    await expect.poll(() => done.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return hit !== null && element.contains(hit);
    })).toBe(true);
    await done.click();
    await expect(filters).not.toBeVisible();
    const review = page.getByRole('region', { name: 'Category review' });
    await expect(review.getByText('Café Roma · 1 entry')).toBeVisible();
    await review.getByRole('button', { name: 'Confirm Food for Café Roma' }).click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aura_transactions') ?? '[]')
      .map((tx: { id: string; category: string }) => [tx.id, tx.category]).sort())).toEqual([
      ['history-known', 'Food'], ['review-one', 'Food'], ['review-two', 'Uncategorized'], ['unmatched', 'Uncategorized'],
    ]);
    await page.reload();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aura_transactions') ?? '[]')
      .find((tx: { id: string }) => tx.id === 'review-one')?.category)).toBe('Food');
  });

  test('presents weekly spending, planned costs and operational budget @cross-browser', async ({ page }) => {
    const today = new Date();
    const year = today.getFullYear(), month = today.getMonth();
    const first = new Date(Date.UTC(year, month, 1)).toISOString();
    const end = new Date(Date.UTC(year, month + 1, 0)).toISOString();
    await seedImportWorkspace(page, [
      syntheticTransaction('food', { date: today.toISOString(), amount: 80, category: 'Food' }),
      syntheticTransaction('refund', { date: today.toISOString(), amount: 20, type: 'income', reportingClass: 'reimbursement', category: 'Food' }),
    ], true, {
      budgets: [{ category: 'Food', limit: 100, spent: 0, currency: '€' }],
      monthlyBudget: 500,
      recurring: [{ id: 'plan', name: 'Rent', category: 'Travel', type: 'expense', amount: 50,
        frequency: 'monthly', dayOfMonth: 1, startDate: first, endDate: end }],
    });
    await page.goto('/reports');
    await expect(page.getByRole('region', { name: 'This week', exact: true })).toBeVisible();
    await page.goto('/planning/recurring');
    const costs = page.getByRole('region', { name: 'Recurring costs' });
    await expect(costs).toBeVisible();
    await expect(costs.getByText('12 months planned')).toBeVisible();
    await page.goto('/budgets');
    await expect(page.getByText('€40.00 left', { exact: true })).toBeVisible();
    await expect(page.getByText(/per day of remaining limit|\/ day of remaining limit/)).toBeVisible();
  });
});
