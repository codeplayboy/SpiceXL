export function catalogueBatchRange(loadedCount, visibleCount, batchSize = 50) {
  const loaded = Math.max(0, Math.floor(Number(loadedCount) || 0));
  const size = Math.max(1, Math.floor(Number(batchSize) || 50));
  const visible = Math.max(0, Math.floor(Number(visibleCount) || 0));
  const firstBatchIncomplete = loaded < size;
  const start = firstBatchIncomplete ? loaded : Math.min(visible, loaded);
  const target = firstBatchIncomplete ? size : start + size;
  return { start, target, missing: Math.max(0, target - loaded) };
}

export function catalogueAppendCandidates(items, visibleCardKeys, limit = 50) {
  const visible = visibleCardKeys instanceof Set ? visibleCardKeys : new Set(visibleCardKeys || []);
  const count = Math.max(0, Math.floor(Number(limit) || 0));
  return items.filter(item => item?.id && !visible.has(`movies:${item.type || 'movie'}:${item.id}`)).slice(0, count);
}

// Keep every catalogue item in one deterministic newest-first order. Some
// feeds expose an app-ingestion timestamp; use it when available so a newly
// added older film still appears above an older catalogue entry. Release date
// and year remain the safe fallback for older cached/API rows.
const dateValue = (...values) => {
  for (const value of values) {
    const parsed = Date.parse(String(value || ''));
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
};

export function stableContentKey(item) {
  const type = String(item?.type || item?.media_type || 'movie').toLowerCase();
  const id = String(item?.id ?? '').trim();
  const title = String(item?.title || item?.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return `${type}:${id || title}`;
}

export function sortContent(items, policy = 'recentlyAdded') {
  const source = Array.isArray(items) ? items : [];
  const score = item => {
    if (policy === 'release') return dateValue(item?.release_date, item?.first_air_date, item?.releaseDate, item?.firstAirDate) || Number(String(item?.year || '').slice(0, 4)) * 86400000;
    if (policy === 'popularity') return Number(item?.popularity ?? item?.vote_count ?? 0) || 0;
    if (policy === 'rating') return Number(item?.rating ?? item?.vote_average ?? 0) || 0;
    return dateValue(item?.added_at, item?.addedAt, item?.date_added, item?.dateAdded, item?.created_at, item?.createdAt, item?.published_at, item?.publishedAt) || dateValue(item?.release_date, item?.first_air_date, item?.releaseDate, item?.firstAirDate) || Number(String(item?.year || '').slice(0, 4)) * 86400000;
  };
  return source.map(item => ({ item, score: score(item), key: stableContentKey(item) }))
    .sort((left, right) => right.score - left.score || left.key.localeCompare(right.key))
    .map(entry => entry.item);
}

export function orderLiveCatalogue(items) {
  return sortContent(items, 'recentlyAdded');
}
