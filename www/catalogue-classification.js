const text = value => String(value || '').toLowerCase();
const genreValues = item => [
  ...(Array.isArray(item?.genres) ? item.genres : []),
  ...(Array.isArray(item?.genre_ids) ? item.genre_ids : []),
  ...(Array.isArray(item?.genreIds) ? item.genreIds : [])
];
const genreNames = item => genreValues(item)
  .map(genre => text(typeof genre === 'object' ? genre?.name || genre?.label || genre?.id : genre))
  .filter(Boolean);
const genreIds = item => new Set(genreValues(item)
  .map(genre => typeof genre === 'object' ? genre?.id : genre)
  .map(value => Number(value))
  .filter(Number.isFinite));
const animationWords = /\b(?:anime|manga|animated|animation|cartoon|anime film|anime series)\b/i;
const languageCode = item => text(item?.original_language || item?.originalLanguage || item?.language);

export function classifyCatalogueItem(item = {}) {
  const type = text(item.type || item.media_type);
  const title = text(item.title || item.name);
  const overview = text(item.overview || item.description);
  const genres = genreNames(item);
  // TMDB-style feeds often provide only numeric genre IDs. 16 is Animation,
  // 10751 is Family, and 10762 is Kids; named genres remain supported too.
  const ids = genreIds(item);
  const hasAnimationGenre = genres.includes('animation') || ids.has(16);
  const japanese = ['ja', 'jpn', 'japanese'].includes(languageCode(item));
  const explicitAnime = /\b(?:anime|manga)\b/i.test(`${title} ${overview}`)
    || /japanese[- ]animated|japanese animation/i.test(`${title} ${overview}`);

  if (!['movie', 'film', 'tv', 'series'].includes(type)) return 'unknown';
  if (hasAnimationGenre || animationWords.test(`${title} ${overview}`)) {
    if (['tv', 'series'].includes(type) && (japanese && hasAnimationGenre || explicitAnime)) return 'anime';
    return 'animation';
  }
  if (genres.length || languageCode(item)) return ['tv', 'series'].includes(type) ? 'series' : 'movie';
  return explicitAnime && ['tv', 'series'].includes(type) ? 'anime' : 'unknown';
}

// Playback providers expose separate TV and anime catalogs. Keep the display
// type (`tv`) intact for details/episodes, but route verified anime through its
// own source and subtitle lookup endpoints.
export function playbackApiType(item = {}) {
  const type = text(item.type || item.media_type);
  if (['movie', 'film'].includes(type)) return 'movie';
  if (['tv', 'series'].includes(type)) {
    return classifyCatalogueItem(item) === 'anime' ? 'anime' : 'tv';
  }
  return type || 'movie';
}

export function isVerifiedLiveActionMovie(item = {}) {
  const type = text(item.type || item.media_type);
  return ['movie', 'film'].includes(type) && classifyCatalogueItem(item) === 'movie';
}

export function hasCatalogueMetadata(item = {}) {
  return Array.isArray(item.genres) && item.genres.length > 0 || Boolean(languageCode(item));
}
