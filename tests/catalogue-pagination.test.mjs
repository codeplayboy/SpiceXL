import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { catalogueAppendCandidates, catalogueBatchRange, orderLiveCatalogue, sortContent } from '../catalogue-pagination.js';

test('an incomplete first catalogue page fills to 50 using the actual loaded count', () => {
  assert.deepEqual(catalogueBatchRange(18, 50), { start: 18, target: 50, missing: 32 });
});

test('a completed first page reveals exactly the next 50 titles', () => {
  assert.deepEqual(catalogueBatchRange(50, 50), { start: 50, target: 100, missing: 50 });
  assert.deepEqual(catalogueBatchRange(68, 50), { start: 50, target: 100, missing: 32 });
  assert.deepEqual(catalogueBatchRange(118, 100), { start: 100, target: 150, missing: 32 });
});

test('Show More skips titles already visible when a refreshed catalogue order shifts existing series', () => {
  const visible = new Set(['movies:tv:old-a', 'movies:tv:old-b', 'movies:tv:old-c']);
  const reordered = [
    { id: 'new-a', title: 'New A', type: 'tv' },
    { id: 'old-a', title: 'Old A', type: 'tv' },
    { id: 'new-b', title: 'New B', type: 'tv' },
    { id: 'old-b', title: 'Old B', type: 'tv' },
    { id: 'old-c', title: 'Old C', type: 'tv' },
    { id: 'new-c', title: 'New C', type: 'tv' }
  ];

  assert.deepEqual(catalogueAppendCandidates(reordered, visible, 3).map(item => item.id), ['new-a', 'new-b', 'new-c'],
    'the next page must append only IDs not already on screen, regardless of refreshed array positions');
});

test('live movies keep every release in one newest-first order', () => {
  const items = [
    { id: 'older-b', title: 'Older B', year: '2024' },
    { id: 'newer-2026', title: 'Newer', year: '2026', release_date: '2026-10-20' },
    { id: 'older-a', title: 'Older A', year: '2025' },
    { id: 'older-c', title: 'Older C', year: '2024' },
    { id: 'older-d', title: 'Older D', year: '2025' },
    { id: 'older-e', title: 'Older E', year: '2024' },
    { id: 'older-f', title: 'Older F', year: '2025' },
    { id: 'older-g', title: 'Older G', year: '2024' },
    { id: 'older-h', title: 'Older H', year: '2025' },
    { id: 'older-i', title: 'Older I', year: '2024' },
    { id: 'older-j', title: 'Older J', year: '2025' },
    { id: 'older-k', title: 'Older K', year: '2024' },
    { id: 'older-l', title: 'Older L', year: '2025' },
    { id: 'older-m', title: 'Older M', year: '2024' },
    { id: 'older-n', title: 'Older N', year: '2025' },
    { id: 'older-o', title: 'Older O', year: '2024' },
    { id: 'older-p', title: 'Older P', year: '2025' },
    { id: 'older-q', title: 'Older Q', year: '2024' },
    { id: 'older-r', title: 'Older R', year: '2025' },
    { id: 'older-s', title: 'Older S', year: '2024' },
    { id: 'older-t', title: 'Older T', year: '2025' },
    { id: 'older-u', title: 'Older U', year: '2024' },
    { id: 'older-v', title: 'Older V', year: '2025' },
    { id: 'older-w', title: 'Older W', year: '2024' },
    { id: 'older-x', title: 'Older X', year: '2025' },
    { id: 'older-y', title: 'Older Y', year: '2024' },
    { id: 'older-z', title: 'Older Z', year: '2025' },
    { id: 'older-aa', title: 'Older AA', year: '2024' },
    { id: 'older-ab', title: 'Older AB', year: '2025' },
    { id: 'older-ac', title: 'Older AC', year: '2024' },
    { id: 'older-ad', title: 'Older AD', year: '2025' },
    { id: 'older-ae', title: 'Older AE', year: '2024' },
    { id: 'older-af', title: 'Older AF', year: '2025' },
    { id: 'older-ag', title: 'Older AG', year: '2024' },
    { id: 'older-ah', title: 'Older AH', year: '2025' },
    { id: 'older-ai', title: 'Older AI', year: '2024' },
    { id: 'older-aj', title: 'Older AJ', year: '2025' },
    { id: 'older-ak', title: 'Older AK', year: '2024' },
    { id: 'older-al', title: 'Older AL', year: '2025' },
    { id: 'older-am', title: 'Older AM', year: '2024' }
  ];
  const ordered = orderLiveCatalogue(items, 2026);
  assert.equal(ordered[0].id, 'newer-2026');
  const years = ordered.map(item => Number(item.year));
  assert.ok(years.every((year, index) => index === 0 || year <= years[index - 1]), 'catalogue order must never move an older year above a newer year');
  assert.deepEqual(orderLiveCatalogue([
    { id: 'old-release', year: '2026', release_date: '2026-01-01' },
    { id: 'recently-added', year: '2020', added_at: '2026-10-30T00:00:00Z' }
  ], 2026).map(item => item.id), ['recently-added', 'old-release']);
});

test('content sorting uses explicit release dates and stable identifiers instead of response order', () => {
  const input = [
    { id: 'z-title', title: 'Z title', release_date: '2026-04-01' },
    { id: 'a-title', title: 'A title', release_date: '2026-04-01' },
    { id: 'newer', title: 'Newer', release_date: '2026-10-01' }
  ];
  const first = sortContent(input, 'release').map(item => item.id);
  const second = sortContent([...input].reverse(), 'release').map(item => item.id);
  assert.deepEqual(first, ['newer', 'a-title', 'z-title']);
  assert.deepEqual(second, first);
  assert.deepEqual(input.map(item => item.id), ['z-title', 'a-title', 'newer'], 'sorting must not mutate the source array');
});

test('Show More stops retrying when pagination advances without adding new titles', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /else if\(state\.catalogueFeedPage\[kind\]>pageBefore\)emptyPasses=0/,
    'an advanced cursor without new unique rows is not successful pagination progress');
  assert.match(app, /if\(added\)emptyPasses=0;else\{emptyPasses\+=1;/,
    'zero-progress pages must count toward the bounded retry guard');
});
