import test from 'node:test';
import assert from 'node:assert/strict';
import { readRecentSearches, rememberSearch, removeRecentSearch } from '../search-discovery.js';

test('recent searches deduplicate case-insensitively, move repeats to the front, and cap at five', () => {
  const data = new Map();
  const storage = { getItem: key => data.get(key) || null, setItem: (key, value) => data.set(key, value) };
  rememberSearch(storage, 'Dune');
  rememberSearch(storage, 'dune');
  for (let index = 0; index < 6; index += 1) rememberSearch(storage, `Title ${index}`);
  assert.deepEqual(readRecentSearches(storage), ['Title 5', 'Title 4', 'Title 3', 'Title 2', 'Title 1']);
  assert.deepEqual(rememberSearch(storage, 'tItLe 3'), ['tItLe 3', 'Title 5', 'Title 4', 'Title 2', 'Title 1']);
  assert.deepEqual(rememberSearch(storage, '   '), ['tItLe 3', 'Title 5', 'Title 4', 'Title 2', 'Title 1']);
});

test('normalizes legacy duplicate searches and removes one term without clearing the rest', () => {
  const data = new Map([['spicexl:recent-searches-v1', JSON.stringify(['Batman', 'batman', 'Dune'])]]);
  const storage = { getItem: key => data.get(key) || null, setItem: (key, value) => data.set(key, value) };
  assert.deepEqual(readRecentSearches(storage), ['Batman', 'Dune']);
  assert.deepEqual(removeRecentSearch(storage, 'BATMAN'), ['Dune']);
  assert.deepEqual(JSON.parse(data.get('spicexl:recent-searches-v1')), ['Dune']);
});

test('cleans persisted history to five unique non-empty items during initialization', () => {
  const data = new Map([['spicexl:recent-searches-v1', JSON.stringify([' A ', 'B', 'a', '', 'C', 'D', 'E', 'F', 'G'])]]);
  const storage = { getItem: key => data.get(key) || null, setItem: (key, value) => data.set(key, value) };
  assert.deepEqual(readRecentSearches(storage), ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(JSON.parse(data.get('spicexl:recent-searches-v1')), ['A', 'B', 'C', 'D', 'E']);
});
