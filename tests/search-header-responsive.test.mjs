import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

test('Search keeps the brand, search, bookmark and history controls inside narrow mobile headers', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 760 }, isMobile: true, deviceScaleFactor: 2 });
    await page.setContent(`<!doctype html><html class="is-android"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body>
      <div class="app-shell"><header class="topbar"><button class="brand"><span class="brand-symbol">✦</span><span class="brand-name">Spice <i>XL</i></span></button><nav class="nav"></nav><div class="topbar-actions"><button class="header-search-button">Search</button><button class="quick-nav-button">Bookmark</button><button class="quick-nav-button">History</button></div></header><main class="search-page"><label class="search-page-field"><input id="search" placeholder="Search movies, TV series, anime…"></label></main></div></body></html>`);
    for (const width of [280, 320, 360, 393]) {
      await page.setViewportSize({ width, height: 760 });
      const layout = await page.evaluate(() => {
        const rect = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { left:r.left, right:r.right, width:r.width }; };
        return {
          viewport: innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          brand: rect('.brand'),
          brandWordmarkDisplay: getComputedStyle(document.querySelector('.brand-name')).display,
          actions: [...document.querySelectorAll('.topbar-actions button')].map(button => { const r=button.getBoundingClientRect(); return { left:r.left,right:r.right,width:r.width }; }),
        };
      });
      assert.ok(layout.scrollWidth <= width, `horizontal overflow at ${width}px: ${JSON.stringify(layout)}`);
      assert.ok(layout.brand.left >= 0 && layout.brand.right <= width, `brand escaped at ${width}px: ${JSON.stringify(layout)}`);
      assert.notEqual(layout.brandWordmarkDisplay, 'none', `the SpiceXL wordmark disappeared at ${width}px`);
      assert.equal(layout.actions.length, 3);
      assert.ok(layout.actions.every(button => button.left >= 0 && button.right <= width), `header actions escaped at ${width}px: ${JSON.stringify(layout)}`);
      assert.ok(layout.actions[0].right <= layout.actions[1].left && layout.actions[1].right <= layout.actions[2].left, `header buttons overlap at ${width}px`);
    }
    await page.locator('#search').focus();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true,
      'focusing the Search field must not create horizontal page scrolling');
  } finally {
    await browser.close();
  }
});
