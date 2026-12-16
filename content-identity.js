export const canonicalTitle = value => String(value || '')
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

const canonicalType = value => {
  const type = String(value || '').toLowerCase();
  return type === 'tv' || type === 'series' ? 'tv' : type === 'movie' || type === 'film' ? 'movie' : '';
};

const yearFrom = value => String(value || '').match(/(?:19|20)\d{2}/)?.[0] || '';

export const decodeSourceUrl = url => {
  let value = String(url || '');
  for (let index = 0; index < 3; index += 1) {
    try {
      const decoded = decodeURIComponent(value.replace(/\+/g, ' '));
      if (decoded === value) break;
      value = decoded;
    } catch { break; }
  }
  return value;
};

function nestedSourceUrls(value) {
  const queue = [decodeSourceUrl(value)];
  const seen = new Set();
  for (let index = 0; index < queue.length && index < 8; index += 1) {
    const candidate = queue[index];
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    try {
      const parsed = new URL(candidate);
      for (const key of ['url', 'src', 'file', 'source', 'link']) {
        const nested = parsed.searchParams.get(key);
        if (nested && !seen.has(nested)) queue.push(decodeSourceUrl(nested));
      }
    } catch {}
  }
  return [...seen];
}

function hasConflictingMediaAssetTitle(urls, expected) {
  // Filenames such as `m3u8-proxy.m3u8` describe the transport, not the video.
  // Treating their tokens as a human title caused valid alternate routes to be
  // rejected before the player could validate them. Keep this list limited to
  // generic delivery/manifest terms; descriptive asset names still fail closed.
  const ignored = new Set(['index', 'master', 'playlist', 'stream', 'video', 'file', 'source', 'manifest', 'hls', 'm3u8', 'm3u', 'proxy', 'cdn', 'media', 'episode', 'episodes', 'ep', 'play', 'default', 'main']);
  const expectedWords = new Set([expected.canonicalTitle, ...expected.aliases]
    .flatMap(title => title.split(' ')).filter(word => word.length > 2 && !['the', 'and', 'for'].includes(word)));
  for (const value of urls) {
    let pathname;
    try { pathname = new URL(value).pathname; } catch { continue; }
    const filename = decodeSourceUrl(pathname.split('/').filter(Boolean).at(-1) || '').replace(/\.(m3u8|mp4|m4v|webm|mpd|ts)$/i, '');
    const words = canonicalTitle(filename).split(' ').filter(word => word.length > 2 && !ignored.has(word) && !/^\d+$/.test(word));
    if (!words.length || words.some(word => expectedWords.has(word))) continue;
    const compact = words.join('');
    // Ignore opaque IDs and generic/numbered media filenames. Only treat a
    // human-readable asset name as identity evidence when it conflicts.
    const looksLikeTitle = words.length > 1 || (compact.length >= 6 && compact.length <= 12 && (compact.match(/[aeiou]/g) || []).length / compact.length >= 0.25);
    if (looksLikeTitle) return true;
  }
  return false;
}

export class MetadataNormalizationService {
  normalize(item = {}) {
    const aliases = [item.original_title, item.original_name, ...(Array.isArray(item.alternative_titles) ? item.alternative_titles : [])]
      .filter(Boolean)
      .map(canonicalTitle)
      .filter(Boolean);
    return {
      tmdbId: String(item.tmdbId || item.tmdb_id || item.id || ''),
      imdbId: String(item.imdbId || item.imdb_id || ''),
      tvdbId: String(item.tvdbId || item.tvdb_id || ''),
      title: String(item.title || item.name || ''),
      canonicalTitle: canonicalTitle(item.title || item.name),
      aliases,
      year: yearFrom(item.release_date || item.first_air_date || item.year),
      type: canonicalType(item.type || item.media_type),
      season: Number(item.season ?? item.season_number) || null,
      episode: Number(item.episode ?? item.episode_number) || null
    };
  }
}

export class ContentIdentityResolver {
  constructor(normalizer = new MetadataNormalizationService()) { this.normalizer = normalizer; }
  resolve(item, episode = {}) { return this.normalizer.normalize({ ...item, ...episode }); }
  sameTitle(expected, actual) {
    return actual === expected.canonicalTitle || expected.aliases.includes(actual);
  }
}

export class EpisodeIdentityResolver {
  resolve(item, season, episode) {
    return { ...item, season: Number(season) || null, episode: Number(episode) || null };
  }
  matches(expected, source) {
    const season = Number(source?.season ?? source?.season_number);
    const episode = Number(source?.episode ?? source?.episode_number);
    return (!season || !expected.season || season === expected.season) && (!episode || !expected.episode || episode === expected.episode);
  }
}

