import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRecommendations, readFavoriteGenres, writeFavoriteGenres } from '../personalized-recommendations.js';

const storageOf = entries => {
  const values = new Map(entries);
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
};

test('favorite genres persist as a validated, normalized local preference', () => {
  const storage = storageOf([['spicexl:favorite-genres:v1', JSON.stringify(['SCI-FI', 'not a genre', 'action', 'Action'])]]);
  assert.deepEqual(readFavoriteGenres(storage), ['sci fi', 'action']);
  assert.deepEqual(writeFavoriteGenres(storage, ['Romance', 'romance', 'nope']), ['romance']);
  assert.deepEqual(readFavoriteGenres(storage), ['romance']);
});

test('recommendations prioritize preferred and watched genres using real catalogue items', () => {
  const catalogue = [
    { id: 1, title: 'Action Pick', type: 'movie', poster: '/a.jpg', genres: ['Action'], rating: 7.1 },
    { id: 2, title: 'Drama Pick', type: 'tv', poster: '/b.jpg', genres: ['Drama'], rating: 9.8 },
    { id: 3, title: 'Thriller Pick', type: 'movie', poster: '/c.jpg', genres: ['Thriller'], rating: 8.2 },
    { id: 4, title: 'Documentary', type: 'movie', poster: '/d.jpg', genres: ['Documentary'], rating: 9.1 },
    ...Array.from({ length: 16 }, (_, index) => ({ id: 10 + index, title: `Action ${index}`, poster: `/action-${index}.jpg`, genres: ['Action'], rating: 6.1 }))
  ];
  const result = buildRecommendations({ catalogue, favorites: ['Action'], watchlist: [{ genres: ['Thriller'] }], history: [{ genres: ['Thriller'] }], yearNow: 2026 });
  assert.equal(result.recommended[0].id, 1);
  assert.equal(result.leadGenre, 'action');
  assert.equal(result.because.some(item => item.id === 1), false);
  assert.ok(result.because.length >= 3);
  assert.equal(result.because.every(item => item.genres.includes('Action')), true);
  assert.equal(result.different.some(item => item.id === 4), true);
});

test('saved and completed titles are excluded, duplicate identities collapse, and missing genres are not invented', () => {
  const saved = { id: 1, type: 'movie', title: 'Saved', poster: '/x.jpg', genres: ['Action'] };
  const done = { id: 2, type: 'tv', title: 'Done', poster: '/y.jpg', genres: ['Action'] };
  const result = buildRecommendations({
    catalogue: [saved, { ...saved, title: 'Duplicate' }, done, { id: 3, title: 'No metadata', poster: '/z.jpg' }],
    favorites: ['Action'], watchlist: [saved], completed: [done]
  });
  assert.deepEqual(result.recommended, []);
  assert.deepEqual(result.because, []);
  assert.deepEqual(result.different, []);
});

test('new users get deterministic metadata-backed picks without a fabricated genre preference', () => {
  const result = buildRecommendations({ catalogue: [
    { id: 1, title: 'Lower rated', poster: '/a.jpg', genres: ['Drama'], rating: 6 },
    { id: 2, title: 'Top rated', poster: '/b.jpg', genres: ['Comedy'], rating: 9 }
  ], yearNow: 2026 });
  assert.deepEqual(result.recommended.map(item => item.id), [2, 1]);
  assert.equal(result.leadGenre, '');
  assert.deepEqual(result.because, []);
  assert.deepEqual(result.different, []);
});
