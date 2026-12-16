import test from 'node:test';
import assert from 'node:assert/strict';
import { PersistentContentCache, persistentContentCachePolicy } from '../content-cache.js';

function storage() {
  const entries = new Map();
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: key => entries.delete(key),
    entries
  };
}

test('catalogue snapshots survive a new app cache instance and can be read stale while revalidating', () => {
  const local = storage();
  const first = new PersistentContentCache(local, { now: () => 1000 });
  assert.equal(first.write('catalogue:kids', { items: [{ id: 7, title: 'Saved title' }] }), true);
  const reopened = new PersistentContentCache(local, { now: () => 1000 + persistentContentCachePolicy.freshMs + 1 });
  assert.deepEqual(reopened.read('catalogue:kids'), {
    value: { items: [{ id: 7, title: 'Saved title' }] },
    stale: true
  });
});

test('catalogue cursor state survives restart so infinite feeds continue from the next page', () => {
  const local = storage();
  const first = new PersistentContentCache(local, { now: () => 1000 });
  first.write('catalogue:anime', { items: [{ id: 1, title: 'Anime' }], feedPage: 9, hasMore: true, catalogueFeedTotalPages: 50 });
  const restored = new PersistentContentCache(local, { now: () => 1001 }).read('catalogue:anime');
  assert.equal(restored.value.feedPage, 9);
  assert.equal(restored.value.hasMore, true);
  assert.equal(restored.value.catalogueFeedTotalPages, 50);
});

test('API detail churn evicts itself before removing persisted catalogue snapshots', () => {
  const local = storage();
  let now = 1000;
  const cache = new PersistentContentCache(local, { now: () => now++, maxBytes: 4096, maxEntryBytes: 1024, maxEntries: 4 });
  assert.equal(cache.write('catalogue:kids', { items: [{ id: 1, title: 'Kids card', poster: '/poster.jpg' }] }), true);
  for (let index = 0; index < 12; index += 1) {
    cache.write(`api:/api/details?id=${index}`, { id: index, title: `Detail ${index}`, overview: 'x'.repeat(180) });
  }
  assert.equal(cache.read('catalogue:kids')?.value.items[0].title, 'Kids card');
  assert.equal(cache.read('api:/api/details?id=0'), null, 'old API detail entries should yield space to durable catalogue snapshots');
});

test('persistent content cache removes expired entries and evicts old entries within its storage budget', () => {
  const local = storage();
  const cache = new PersistentContentCache(local, { now: () => 1000, maxBytes: 520, maxEntries: 2 });
  cache.write('catalogue:movies', { items: [{ title: 'old' }] });
  cache.write('catalogue:anime', { items: [{ title: 'middle' }] });
  cache.write('catalogue:kids', { items: [{ title: 'new' }] });
  assert.equal(cache.read('catalogue:movies'), null);
  assert.ok(cache.read('catalogue:kids'));
  const later = new PersistentContentCache(local, { now: () => 1000 + persistentContentCachePolicy.maxAgeMs + 1 });
  assert.equal(later.read('catalogue:kids'), null);
});

test('details and episodes cache display metadata but never persist playback sources or subtitle payloads', () => {
  const local = storage();
  const cache = new PersistentContentCache(local, { now: () => 1000 });
  cache.write('detail:movie:42', {
    id: 42,
    title: 'Cached title',
    poster: 'https://image.example/poster.jpg',
    seasons: [{ season_number: 1, episode_count: 1, episodes: [{ id: 9, name: 'Episode', still_path: '/still.jpg' }] }],
    sources: [{ url: 'https://stream.example/video.m3u8' }],
    subtitles: [{ url: 'https://stream.example/captions.vtt' }],
    playbackUrl: 'https://stream.example/video.mp4'
  });
  const saved = [...local.entries.values()].join(' ');
  assert.match(saved, /Cached title/);
  assert.match(saved, /still_path/);
  assert.doesNotMatch(saved, /stream\.example|playbackUrl|sources|subtitles/);
});