export class PlaybackSourceValidator {
  constructor(resolver = new ContentIdentityResolver(), episodes = new EpisodeIdentityResolver()) {
    this.resolver = resolver;
    this.episodes = episodes;
  }
  inspect(source, expected) {
    const sourceId = String(source?.tmdbId || source?.tmdb_id || source?.contentId || '');
    if (sourceId && expected.tmdbId && sourceId !== expected.tmdbId) return { source, status: 'rejected', reason: 'canonical-id-mismatch' };
    const sourceType = canonicalType(source?.mediaType || source?.contentType);
    if (sourceType && expected.type && sourceType !== expected.type) return { source, status: 'rejected', reason: 'content-type-mismatch' };
    if (!this.episodes.matches(expected, source)) return { source, status: 'rejected', reason: 'episode-mismatch' };

    const urls = nestedSourceUrls(source?.url);
    for (const url of urls) {
      const disclosure = url.match(/\/([^/?#]+?)\s*\(((?:19|20)\d{2})\)(?:[/?#]|$)/i);
      if (!disclosure) continue;
      const detectedTitle = canonicalTitle(disclosure[1]);
      const detectedYear = disclosure[2] || '';
      if (!this.resolver.sameTitle(expected, detectedTitle)) return { source, status: 'rejected', reason: 'title-mismatch', detectedTitle, detectedYear };
      if (expected.year && detectedYear !== expected.year) return { source, status: 'rejected', reason: 'release-year-mismatch', detectedTitle, detectedYear };
      return { source, status: 'verified', reason: 'title-and-year-verified', detectedTitle, detectedYear };
    }
    if (hasConflictingMediaAssetTitle(urls, expected)) return { source, status: 'rejected', reason: 'asset-title-mismatch' };
    return { source, status: 'unverified', reason: 'source-identity-not-disclosed' };
  }
}

export class SourceProviderRegistry {
  constructor() { this.providers = new Map(); }
  register(provider) { if (!provider?.id || !provider?.resolve) throw new Error('Provider requires an id and resolve function'); this.providers.set(provider.id, provider); return provider; }
  list() { return [...this.providers.values()].map(({ id, label, authorized }) => ({ id, label, authorized: Boolean(authorized) })); }
}

export class StreamHealthMonitor {
  constructor({ cooldownMs = 45000, now = () => Date.now() } = {}) { this.cooldownMs = cooldownMs; this.now = now; this.history = new Map(); }
  key(source = {}) { return String(source.url || source.provider || source.server || 'unknown'); }
  clear(source = {}) { this.history.delete(this.key(source)); }
  reportSuccess(source, latency = 0) { this.history.set(this.key(source), { failures: 0, latency: Number(latency) || 0, unavailableUntil: 0, updatedAt: this.now() }); }
  reportFailure(source, error) { const key = this.key(source); const previous = this.history.get(key) || { failures: 0, latency: 0 }; const failures = previous.failures + 1; this.history.set(key, { ...previous, failures, unavailableUntil: this.now() + Math.min(this.cooldownMs * failures, this.cooldownMs * 4), error: String(error?.message || error || 'playback failure'), updatedAt: this.now() }); }
  isAvailable(source) { return Number(this.history.get(this.key(source))?.unavailableUntil || 0) <= this.now(); }
  snapshot() { return Object.fromEntries(this.history); }
  assess(source = {}, latency = 0) {
    const quality = String(source.quality || source.resolution || '').toUpperCase();
    const previous = this.history.get(this.key(source)) || {};
    return { latency: Number(latency) || previous.latency || 0, quality, healthy: Boolean(source.url) && Number(latency || 0) < 12000 && this.isAvailable(source), failures: previous.failures || 0 };
  }
}

export class SourceFallbackManager {
  select(candidates = [], attempted = new Set()) {
    const usable = candidates.filter(candidate => !attempted.has(String(candidate.source?.url || candidate.source?.provider || candidate.source?.server || '')));
    return usable.find(candidate => candidate.status === 'verified')
      || usable.find(candidate => candidate.status === 'unverified')
      || null;
  }
}

export class PlaybackDiagnostics {
  constructor() { this.entries = []; }
  record(event, details = {}) { this.entries.push({ event, details, at: new Date().toISOString() }); return this.entries.at(-1); }
  latest() { return this.entries.at(-1) || null; }
}
