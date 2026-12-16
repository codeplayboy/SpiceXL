import test from 'node:test';
import assert from 'node:assert/strict';
import { posterImageAttributes, resolvePosterUrl } from '../poster-loading.js';

test('poster cards defer offscreen artwork instead of saturating the mobile image queue', () => {
  assert.deepEqual(posterImageAttributes(), {
    loading: 'lazy',
    decoding: 'async',
    fetchpriority: 'low'
  });
});

test('uses the local image proxy only where that server exists', () => {
  const poster = 'https://image.tmdb.org/t/p/w500/poster.jpg';
  assert.equal(resolvePosterUrl(poster, { useLocalProxy: true }), `/image?url=${encodeURIComponent(poster)}`);
  assert.equal(resolvePosterUrl(poster, { useLocalProxy: false }), poster);
});
