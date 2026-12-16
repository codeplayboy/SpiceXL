import test from 'node:test';
import assert from 'node:assert/strict';
import { featuredIndicatorIndices, featuredPreloadUrl, selectFeaturedReleases } from '../featured-releases.js';

const candidates = [
  { id: 'a', title: 'Recent', type: 'movie', year: '2026', backdrop: '/recent.jpg' },
  { id: 'b', title: 'Upcoming', type: 'movie', backdrop: '/upcoming.jpg' },
  { id: 'c', title: 'Missing date', type: 'movie', backdrop: '/missing.jpg' },
  { id: 'd', title: 'A series', type: 'tv', backdrop: '/series.jpg' },
  { id: 'e', title: 'No art', type: 'movie' },
];

const details = [
  { id: 'a', type: 'movie', release_date: '2026-10-12', rating: '7.1' },
  { id: 'b', type: 'movie', release_date: '2026-12-15' },
  { id: 'c', type: 'movie' },
  { id: 'd', type: 'tv', first_air_date: '2026-11-01' },
  { id: 'e', type: 'movie', release_date: '2026-10-20' },
];

test('selects released movies and series from their real type-specific dates and requires a backdrop', () => {
  const result = selectFeaturedReleases(candidates, details, { today: '2026-11-03' });
  assert.deepEqual(result.map(item => item.id), ['d', 'a']);
  assert.equal(result[0].type, 'tv');
  assert.equal(result[0].release_date, '2026-11-01');
  assert.equal(result[1].rating, '7.1');
});

test('rejects malformed, impossible, and future dates without inferring from year', () => {
  const rows = [
    { ...candidates[0], id: 'bad' },
    { ...candidates[0], id: 'impossible' },
    { ...candidates[0], id: 'future' },
  ];
  const metadata = [
    { id: 'bad', type: 'movie', release_date: 'not-a-date' },
    { id: 'impossible', type: 'movie', release_date: '2026-02-30' },
    { id: 'future', type: 'movie', release_date: '2026-11-04' },
  ];
  assert.deepEqual(selectFeaturedReleases(rows, metadata, { today: '2026-11-03' }), []);
});

test('sorts newest first, deduplicates, and respects a bounded slide count', () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({
    id: String(index), title: `Movie ${index}`, type: 'movie', backdrop: `/movie-${index}.jpg`,
  }));
  const metadata = rows.map((item, index) => ({
    id: item.id, type: 'movie', release_date: `2026-10-${String(index + 1).padStart(2, '0')}`,
  }));
  const result = selectFeaturedReleases([...rows, rows[11]], metadata, { today: '2026-11-03', limit: 8 });
  assert.equal(result.length, 8);
  assert.equal(result[0].id, '11');
  assert.equal(result.at(-1).id, '4');
});

test('a refreshed Home feed replaces stale carousel entries with the newest eligible release', () => {
  const refreshedFeed = [
    { id: 'gajab', title: 'Gajab Raat', type: 'movie', backdrop: '/gajab.jpg' },
    { id: 'godzilla', title: 'Godzilla Minus Zero', type: 'movie', backdrop: '/godzilla.jpg' },
  ];
  const verifiedDates = [
    { id: 'gajab', type: 'movie', release_date: '2026-10-23' },
    { id: 'godzilla', type: 'movie', release_date: '2026-11-03' },
  ];

  const result = selectFeaturedReleases(refreshedFeed, verifiedDates, { today: '2026-11-03' });
  assert.deepEqual(result.map(item => item.id), ['godzilla', 'gajab']);
});

test('mixed release selection ranks TV premieres and films by verified date without ID collisions', () => {
  const rows = [
    { id: 'same', title: 'Older film', type: 'movie', backdrop: '/film.jpg' },
    { id: 'same', title: 'New series', type: 'tv', backdrop: '/series.jpg' },
    { id: 'upcoming', title: 'Upcoming series', type: 'tv', backdrop: '/upcoming.jpg' },
    { id: 'date-less', title: 'Undated series', type: 'tv', backdrop: '/undated.jpg' },
  ];
  const metadata = [
    { id: 'same', type: 'movie', release_date: '2026-10-20' },
    { id: 'same', type: 'tv', first_air_date: '2026-11-02' },
    { id: 'upcoming', type: 'tv', first_air_date: '2026-11-04' },
    { id: 'date-less', type: 'tv' },
  ];
  const result = selectFeaturedReleases(rows, metadata, { today: '2026-11-03' });
  assert.deepEqual(result.map(item => `${item.type}:${item.id}`), ['tv:same', 'movie:same']);
});

test('keeps ten slides navigable with a compact five-dot window around the active slide', () => {
  assert.deepEqual(featuredIndicatorIndices(10, 0), [0, 1, 2, 3, 4]);
  assert.deepEqual(featuredIndicatorIndices(10, 5), [3, 4, 5, 6, 7]);
  assert.deepEqual(featuredIndicatorIndices(10, 9), [5, 6, 7, 8, 9]);
  assert.deepEqual(featuredIndicatorIndices(3, 2), [0, 1, 2]);
});

test('preloads the exact Android poster artwork used by the carousel, with safe fallbacks', () => {
  const item = { poster: '/poster.jpg', backdrop: '/backdrop.jpg' };
  assert.equal(featuredPreloadUrl(item, { android: true }), '/poster.jpg');
  assert.equal(featuredPreloadUrl(item), '/backdrop.jpg');
  assert.equal(featuredPreloadUrl({ backdrop: '/backdrop.jpg' }, { android: true }), '/backdrop.jpg');
});
