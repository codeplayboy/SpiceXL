import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Android keeps prepared cards in the published DOM without changing poster assets', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /html\.is-android \.home-reference \.rail > \.card\s*\{\s*content-visibility:visible;\s*contain-intrinsic-size:auto;/,
    'Prepared Home cards must remain renderable while scrolling.');
  assert.match(css, /html\.is-android \.catalogue-grid > \.card\s*\{\s*content-visibility:visible;\s*contain-intrinsic-size:auto;/,
    'Prepared catalogue cards must retain stable rendering.');
  assert.match(css, /\.home-reference > \.section:not\(\.home-resume-shelf\)\s*\{\s*contain-intrinsic-size:auto 320px;/,
    'Deferred Home shelves should reserve the reduced poster-and-heading height.');
  assert.match(css, /grid-auto-columns:46%;/,
    'Mobile catalogue rail cards should be slightly wider while retaining poster aspect ratio.');
  assert.match(css, /\.poster img\s*\{[^}]*object-fit:cover/s,
    'Poster image quality and framing must remain unchanged.');
});
