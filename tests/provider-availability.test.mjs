import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyProviderScan, readProviderAvailability, writeProviderAvailability } from '../provider-availability.js';
import { readFile } from 'node:fs/promises';

test('only a complete successful scan with no routes proves a title unavailable', () => {
  assert.equal(classifyProviderScan({ sources: [] }, [{ sources: [] }, { sources: [] }]), 'unavailable');
  assert.equal(classifyProviderScan({ sources: [] }, [{ sources: [{ url: 'https://media.example/movie.mp4' }] }]), 'available');
  assert.equal(classifyProviderScan({ sources: [{ url: 'https://media.example/movie.mp4' }] }, []), 'available');
  assert.equal(classifyProviderScan({ failed: true }, []), 'unknown');
  assert.equal(classifyProviderScan({ sources: [] }, [{ failed: true }]), 'unknown');
  assert.equal(classifyProviderScan({ sources: [] }, null), 'unknown');
});

test('availability verdicts persist, expire, and are bounded', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) };
  const cache = readProviderAvailability(storage, 1000);
  assert.equal(writeProviderAvailability(storage, cache, 'movie:1813355', 'unavailable', 1000), true);
  assert.equal(readProviderAvailability(storage, 1001).get('movie:1813355').status, 'unavailable');
  assert.equal(readProviderAvailability(storage, 1000 + 7 * 24 * 60 * 60 * 1000 + 1).has('movie:1813355'), false);
});

test('provider verdicts filter cached catalogues and custom search cards without blocking first paint', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(source, /const cachedHome = cachedHomeState\?\.home[\s\S]*?withoutCachedUnavailable\(rail\.results\)/,
    'cached Home rails should omit previously confirmed unavailable titles before painting');
  assert.match(source, /catalogue\.items=withoutCachedUnavailable\(catalogue\.items\)/,
    'cached catalogues should omit providerless titles on startup');
  assert.match(source, /function card\([\s\S]*?if\(isProviderless\(item\)\)return ''/,
    'standard catalogue, shelf, and related-title cards should suppress providerless titles');
  assert.match(source, /const eligibleResults=state\.results\.filter\(item=>!isProviderless\(item\)\)/,
    'custom search result cards must use the same availability filter');
  assert.match(source, /priority:-20/,
    'background provider checks must remain lower priority than user-facing catalogue requests');
});
