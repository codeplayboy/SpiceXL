import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BoundedViewCache } from '../view-cache.js';

test('retains a matching page view and evicts only the least recently used view', () => {
  const cache = new BoundedViewCache(2);
  const home = { name: 'home DOM' };
  const tv = { name: 'tv DOM' };
  const movies = { name: 'movies DOM' };

  cache.set('home', 'home:v1', home);
  cache.set('tv', 'tv:v1', tv);
  assert.equal(cache.get('home', 'home:v1'), home);
  cache.set('movies', 'movies:v1', movies);

  assert.equal(cache.get('tv', 'tv:v1'), null, 'least-recently-used view must be evicted');
  assert.equal(cache.get('home', 'home:v1'), home, 'visited page remains available without reconstruction');
  assert.equal(cache.get('movies', 'movies:v1'), movies);
});

test('never restores a cached page when its content signature changed', () => {
  const cache = new BoundedViewCache(2);
  const view = { name: 'tv DOM' };
  cache.set('tv', 'tv:40', view);

  assert.equal(cache.get('tv', 'tv:48'), null);
  assert.equal(cache.size, 0, 'stale DOM is discarded instead of being shown over fresh content');
});

test('can invalidate one retained page without clearing unrelated prepared views', () => {
  const cache = new BoundedViewCache(2);
  cache.set('home', 'home:v1', { name: 'contains unavailable title' });
  cache.set('catalogue:live', 'catalogue:live:v1', { name: 'prepared catalogue' });
  assert.equal(cache.delete('catalogue:live'), true);
  assert.deepEqual(cache.get('home', 'home:v1'), { name: 'contains unavailable title' });
  assert.equal(cache.get('catalogue:live', 'catalogue:live:v1'), null);
});

test('restores a retained view immediately while newer content is reconciled in the background', () => {
  const cache = new BoundedViewCache(2);
  const catalogue = { name: 'already-rendered catalogue DOM' };
  cache.set('catalogue:live', 'catalogue:live:20', catalogue);

  assert.equal(
    cache.get('catalogue:live', 'catalogue:live:28', { allowStale: true }),
    catalogue,
    'a changed catalogue signature must not force the user to rebuild loaded cards before seeing the page'
  );
});

test('exposes cached view signatures so unchanged poster grids skip reconciliation', () => {
  const cache = new BoundedViewCache(2);
  cache.set('catalogue:kids', 'kids:50', { name: 'already-rendered kids DOM' });
  assert.equal(cache.signature('catalogue:kids'), 'kids:50');
  assert.equal(cache.signature('missing'), null);
  assert.equal(cache.get('catalogue:kids', 'kids:51', { allowStale: true }).name, 'already-rendered kids DOM');
  assert.equal(cache.signature('catalogue:kids'), 'kids:50', 'reading a stale view must not rewrite its signature');
});

test('warm Home/catalogue switches preserve the app shell and animate only the small heading', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(source, /function renderCachedSectionTransition\(\)[\s\S]*?currentMain\.replaceWith\(nextMain\)/,
    'Warm section changes should swap only the main view, preserving header and navigation DOM.');
  assert.match(source, /function catalogueCardsMatch\([\s\S]*?dataset\.cardKey===`movies:/,
    'Unchanged cached poster nodes should bypass expensive card reconciliation.');
  assert.match(source, /function animateSectionEntrance\([\s\S]*?prefers-reduced-motion: reduce[\s\S]*?duration:135/,
    'The entrance effect should be short, limited to a small heading, and disabled for reduced motion.');
  assert.match(source, /function viewSignature\([\s\S]*?state\.discoveryHasMore\[mode\]/,
    'Feed exhaustion changes must invalidate stale cached pagination controls.');
  assert.match(source, /function captureHomeRailPositions\([\s\S]*?homeRailScrollPositions\.set/,
    'Home horizontal rail positions must survive section navigation.');
  assert.doesNotMatch(source, /state\.scrollPositions\[activeViewKey\]=window\.scrollY;viewCache\.clear\(\);activeViewKey=''/,
    'A background provider verdict must not destroy all retained prepared views.');
  const open = source.match(/async function openCatalogue\(mode\)\{([^}]+)\}/)?.[1] || '';
  assert.doesNotMatch(open, /pinCatalogueItems\(mode\)/,
    'Tab taps should not synchronously merge and persist duplicate catalogue arrays before switching views.');
});
