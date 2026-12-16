export const FAVORITE_GENRES = [
  'Action', 'Thriller', 'Horror', 'Comedy', 'Romance', 'Sci-Fi', 'Fantasy',
  'Mystery', 'Adventure', 'Drama', 'Animation', 'Crime', 'Family', 'Documentary'
];

const PREFS_KEY = 'spicexl:favorite-genres:v1';
const normalizeText = value => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const GENRE_ALIASES = new Map([
  ['science fiction', 'sci fi'], ['sci fi', 'sci fi'], ['scifi', 'sci fi'],
  ['romantic', 'romance'], ['animation', 'animation'], ['animated', 'animation'],
  ['tv movie', 'tv movie'], ['kids', 'family']
]);

export function normalizeGenre(value) {
  const normalized = normalizeText(typeof value === 'string' ? value : value?.name);
  return GENRE_ALIASES.get(normalized) || normalized;
}

export function readFavoriteGenres(storage, key = PREFS_KEY) {
  try {
    const saved = JSON.parse(storage.getItem(key) || '[]');
    if (!Array.isArray(saved)) return [];
    return [...new Set(saved.map(normalizeGenre).filter(genre => FAVORITE_GENRES.some(option => normalizeGenre(option) === genre)))];
  } catch { return []; }
}

export function writeFavoriteGenres(storage, genres, key = PREFS_KEY) {
  const selected = [...new Set((Array.isArray(genres) ? genres : []).map(normalizeGenre)
    .filter(genre => FAVORITE_GENRES.some(option => normalizeGenre(option) === genre)))];
  try { storage.setItem(key, JSON.stringify(selected)); } catch { /* Preferences remain usable for this session if storage is unavailable. */ }
  return selected;
}

function genresOf(item) {
  const genres = Array.isArray(item?.genres) ? item.genres : String(item?.category || '').split('/');
  return [...new Set(genres.map(normalizeGenre).filter(Boolean))];
}

function ratingOf(item) {
  const rating = Number(item?.rating);
  return Number.isFinite(rating) && rating > 0 && rating <= 10 ? rating : 0;
}

function freshnessOf(item, yearNow) {
  const year = Number(String(item?.year || item?.release_date || item?.first_air_date || '').slice(0, 4));
  return Number.isFinite(year) && year > 1900 && year <= yearNow ? Math.max(0, 1 - (yearNow - year) / 18) : 0;
}

export function buildRecommendations({ catalogue = [], favorites = [], watchlist = [], history = [], completed = [], yearNow = new Date().getFullYear(), limit = 12 } = {}) {
  const preferred = new Set(favorites.map(normalizeGenre).filter(Boolean));
  const interactionWeights = new Map();
  const addSignals = (items, weight) => {
    for (const item of items) for (const genre of genresOf(item)) interactionWeights.set(genre, (interactionWeights.get(genre) || 0) + weight);
  };
  addSignals(watchlist, 2.4);
  addSignals(history, 1.2);
  const interestGenres = new Set([...preferred, ...interactionWeights.keys()]);
  const completedIds = new Set(completed.map(item => `${item?.type || 'movie'}:${item?.id}`));
  const savedIds = new Set(watchlist.map(item => `${item?.type || 'movie'}:${item?.id}`));
  const unique = new Map();
  for (const item of catalogue) {
    if (!item?.id || !item?.poster || !genresOf(item).length) continue;
    const key = `${item.type || 'movie'}:${item.id}`;
    if (!unique.has(key)) unique.set(key, item);
  }
  const candidates = [...unique.entries()].filter(([key]) => !completedIds.has(key) && !savedIds.has(key));
  const score = item => {
    const genres = genresOf(item);
    const taste = genres.reduce((total, genre) => total + (preferred.has(genre) ? 5 : 0) + (interactionWeights.get(genre) || 0), 0);
    const popularity = Number(item?.popularity);
    const reliablePopularity = Number.isFinite(popularity) && popularity > 0 ? Math.min(1, Math.log1p(popularity) / 12) : 0;
    return taste + ratingOf(item) * 0.16 + reliablePopularity * 0.35 + freshnessOf(item, yearNow) * 0.3;
  };
  const byScore = (a, b) => score(b) - score(a) || ratingOf(b) - ratingOf(a) || String(b.year || '').localeCompare(String(a.year || '')) || String(a.title || '').localeCompare(String(b.title || ''));
  let leadGenre = [...preferred][0] || [...interactionWeights].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const ranked = candidates.map(([, item]) => item).sort(byScore);
  const recommended = ranked.slice(0, limit);
  const recommendedIds = new Set(recommended.map(item => `${item.type || 'movie'}:${item.id}`));
  const because = leadGenre ? ranked.filter(item => genresOf(item).includes(leadGenre) && !recommendedIds.has(`${item.type || 'movie'}:${item.id}`)).slice(0, limit) : [];
  const different = interestGenres.size
    ? candidates.map(([, item]) => item).filter(item => !genresOf(item).some(genre => interestGenres.has(genre))).sort((a, b) => ratingOf(b) - ratingOf(a) || freshnessOf(b, yearNow) - freshnessOf(a, yearNow) || String(a.title || '').localeCompare(String(b.title || ''))).slice(0, 8)
    : [];
  if (!leadGenre && recommended.length < 3) {
    // New users still get a useful, metadata-backed shelf; no titles are fabricated.
    recommended.splice(0, recommended.length, ...candidates.map(([, item]) => item)
      .filter(item => ratingOf(item) > 0).sort((a, b) => ratingOf(b) - ratingOf(a) || freshnessOf(b, yearNow) - freshnessOf(a, yearNow)).slice(0, limit));
  }
  return { recommended, because, different, leadGenre };
}
