import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { seedImportWorkspace, syntheticTransaction } from './support/transactionImport';

const fixture = [
  syntheticTransaction('quick-entry-groceries', { title: 'Supermarket weekly', category: 'Groceries' }),
  syntheticTransaction('quick-entry-travel', { title: 'Train ticket', category: 'Travel' }),
  syntheticTransaction('quick-entry-food', { title: 'Lunch', category: 'Food' }),
];

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(name + '.png');
  await page.screenshot({ path, animations: 'disabled', fullPage: false, scale: 'css' });
  await info.attach(name, { path, contentType: 'image/png' });
}

async function expectNoOverflow(page: Page) {
  const width = page.viewportSize()!.width;
  await expect.poll(() => page.evaluate(expected => {
    const root = document.documentElement;
    return window.innerWidth <= expected + 1 && root.scrollWidth <= root.clientWidth + 1;
  }, width)).toBe(true);
}

async function expectFooterAtBottom(page: Page) {
  await expect.poll(() => page.locator('[data-entry-footer]').evaluate(element => {
    const r = element.getBoundingClientRect();
    const viewport = window.visualViewport;
    const bottom = (viewport?.height ?? window.innerHeight) + (viewport?.offsetTop ?? 0);
    return Math.abs(r.bottom - bottom) <= 3;
  })).toBe(true);
}

async function prepare(page: Page, width: number, dark = false) {
  await page.setViewportSize({ width, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: dark ? 'dark' : 'light' });
  await seedImportWorkspace(page, fixture, dark);
  await page.goto('/add');
  await expect(page.getByLabel('Transaction title')).toBeVisible();
  await expect(page.locator('form[data-entry-density]')).toHaveAttribute('data-entry-density', 'normal');
  await expect(page.locator('form[data-entry-density]').locator('..')).toHaveCSS('opacity', '1');
  await expectNoOverflow(page);
  await expectFooterAtBottom(page);
}

