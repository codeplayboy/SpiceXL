export function episodeNumber(episode, index = 0) {
  const value = Number(episode?.episode_number ?? episode?.number);
  return Number.isInteger(value) && value > 0 ? value : index + 1;
}

export function seasonEpisodes(season) {
  const items = Array.isArray(season?.episodes) ? season.episodes : Array.isArray(season?.items) ? season.items : [];
  return [...items].sort((a, b) => episodeNumber(a) - episodeNumber(b));
}

export function findSeasonEpisode(season, number) {
  return seasonEpisodes(season).find((episode, index) => episodeNumber(episode, index) === Number(number)) || null;
}

export function episodeMatchesQuery(episode, number, query) {
  const normalized = String(query || '').trim().toLocaleLowerCase();
  if (!normalized) return true;
  const haystack = [number, `episode ${String(number).padStart(2, '0')}`, episode?.episode_number, episode?.number, episode?.name, episode?.title, episode?.overview, episode?.description]
    .filter(value => value !== undefined && value !== null)
    .join(' ')
    .toLocaleLowerCase();
  return haystack.includes(normalized);
}

export function adjacentEpisode(seasons, seasonNumber, episodeNumberValue, direction = 1) {
  const ordered = [...(seasons || [])].sort((a, b) => Number(a.season_number ?? a.number) - Number(b.season_number ?? b.number));
  const index = ordered.findIndex(season => Number(season.season_number ?? season.number) === Number(seasonNumber));
  if (index < 0) return null;
  const target = Number(episodeNumberValue) + (direction < 0 ? -1 : 1);
  const count = Math.max(0, Number(ordered[index].episode_count) || 0);
  if (target >= 1 && target <= count) return { seasonNumber: Number(ordered[index].season_number ?? ordered[index].number), episodeNumber: target };
  const nextIndex = index + (direction < 0 ? -1 : 1);
  if (nextIndex < 0 || nextIndex >= ordered.length) return null;
  const adjacent = ordered[nextIndex];
  const adjacentCount = Math.max(0, Number(adjacent.episode_count) || 0);
  if (!adjacentCount) return null;
  return { seasonNumber: Number(adjacent.season_number ?? adjacent.number), episodeNumber: direction < 0 ? adjacentCount : 1 };
}

export function episodeSeriesFacts(item, seasons, selectedSeason) {
  const facts = [];
  const totalEpisodes = (seasons || []).reduce((total, season) => total + Math.max(0, Number(season.episode_count) || 0), 0);
  const episodeLength = Array.isArray(item?.episode_run_time) ? item.episode_run_time.find(value => Number(value) > 0) : item?.episode_run_time;
  const language = item?.original_language || item?.originalLanguage;
  const type = item?.type || item?.media_type;
  const candidates = [
    ['Total seasons', seasons?.length || null],
    ['Episodes in selected season', selectedSeason?.episode_count],
    ['Total episodes', totalEpisodes || null],
    ['First aired', item?.first_air_date],
    ['Typical episode duration', Number(episodeLength) > 0 ? `${Number(episodeLength)} min` : null],
    ['Original language', language],
    ['Series status', item?.status],
    ['Content type', type],
  ];
  for (const [label, value] of candidates) {
    if (value !== undefined && value !== null && String(value).trim() !== '') facts.push({ label, value: String(value) });
  }
  return facts;
}
