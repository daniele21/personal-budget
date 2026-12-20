import { expect, test } from '@playwright/test';
import { E2E_ARCHIVE_PASSPHRASE } from './fixtures/portableWorkspace';
import {
  continueToRestore,
  exportEncryptedArchive,
  openArchiveImport,
  readCanonicalWorkspace,
  restoreIntoEmptyWorkspace,
  seedPortableWorkspace,
  tamperArchive,
  verifyArchiveImport,
  wipeLocalDataThroughUi,
} from './support/portableArchive';

test.describe('Aura portable archive recovery', () => {
  test.beforeEach(async ({ page }) => {
    await seedPortableWorkspace(page);
  });

  test('authenticates with the synthetic non-admin E2E user @cross-browser @mobile', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByRole('link', { name: 'Profile' })).toBeVisible();
    await expect(page.getByRole('button', { name: /sign in/i })).toHaveCount(0);
    await page.getByRole('link', { name: 'Profile' }).click();
    await expect(page.getByRole('img', { name: 'Aura E2E Test User' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Admin Panel' })).toHaveCount(0);
  });

  test('exports a verified encrypted archive through the browser download flow @cross-browser', async ({ page }) => {
    const archive = await exportEncryptedArchive(page);

    expect(archive.name).toMatch(/\.aura$/);
    expect(archive.buffer.subarray(0, 8).toString('utf8')).toBe('AURAARC1');
    expect(archive.buffer.byteLength).toBeGreaterThan(1_000);
  });

  test('restores the exact workspace after export and local-data deletion @cross-browser @mobile', async ({ page }) => {
    const before = await readCanonicalWorkspace(page);
    const archive = await exportEncryptedArchive(page);

    await wipeLocalDataThroughUi(page);
    await openArchiveImport(page, archive);
    await verifyArchiveImport(page);
    await continueToRestore(page);
    await restoreIntoEmptyWorkspace(page);

    await expect.poll(() => readCanonicalWorkspace(page)).toEqual(before);
  });

  test('rejects a wrong passphrase without changing current data @cross-browser', async ({ page }) => {
    const before = await readCanonicalWorkspace(page);
    const archive = await exportEncryptedArchive(page);

    await openArchiveImport(page, archive);
    await verifyArchiveImport(page, 'wrong-passphrase-2026');

    const dialog = page.getByRole('dialog', { name: 'Import Aura archive' });
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Continue to replace data' })).toHaveCount(0);
    expect(await readCanonicalWorkspace(page)).toEqual(before);
  });

  test('rejects a tampered archive without changing current data @cross-browser', async ({ page }) => {
    const before = await readCanonicalWorkspace(page);
    const archive = tamperArchive(await exportEncryptedArchive(page));

    await openArchiveImport(page, archive);
    await verifyArchiveImport(page);

    const dialog = page.getByRole('dialog', { name: 'Import Aura archive' });
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Continue to replace data' })).toHaveCount(0);
    expect(await readCanonicalWorkspace(page)).toEqual(before);
  });

  test('downloads a safety copy before replacing a non-empty workspace @cross-browser', async ({ page, browser }, testInfo) => {
    const lifecycle = {
      pageCrash: false,
      pageClosed: false,
      contextClosed: false,
      browserDisconnected: false,
      pageErrors: 0,
    };
    const context = page.context();
    const onCrash = () => { lifecycle.pageCrash = true; };
    const onClose = () => { lifecycle.pageClosed = true; };
    const onContextClose = () => { lifecycle.contextClosed = true; };
    const onDisconnected = () => { lifecycle.browserDisconnected = true; };
    const onPageError = () => { lifecycle.pageErrors += 1; };
    page.on('crash', onCrash);
    page.on('close', onClose);
    context.on('close', onContextClose);
    browser.on('disconnected', onDisconnected);
    page.on('pageerror', onPageError);

    let stage = 'initial workspace';
    const startedAt = Date.now();
    const stages: Array<{ name: string; elapsedMs: number }> = [];
    const mark = (name: string) => {
      stage = name;
      stages.push({ name, elapsedMs: Date.now() - startedAt });
    };
    let failed = false;
    try {
      const original = await readCanonicalWorkspace(page);
      mark('export verified archive');
      const archive = await exportEncryptedArchive(page);

      mark('modify current workspace');
      await page.evaluate(() => {
        const transactions = JSON.parse(window.localStorage.getItem('aura_transactions') ?? '[]');
        const transaction = transactions.find(({ id }: { id: string }) => id === 'e2e-tx-receipt');
        if (!transaction) throw new Error('The portable archive fixture transaction is missing.');
        transaction.title = 'Workspace changed after export';
        window.localStorage.setItem('aura_transactions', JSON.stringify(transactions));
      });
      mark('reload modified workspace');
      await page.reload();
      expect((await readCanonicalWorkspace(page)).data.transactions
        .find(({ id }) => id === 'e2e-tx-receipt')?.title)
        .toBe('Workspace changed after export');

      mark('open import');
      await openArchiveImport(page, archive);
      mark('verify encrypted archive');
      await verifyArchiveImport(page);
      mark('continue to replacement confirmation');
      await continueToRestore(page);

      mark('check safety copy confirmation');
      const dialog = page.getByRole('dialog', { name: 'Replace current Aura data' });
      await expect(dialog.getByText('Safety copy required')).toBeVisible();
      await expect(dialog.getByLabel('Safety-copy passphrase')).toHaveValue(E2E_ARCHIVE_PASSPHRASE);
      await dialog.getByLabel(/I understand that current Aura data/).check();

      mark('download safety copy and replace');
      const safetyDownload = page.waitForEvent('download');
      const reloaded = page.waitForEvent('load');
      await dialog.getByRole('button', { name: 'Download safety copy and replace data' }).click();
      expect((await safetyDownload).suggestedFilename()).toMatch(/\.aura$/);
      await reloaded;

      mark('verify restored workspace');
      await expect.poll(() => readCanonicalWorkspace(page)).toEqual(original);
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      if (failed) {
        // Only fixed stage names, elapsed times and lifecycle flags: never
        // archive data, credentials, URLs, DOM text or exception messages.
        console.error('[portable-archive-e2e] ' + JSON.stringify({
          project: testInfo.project.name,
          stage,
          elapsedMs: Date.now() - startedAt,
          stages,
          ...lifecycle,
          pageIsClosed: page.isClosed(),
          browserIsConnected: browser.isConnected(),
        }));
      }
      page.off('crash', onCrash);
      page.off('close', onClose);
      context.off('close', onContextClose);
      browser.off('disconnected', onDisconnected);
      page.off('pageerror', onPageError);
    }
  });
});
