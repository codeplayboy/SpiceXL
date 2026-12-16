import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

test('typing and asynchronous search updates keep the same focused input and current results', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 1 });
    const requests = [];
    await page.route('**/api/search**', async route => {
      const query = new URL(route.request().url()).searchParams.get('q') || '';
      requests.push(query);
      await new Promise(resolve => setTimeout(resolve, query === 'First title' ? 700 : 80));
      try {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ results: [{ id: query.toLowerCase().replaceAll(' ', '-'), title: `Result: ${query}`, type: 'movie', year: '2026', poster: '', backdrop: '', overview: 'Test result' }], total_pages: 1 })
        });
      } catch { /* A newer query is expected to abort this route. */ }
    });
    await page.goto('http://localhost:4178/?desktop-catalogue-fixed=1', { waitUntil: 'domcontentloaded' });
    await page.locator('[data-open-search]').click();
    const input = page.locator('#search');
    await input.waitFor();
    const originalNode = await input.elementHandle();
    await input.pressSequentially('First title', { delay: 35 });
    assert.equal(await originalNode.evaluate(node => node === document.querySelector('#search')), true,
      'typing must not replace the Search input DOM node');
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('#search')), true,
      'the active Search input must retain focus while typing');
    await page.waitForRequest(request => request.url().includes('/api/search?') && request.url().includes('First%20title'), { timeout: 5000 });
    await input.fill('Second title');
    await page.getByText('Result: Second title').waitFor({ timeout: 5000 });
    assert.equal(await input.inputValue(), 'Second title');
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('#search')), true,
      'the active Search input must retain focus after results update');
    await page.waitForTimeout(800);
    assert.equal(await page.getByText('Result: Second title').count(), 1,
      `a late response for an older query must not replace the current results; visible query=${await input.inputValue()}, results=${await page.locator('.search-content').innerText()}, requests=${JSON.stringify(requests)}`);
    assert.equal(await page.getByText('Result: First title').count(), 0);
    await input.fill('Third title');
    await page.getByText('Result: Second title').waitFor({ timeout: 1000 });
    await page.getByText('Result: Third title').waitFor({ timeout: 5000 });
    assert.ok(requests.includes('First title') && requests.includes('Second title') && requests.includes('Third title'));
  } finally {
    await browser.close();
  }
});
