import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

test('SyncFlow Hub renders and responds to navigation', async (t) => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.httpServer.close());
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } });
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const response = await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' });
  assert.equal(response.status(), 200);
  await page.locator('body').getByText('NordicCraft', { exact: false }).first().waitFor();
  await page.getByRole('button', { name: 'Очередь и Redis' }).first().click();
  await page.getByText(/очередь|queue/i).last().waitFor();
  assert.deepEqual(errors, []);
});
