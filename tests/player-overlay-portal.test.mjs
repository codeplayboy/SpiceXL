import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { PlayerMenuPortal } from '../player-overlay.js';

test('player settings portal stays above the later About card and restores its original place on close', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 393, height: 873 }, isMobile: true });
    await page.setContent(`<!doctype html><html class="is-android"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body>
      <div id="app"><div class="app-shell"><main class="watch"><div class="watch-frame"><div class="video-shell"><div class="player-popover"><button id="settings-trigger">Settings</button><div id="settings-menu" class="player-menu"><button id="server-choice">Select server</button></div></div></div><section class="movie-info">About the film content</section></div></main></div></div>
    </body></html>`);
    await page.addScriptTag({ content: `window.portal = new (${PlayerMenuPortal.toString()})(document);` });
    await page.evaluate(() => window.portal.open(document.querySelector('#settings-menu')));
    const state = await page.evaluate(() => {
      const menu = document.querySelector('#settings-menu');
      const item = document.querySelector('#server-choice');
      const rect = item.getBoundingClientRect();
      return {
        menuIsPortaled: menu.parentElement.classList.contains('player-menu-portal'),
        hitTarget: document.elementFromPoint(rect.x + 8, rect.y + 8)?.id,
        menuBottom: menu.getBoundingClientRect().bottom,
        viewportHeight: innerHeight,
        aboutInert: document.querySelector('.player-menu-backdrop')?.getAttribute('aria-label')
      };
    });
    assert.equal(state.menuIsPortaled, true);
    assert.equal(state.hitTarget, 'server-choice', JSON.stringify(state));
    assert.ok(state.menuBottom <= state.viewportHeight, JSON.stringify(state));
    assert.equal(state.aboutInert, 'Close player menu');
    await page.evaluate(() => window.portal.close());
    assert.equal(await page.evaluate(() => document.querySelector('#settings-menu').parentElement.classList.contains('player-popover')), true);
  } finally {
    await browser.close();
  }
});
