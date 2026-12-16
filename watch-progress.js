export function normalizeWatchShelf(value = {}) {
  const defaults = { watchlist: [], favorites: [], pending: [], watched: [], progress: {}, playbackPosition: {}, playbackContext: {}, sourcePreferences: {} };
  const shelf = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const sourcePreferences = shelf.sourcePreferences && typeof shelf.sourcePreferences === 'object' && !Array.isArray(shelf.sourcePreferences)
    ? Object.fromEntries(Object.entries(shelf.sourcePreferences).slice(-200).filter(([key, value]) => key && typeof value === 'string' && value.length <= 240))
    : {};
  return { ...defaults, ...shelf, sourcePreferences };
}

export function watchPositionKey(titleId, episode) {
  const id = String(titleId || '');
  if (!id) return '';
  const season = Number(episode?.season ?? episode?.seasonNumber);
  const number = Number(episode?.episode ?? episode?.episodeNumber);
  return Number.isInteger(season) && season >= 0 && Number.isInteger(number) && number > 0
    ? `${id}:s${season}:e${number}`
    : id;
}

export function saveWatchProgress(shelf = {}, {
  titleId, item, episode, time, duration, updatedAt = Date.now(), server = '', preferences = {},
} = {}) {
  const id = String(titleId || item?.id || '');
  const position = Number(time);
  if (!id || !Number.isFinite(position) || position <= 0) return shelf;

  const total = Number.isFinite(Number(duration)) && Number(duration) > 0 ? Number(duration) : 0;
  const ratio = total ? Math.min(99, Math.max(0, Math.round(position / total * 100))) : 0;
  const key = watchPositionKey(id, episode);
  const previous = shelf.playbackPosition?.[key];
  // Delayed metadata/timeupdate events at the start of a source must not erase a real resume point.
  if (previous && position < 1 && Number(previous.time) > position) return shelf;

  const savedPosition = {
    time: position,
    duration: total,
    updatedAt: Number(updatedAt) || Date.now(),
    ...(episode ? { season: Number(episode.season ?? episode.seasonNumber), episode: Number(episode.episode ?? episode.episodeNumber) } : {}),
    ...(server ? { server: String(server) } : {}),
    ...(preferences && Object.keys(preferences).length ? { preferences: { ...preferences } } : {}),
  };
  const pending = [...(shelf.pending || [])];
  const existing = pending.find(entry => String(entry.id) === id);
  const resumedItem = item || existing;
  const nextPending = resumedItem
    ? [...pending.filter(entry => String(entry.id) !== id), { ...resumedItem }]
    : pending;
  const watched = [...(shelf.watched || [])];
  const context = shelf.playbackContext?.[id] || {};
  const nextContext = {
    ...context,
    ...(episode ? { season: savedPosition.season, episode: savedPosition.episode } : {}),
    lastWatchedAt: savedPosition.updatedAt,
  };

  return {
    ...shelf,
    pending: nextPending,
    watched,
    progress: { ...(shelf.progress || {}), [id]: ratio },
    ...(episode ? { episodeProgress: { ...(shelf.episodeProgress || {}), [key]: ratio } } : {}),
    playbackPosition: { ...(shelf.playbackPosition || {}), [key]: savedPosition },
    playbackContext: { ...(shelf.playbackContext || {}), [id]: nextContext },
  };
}

export function latestUnfinishedPlayback(shelf = {}) {
  const positions = shelf.playbackPosition || {};
  const candidates = [];
  const items = [...new Map([...(shelf.watched || []), ...(shelf.pending || [])]
    .filter(item => item?.id)
    .map(item => [String(item.id), item])).values()];
  for (const item of items) {
    const id = String(item?.id || '');
    if (!id || Number(shelf.progress?.[id]) >= 100) continue;
    for (const [key, position] of Object.entries(positions)) {
      if (key !== id && !key.startsWith(`${id}:s`)) continue;
      if (!(Number(position?.time) > 0) || Number(position?.duration) > 0 && Number(position.time) >= Number(position.duration)) continue;
      if (Number(shelf.episodeProgress?.[key]) >= 100 || shelf.watchedEpisodes?.[key]) continue;
      candidates.push({ item, key, position });
    }
  }
  candidates.sort((a, b) => Number(b.position.updatedAt || 0) - Number(a.position.updatedAt || 0));
  return candidates[0] || null;
}

export function isCompletedPlayback(shelf = {}, titleId, positionKey, position) {
  const id = String(titleId || '');
  const key = String(positionKey || id);
  if (key !== id) {
    return Number(shelf.episodeProgress?.[key]) >= 100 || Boolean(shelf.watchedEpisodes?.[key]);
  }
  if (Number(shelf.progress?.[id]) >= 100) return true;
  const hasUnfinishedPosition = Number(position?.time) > 0
    && (!Number(position?.duration) || Number(position.time) < Number(position.duration) * 0.98);
  const markedWatched = (shelf.watched || []).some(item => String(item?.id) === id);
  return markedWatched && !hasUnfinishedPosition;
}
