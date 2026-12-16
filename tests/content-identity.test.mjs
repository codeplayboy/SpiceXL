import test from 'node:test';
import assert from 'node:assert/strict';
import { ContentIdentityResolver, EpisodeIdentityResolver, PlaybackSourceValidator, SourceFallbackManager, StreamHealthMonitor } from '../content-identity.js';

const resolver = new ContentIdentityResolver();
const validator = new PlaybackSourceValidator(resolver, new EpisodeIdentityResolver());

test('an explicit user retry clears the cooldown for only the selected playback route', () => {
  const monitor = new StreamHealthMonitor({ now: () => 10_000 });
  const failed = { url: 'https://media.example/failed.m3u8' };
  const other = { url: 'https://media.example/other.m3u8' };
  monitor.reportFailure(failed, 'manifest failed');
  monitor.reportFailure(other, 'manifest failed');
  monitor.clear(failed);
  assert.equal(monitor.isAvailable(failed), true);
  assert.equal(monitor.isAvailable(other), false,
    'manual retry must not erase health information for unrelated routes');
});

test('accepts a source with the exact title and year', () => {
  const expected = resolver.resolve({ id: 110356, title: 'My Name', type: 'tv', year: 2021 }, { season: 1, episode: 1 });
  const result = validator.inspect({ url: 'https://provider.example/tv/id/My+Name+(2021)', season: 1, episode: 1 }, expected);
  assert.equal(result.status, 'verified');
});

test('rejects the Ben 10 route that declares PEN15', () => {
  const expected = resolver.resolve({ id: 4686, title: 'Ben 10', type: 'tv', year: 2005 }, { season: 1, episode: 1 });
  const result = validator.inspect({ url: 'https://provider.example/tv/id/PEN15+(2019)' }, expected);
  assert.equal(result.status, 'rejected');
  assert.equal(result.reason, 'title-mismatch');
});

test('rejects same-title remakes with a different release year', () => {
  const expected = resolver.resolve({ title: 'The Thing', type: 'movie', year: 1982 });
  const result = validator.inspect({ url: 'https://provider.example/movie/The+Thing+(2011)' }, expected);
  assert.equal(result.status, 'rejected');
  assert.equal(result.reason, 'release-year-mismatch');
});

test('rejects a TV episode reported as a different episode', () => {
  const expected = resolver.resolve({ title: 'My Name', type: 'tv', year: 2021 }, { season: 1, episode: 2 });
  const result = validator.inspect({ url: 'https://provider.example/tv/My+Name+(2021)', season: 1, episode: 1 }, expected);
  assert.equal(result.status, 'rejected');
  assert.equal(result.reason, 'episode-mismatch');
});

test('marks opaque sources as unverified instead of guessing', () => {
  const expected = resolver.resolve({ title: 'Ben 10', type: 'tv', year: 2005 });
  const result = validator.inspect({ url: 'https://provider.example/hls/random-token/index.m3u8' }, expected);
  assert.equal(result.status, 'unverified');
});

test('does not treat generic proxy and manifest filenames as conflicting title evidence', () => {
  const expected = resolver.resolve({ title: 'The Knockout', type: 'tv', year: 2023 }, { season: 1, episode: 2 });
  const result = validator.inspect({ url: 'https://provider.example/tv/random-token/m3u8-proxy.m3u8', season: 1, episode: 2 }, expected);
  assert.equal(result.status, 'unverified');
  assert.equal(result.reason, 'source-identity-not-disclosed');
});

test('still rejects a human-readable single-token asset slug that conflicts with the title', () => {
  const expected = resolver.resolve({ title: 'The Knockout', type: 'tv', year: 2023 }, { season: 1, episode: 2 });
  const result = validator.inspect({ url: 'https://provider.example/tv/random-token/wrongmovie.m3u8', season: 1, episode: 2 }, expected);
  assert.equal(result.status, 'rejected');
  assert.equal(result.reason, 'asset-title-mismatch');
});

test('rejects a wrapped stream whose disclosed media filename belongs to another title', () => {
  const expected = resolver.resolve({ title: 'The Knockout', type: 'tv', year: 2023 }, { season: 1, episode: 2 });
  const wrapped = `https://proxy.example/?url=${encodeURIComponent('https://cdn.example/tv/random-token/unrelated-film.m3u8')}`;
  const result = validator.inspect({ url: wrapped }, expected);
  assert.equal(result.status, 'rejected', 'a proxy wrapper must not hide an unrelated asset title and let the wrong video play');
  assert.equal(result.reason, 'asset-title-mismatch');
});

test('uses an opaque route only when no title-mismatched route can be used', () => {
  const fallback = new SourceFallbackManager();
  const opaque = { status: 'unverified', source: { url: 'https://provider.example/token/stream.m3u8' } };
  const mismatch = { status: 'rejected', source: { url: 'https://provider.example/PEN15+(2019)' } };
  assert.equal(fallback.select([mismatch, opaque]), opaque);
});

test('fallback selection distinguishes alternate URLs from the same provider', () => {
  const fallback = new SourceFallbackManager();
  const broken = { status: 'verified', source: { provider: 'north', url: 'https://provider.example/broken.m3u8' } };
  const alternate = { status: 'verified', source: { provider: 'north', url: 'https://provider.example/alternate.m3u8' } };
  assert.equal(fallback.select([broken, alternate], new Set([broken.source.url])), alternate);
});