test.describe('Adaptive Quick Entry visual evidence (synthetic data)', () => {
  for (const width of [360, 390, 430]) {
    test(`captures real rendered entry at ${width}px`, async ({ page }, info) => {
      await prepare(page, width);
      await capture(page, info, `01-empty-${width}`);
      const amount = page.getByRole('button', { name: /Edit amount, currently/ });
      await amount.click();
      const keypad = page.getByRole('dialog', { name: 'Enter amount' });
      await expect(keypad).toBeVisible();
      for (const key of ['2', '4', 'Decimal point', '5', '0']) {
        await keypad.getByRole('button', { name: key, exact: true }).click();
      }
      await capture(page, info, `02-keypad-${width}`);
      await keypad.getByRole('button', { name: 'Confirm Amount' }).click();
      await expect(amount).toHaveAccessibleName(/24\.50/);
      const title = page.getByLabel('Transaction title');
      const categoryControl = page.getByRole('button', { name: /Category: / });
      const categoryTop = (await categoryControl.boundingBox())!.y;
      await title.fill('Su');
      const list = page.getByRole('listbox', { name: 'Recent titles' });
      await expect(list).toBeVisible();
      await expect(page.locator('[data-title-ghost]')).toBeVisible();
      await expect(title).toHaveValue('Su');
      await expect.poll(async () => Math.abs((await categoryControl.boundingBox())!.y - categoryTop)).toBeLessThan(2);
      if (width === 390) await capture(page, info, '12-title-overlay-390');
      await title.press('Escape');
      await expect(list).toBeHidden();
      await expect(page.locator('[data-title-ghost]')).toHaveCount(0);
      await title.fill('Supermarket');
      await title.press('Enter');
      await expect(list).toBeHidden();
      await page.getByRole('button', { name: 'Groceries', exact: true }).click();
      await expect(page.getByRole('button', { name: /Category: Groceries/ })).toBeVisible();
      await capture(page, info, `03-ready-${width}`);
      const extra = page.getByRole('button', { name: 'Mark as extra' });
      await extra.click();
      await expect(extra).toHaveAttribute('aria-pressed', 'true');
      await capture(page, info, `04-extra-${width}`);
      await expectNoOverflow(page);
      if (width === 390) {
        const save = page.getByRole('button', { name: 'Save expense' });
        await title.fill('Su');
        await page.setViewportSize({ width, height: 420 });
        await expect(title).toBeFocused();
        await expect(page.locator('form[data-entry-density]')).toHaveAttribute('data-entry-density', 'focused');
        await expectFooterAtBottom(page);
        const suggestion = page.getByRole('option', { name: 'Supermarket weekly', exact: true });
        await expect(suggestion).toBeInViewport({ ratio: 1 });
        await expect(title).toBeInViewport({ ratio: 1 });
        await expect(save).toBeInViewport({ ratio: 1 });
        await expect.poll(() => suggestion.evaluate(element => {
          const r = element.getBoundingClientRect();
          const footer = document.querySelector('[data-entry-footer]')!.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return r.bottom <= footer.top && !!hit && element.contains(hit);
        })).toBe(true);
        await capture(page, info, '05-short-viewport-simulated-keyboard-390');
        await expect(title).toHaveValue('Su');
        await suggestion.click();
        await expect(title).toHaveValue('Supermarket weekly');
        await page.setViewportSize({ width, height: 844 });
        await title.press('Enter');
        await expectFooterAtBottom(page);
        await expect(page.locator('form[data-entry-density]')).toHaveAttribute('data-entry-density', 'normal');
        await expect(amount).toHaveAccessibleName(/24\.50/);
        await expect(extra).toHaveAttribute('aria-pressed', 'true');
        await page.getByRole('button', { name: /More options/ }).click();
        await expect(page.getByLabel('Payment method')).toBeVisible();
        await capture(page, info, '06-more-options-390');
      }
    });
  }

  test('keeps the normal form and action within 320px', async ({ page }, info) => {
    await prepare(page, 320);
    await expect(page.getByRole('button', { name: 'Save expense' })).toBeInViewport({ ratio: 1 });
    await page.getByRole('button', { name: 'Income', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Mark as refund' })).toBeVisible();
    await expectNoOverflow(page);
    await expect.poll(() => page.locator('[data-entry-amount-digits]').evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const rects = Array.from(range.getClientRects());
      const amountBounds = element.closest('button')!.getBoundingClientRect();
      return rects.length === 1 && rects[0].right <= amountBounds.right + 1;
    })).toBe(true);
    await capture(page, info, '11-income-320');
  });

  test('accepts a contextual title by touch without filling unrelated fields @mobile', async ({ page }, info) => {
    await prepare(page, 390);
    const title = page.getByLabel('Transaction title');
    await expect(title).toHaveValue('');
    await expect(page.getByRole('listbox', { name: 'Recent titles' })).toHaveCount(0);
    const category = page.getByRole('button', { name: /Category: / });
    const categoryBefore = await category.getAttribute('aria-label');
    await title.fill('Su');
    const option = page.getByRole('option', { name: 'Supermarket weekly', exact: true });
    await expect(option).toBeVisible();
    if (info.project.name.startsWith('mobile')) await option.tap();
    else await option.click();
    await expect(title).toHaveValue('Supermarket weekly');
    await expect(page.getByRole('listbox', { name: 'Recent titles' })).toHaveCount(0);
    await expect(category).toHaveAttribute('aria-label', categoryBefore!);
    await expect(page.getByRole('button', { name: /Edit amount, currently.*0.00/ })).toBeVisible();
  });

  test('captures dark mode and both income treatment choices at 390px', async ({ page }, info) => {
    await prepare(page, 390, true);
    await expect(page.locator('html')).toHaveClass(/dark/);
    await capture(page, info, '07-dark-expense-390');
    await page.getByRole('button', { name: 'Income', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Mark as extra' })).toBeVisible();
    const refund = page.getByRole('button', { name: 'Mark as refund' });
    await refund.click();
    await expect(refund).toHaveAttribute('aria-pressed', 'true');
    await expectNoOverflow(page);
    await capture(page, info, '08-dark-income-refund-390');
  });

  for (const { width, dark } of [{ width: 320, dark: false }, { width: 390, dark: false }, { width: 390, dark: true }, { width: 430, dark: false }]) {
    test(`captures detected payment review at ${width}px (${dark ? 'dark' : 'light'})${width === 390 && !dark ? ' @mobile' : ''}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 760 });
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: dark ? 'dark' : 'light' });
      await seedImportWorkspace(page, fixture, dark);
      await page.goto('/payment-detection');
      await page.getByRole('button', { name: /Review Supermercato Verde for/ }).click();
      const review = page.getByRole('dialog', { name: 'Add transaction' });
      await expect(review).toBeVisible();
      await expect(review.getByRole('textbox', { name: 'Transaction title' })).toHaveValue('Supermercato Verde');
      await expect(review.getByRole('button', { name: 'Income', exact: true })).toHaveCount(0);
      await expect(review.getByText('Expense', { exact: true })).toBeVisible();
      await expect(review.getByRole('button', { name: /More options/ })).toHaveAttribute('aria-expanded', 'false');
      await expect(review.getByRole('button', { name: 'Review the detected details' })).toHaveAttribute('aria-expanded', 'false');
      await expect(review.getByRole('button', { name: /Category: / })).toBeInViewport({ ratio: 1 });
      await expect(review.getByRole('button', { name: 'Save transaction' })).toBeInViewport({ ratio: 1 });
      await expectNoOverflow(page);
      await expect(review.locator('form[data-entry-density]').locator('..')).toHaveCSS('opacity', '1');
      const amount = review.getByRole('region', { name: 'Expense amount entry' });
      await expect(amount).toHaveClass(/aura-detected-amount/);
      await expect.poll(async () => (await amount.boundingBox())!.height).toBeLessThan(160);
      await expect(review.getByRole('button', { name: 'Ignore detected payment' })).toBeInViewport({ ratio: 1 });
      if (dark) await expect(page.locator('html')).toHaveClass(/dark/);
      await capture(page, info, `09-detected-review-${width}-${dark ? 'dark' : 'light'}`);
      const more = review.getByRole('button', { name: /More options/ });
      await more.click();
      await expect(review.getByLabel('Payment method')).toBeVisible();
      await capture(page, info, `10-detected-options-${width}-${dark ? 'dark' : 'light'}`);
      await review.getByRole('button', { name: 'Close detected transaction review' }).click();
      await expect(review).toBeHidden();
      await page.reload();
      await page.getByRole('button', { name: /Review Supermercato Verde for/ }).click();
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      await more.click();
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await review.getByRole('button', { name: 'Close detected transaction review' }).click();
    });
  }
});

test('remembers compact Home and entry sections across reloads @mobile', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seedImportWorkspace(page, [
    syntheticTransaction('home-budget', { date: new Date().toISOString(), amount: 150, category: 'Food' }),
  ], false, { budgets: [{ category: 'Food', limit: 100, spent: 0, currency: 'EUR' }], monthlyBudget: 300 });
  await page.goto('/');
  const budget = page.getByRole('button', { name: /Budgets to watch/ });
  await expect(budget).toHaveAttribute('aria-expanded', 'true');
  await expect(budget).toContainText('€50.00');
  await capture(page, info, 'home-expanded');
  await budget.click();
  await expect(budget).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(budget).toHaveAttribute('aria-expanded', 'false');
  await expect(budget).toContainText('over budget');
  await expectNoOverflow(page);
  await capture(page, info, 'home-collapsed');
  await page.goto('/add');
  const more = page.getByRole('button', { name: /More options/ });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await page.reload();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByLabel('Payment method')).toBeVisible();
  await more.click();
  await page.reload();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await page.goto('/');
  await expect(budget).toHaveAttribute('aria-expanded', 'false');
});
