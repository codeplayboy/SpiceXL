import test from 'node:test';
import assert from 'node:assert/strict';
import { homeSnapshotPolicy, readHomeSnapshot, readHomeSnapshotIncludingStale, writeHomeSnapshot } from '../content-cache.js';

function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) };
}

test('restores a recent bounded home snapshot for an instant first paint', () => {
  const storage = memoryStorage();
  const home = { hero: { id: 'hero' }, rails: { popular_movies: { results: Array.from({ length: 60 }, (_, id) => ({ id })) } } };
  assert.equal(writeHomeSnapshot(storage, home, 1000), true);
  const restored = readHomeSnapshot(storage, 1200);
  assert.equal(restored.hero.id, 'hero');
  assert.equal(restored.rails.popular_movies.results.length, homeSnapshotPolicy.maxRailItems);
});

test('does not restore expired or malformed snapshots', () => {
  const storage = memoryStorage();
  assert.equal(writeHomeSnapshot(storage, { hero: { id: 'hero' }, rails: {} }, 0), true);
  assert.equal(readHomeSnapshot(storage, homeSnapshotPolicy.maxAgeMs + 1), null);
  storage.setItem(homeSnapshotPolicy.cacheKey, 'not json');
  assert.equal(readHomeSnapshot(storage, 10), null);
});

test('an expired Home snapshot remains available as stale startup content until its longer fallback lifetime ends', () => {
  const storage = memoryStorage();
  const home = { hero: { id: 'hero' }, rails: { popular_movies: { results: [{ id: '1' }] } } };
  assert.equal(writeHomeSnapshot(storage, home, 1000), true);
  assert.equal(readHomeSnapshot(storage, 1000 + homeSnapshotPolicy.maxAgeMs + 1), null);
  const stale = readHomeSnapshotIncludingStale(storage, 1000 + homeSnapshotPolicy.maxAgeMs + 1);
  assert.equal(stale.stale, true);
  assert.equal(stale.home.hero.id, 'hero');
});
