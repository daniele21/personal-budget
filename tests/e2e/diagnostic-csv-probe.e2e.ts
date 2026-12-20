import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { seedImportWorkspace, syntheticTransaction } from './support/transactionImport';

const unsafe = syntheticTransaction('safe-export', {
  title: '=SUM(1,1)',
  description: '@HYPERLINK("https://invalid.example")',
});

for (const fixture of ['legacy', 'seed-before-start'] as const) {
  for (const delay of [0, 1000]) {
    test(`CSV diagnostic: fixture=${fixture}, revoke-delay=${delay}`, async ({ page }) => {
      page.on('console', (message) => {
        if (message.text().startsWith('[AURA_CSV_PROBE]')) console.log(message.text());
      });
      await page.addInitScript(({ delay }) => {
        const emit = (event: string, values: object = {}) => console.log('[AURA_CSV_PROBE]' + JSON.stringify({
          event, at: performance.now(), route: location.pathname, ...values,
        }));
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
          if (this === localStorage && key === 'aura_transactions') {
            try { emit('ledger-write', { count: JSON.parse(value).length }); } catch { emit('ledger-write-unparseable'); }
          }
          return setItem.call(this, key, value);
        };
        const create = URL.createObjectURL.bind(URL);
        const revoke = URL.revokeObjectURL.bind(URL);
        const csvUrls = new Set<string>();
        URL.createObjectURL = (object) => {
          const url = create(object);
          if (object instanceof Blob && object.type.startsWith('text/csv')) {
            csvUrls.add(url);
            emit('csv-blob-created', { bytes: object.size });
          }
          return url;
        };
        URL.revokeObjectURL = (url) => {
          if (!csvUrls.has(url)) { revoke(url); return; }
          emit('csv-revoke-requested');
          const finish = () => { csvUrls.delete(url); emit('csv-revoke-executed'); revoke(url); };
          if (delay) window.setTimeout(finish, delay); else finish();
        };
      }, { delay });
      await seedImportWorkspace(page, fixture === 'seed-before-start' ? [unsafe] : []);
      if (fixture === 'legacy') {
        await page.goto('/');
        await page.evaluate((transaction) => localStorage.setItem('aura_transactions', JSON.stringify([transaction])), unsafe);
      }
      await page.goto('/data');
      const button = page.getByRole('button', { name: 'Export transactions CSV' });
      await expect(button).toBeVisible();
      const before = await page.evaluate(() => {
        const items = JSON.parse(localStorage.getItem('aura_transactions') ?? '[]');
        return { count: items.length, fixturePresent: items.some((item: { id: string }) => item.id === 'safe-export') };
      });
      console.log('[AURA_CSV_PROBE]', fixture, delay, 'before-export', JSON.stringify(before));
      const promise = page.waitForEvent('download');
      await button.click();
      const download = await promise;
      const failure = await download.failure();
      console.log('[AURA_CSV_PROBE]', fixture, delay, 'download-failure', failure);
      expect(failure).toBeNull();
      const path = await download.path();
      if (!path) throw new Error('No download path');
      const file = await readFile(path);
      const stream = await download.createReadStream();
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      const streamed = Buffer.concat(chunks);
      console.log('[AURA_CSV_PROBE]', fixture, delay, 'file-bytes', file.length, 'stream-bytes', streamed.length);
      expect(streamed.equals(file)).toBe(true);
      expect(file.toString('utf8')).toContain("'=SUM(1,1)");
      expect(file.toString('utf8')).toContain("'@HYPERLINK");
    });
  }
}
