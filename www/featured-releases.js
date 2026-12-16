const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/;

export function releaseDay(value) {
  const match = ISO_DATE.exec(String(value || '').trim());
  if (!match) return '';
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? `${yearText}-${monthText}-${dayText}`
    : '';
}

export function featuredIndicatorIndices(total, current, windowSize = 5) {
  const count = Math.max(0, Math.floor(Number(total) || 0));
  if (!count) return [];
  const size = Math.max(1, Math.min(count, Math.floor(Number(windowSize) || 5)));
  const active = Math.max(0, Math.min(count - 1, Math.floor(Number(current) || 0)));
  const start = Math.max(0, Math.min(active - Math.floor(size / 2), count - size));
  return Array.from({ length: size }, (_, offset) => start + offset);
}

export function featuredPreloadUrl(item, { android = false } = {}) {
  const poster = String(item?.poster || '').trim();
  const backdrop = String(item?.backdrop || '').trim();
  return android ? poster || backdrop : backdrop || poster;
}

export function selectFeaturedReleases(candidates = [], details = [], { today = new Date().toISOString().slice(0, 10), limit = 10 } = {}) {
  const cutoff = releaseDay(today);
  if (!cutoff) return [];
  const metadata = new Map();
  for (const detail of details) {
    if (!detail?.id || detail.success === false) continue;
    const type = normalizeReleaseType(detail.type);
    if (!type) continue;
    const rawDate = type === 'movie'
      ? detail.release_date || detail.releaseDate
      : detail.first_air_date || detail.firstAirDate || detail.release_date || detail.releaseDate;
    const releaseDate = releaseDay(rawDate);
    if (releaseDate) metadata.set(releaseKey(type, detail.id), { ...detail, type, release_date: releaseDate });
  }

  const unique = new Map();
  for (const candidate of candidates) {
    const type = normalizeReleaseType(candidate?.type);
    if (!candidate?.id || !type) continue;
    const detail = metadata.get(releaseKey(type, candidate.id));
    if (!detail) continue;
    const title = String(detail.title || candidate.title || '').trim();
    const backdrop = String(detail.backdrop || candidate.backdrop || '').trim();
    if (!title || !backdrop || /^(?:none|null|undefined)$/i.test(backdrop)) continue;
    if (detail.release_date > cutoff) continue;
    const item = { ...candidate, ...detail, id: candidate.id, type, title, backdrop, release_date: detail.release_date };
    unique.set(releaseKey(type, item.id), item);
  }

  const maximum = Math.max(1, Math.min(10, Math.floor(Number(limit) || 10)));
  return [...unique.values()]
    .sort((left, right) => right.release_date.localeCompare(left.release_date) || String(left.title).localeCompare(String(right.title)))
    .slice(0, maximum);
}

function normalizeReleaseType(value) {
  const type = String(value || 'movie').toLowerCase();
  if (type === 'movie') return 'movie';
  if (type === 'tv' || type === 'series') return 'tv';
  return '';
}

function releaseKey(type, id) { return `${type}:${String(id)}`; }
