const CACHE_KEY = 'spicexl:home-snapshot:v1';
const MAX_AGE_MS = 1000 * 60 * 60 * 12;
const MAX_RAIL_ITEMS = 50;
const STALE_HOME_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 30;
const CONTENT_INDEX_KEY = 'spicexl:content-index:v1';
const CONTENT_ENTRY_PREFIX = 'spicexl:content:v1:';
const CONTENT_FRESH_MS = 1000 * 60 * 60 * 6;
const CONTENT_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 30;
const CONTENT_MAX_BYTES = 1_200_000;
const CONTENT_MAX_ENTRY_BYTES = 220_000;
const CONTENT_MAX_ENTRIES = 40;
const SAFE_CONTENT_FIELDS = new Set(`id type media_type title name original_title original_name poster backdrop poster_path backdrop_path year release_date first_air_date rating vote_average vote_count popularity overview tagline genres genre_ids original_language keywords keyword tags adult runtime episode_run_time number_of_seasons number_of_episodes seasons season_number number episode_count episodes episode_number still_path still air_date status character job department profile_path profile image avatar added_at addedAt date_added dateAdded created_at createdAt published_at publishedAt catalogue_added_at catalogueAddedAt results items page total_pages totalPages total_results totalResults hasMore feedPage catalogueFeedTotalPages discoveryPage kidsFeedTotalPages __familyFeedVerified __catalogueMetadataUnavailable movie tv live series anime kids credits cast crew similar recommendations`.split(' '));

function freshHomeSnapshot(storage, now, allowStale) {
  const target = safeStorage(storage);
  if (!target) return null;
  try {
    const snapshot = JSON.parse(target.getItem(CACHE_KEY) || 'null');
    const maxAge = allowStale ? STALE_HOME_MAX_AGE_MS : MAX_AGE_MS;
    if (!snapshot?.home || !Number.isFinite(snapshot.savedAt) || now - snapshot.savedAt > maxAge) return null;
    return { home: boundedHome(snapshot.home), stale: now - snapshot.savedAt > MAX_AGE_MS, savedAt: snapshot.savedAt };
  } catch { return null; }
}

function safeStorage(storage) {
  return storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function' ? storage : null;
}

function boundedHome(home) {
  if (!home || typeof home !== 'object') return null;
  const rails = Object.fromEntries(Object.entries(home.rails || {}).map(([name, rail]) => [
    name,
    { ...rail, results: Array.isArray(rail?.results) ? rail.results.slice(0, MAX_RAIL_ITEMS) : [] }
  ]));
  return { ...home, rails };
}

export function readHomeSnapshot(storage, now = Date.now()) {
  return freshHomeSnapshot(storage, now, false)?.home || null;
}

export function readHomeSnapshotIncludingStale(storage, now = Date.now()) {
  return freshHomeSnapshot(storage, now, true);
}

export function writeHomeSnapshot(storage, home, now = Date.now()) {
  const target = safeStorage(storage);
  const bounded = boundedHome(home);
  if (!target || !bounded) return false;
  try {
    target.setItem(CACHE_KEY, JSON.stringify({ savedAt: now, home: bounded }));
    return true;
  } catch {
    // Storage is only an acceleration layer; quota or privacy restrictions must not affect playback.
    return false;
  }
}

export const homeSnapshotPolicy = Object.freeze({ cacheKey: CACHE_KEY, maxAgeMs: MAX_AGE_MS, maxRailItems: MAX_RAIL_ITEMS });

function safeContentValue(value, depth = 0) {
  if (depth > 7 || value == null || typeof value === 'function') return undefined;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 250).map(entry => safeContentValue(entry, depth + 1)).filter(entry => entry !== undefined);
  if (typeof value !== 'object') return undefined;
  const safe = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!SAFE_CONTENT_FIELDS.has(key) || /source|stream|subtitle|token|secret|authorization|embed|playback|provider|url/i.test(key)) continue;
    const normalized = safeContentValue(entry, depth + 1);
    if (normalized !== undefined) safe[key] = normalized;
  }
  return safe;
}

export class PersistentContentCache {
  constructor(storage, { now = () => Date.now(), maxBytes = CONTENT_MAX_BYTES, maxEntryBytes = CONTENT_MAX_ENTRY_BYTES, maxEntries = CONTENT_MAX_ENTRIES } = {}) {
    this.storage = safeStorage(storage);
    this.now = now;
    this.maxBytes = Math.max(1024, Number(maxBytes) || CONTENT_MAX_BYTES);
    this.maxEntryBytes = Math.min(this.maxBytes, Math.max(512, Number(maxEntryBytes) || CONTENT_MAX_ENTRY_BYTES));
    this.maxEntries = Math.max(1, Number(maxEntries) || CONTENT_MAX_ENTRIES);
  }

  #entryKey(key) { return `${CONTENT_ENTRY_PREFIX}${encodeURIComponent(String(key)).slice(0, 700)}`; }
  #index() {
    try {
      const value = JSON.parse(this.storage?.getItem(CONTENT_INDEX_KEY) || '[]');
      return Array.isArray(value) ? value.filter(item => typeof item?.key === 'string' && Number.isFinite(item.savedAt) && Number.isFinite(item.bytes)) : [];
    } catch { return []; }
  }

  read(key, now = this.now()) {
    if (!this.storage || typeof key !== 'string' || !key) return null;
    const cacheKey = this.#entryKey(key);
    try {
      const entry = JSON.parse(this.storage.getItem(cacheKey) || 'null');
      if (!entry || !Number.isFinite(entry.savedAt) || now - entry.savedAt > CONTENT_MAX_AGE_MS) {
        if (entry) this.remove(key);
        return null;
      }
      return { value: entry.value, stale: now - entry.savedAt > CONTENT_FRESH_MS };
    } catch { return null; }
  }

  write(key, value, now = this.now()) {
    if (!this.storage || typeof key !== 'string' || !key) return false;
    const safeValue = safeContentValue(value);
    if (!safeValue || typeof safeValue !== 'object') return false;
    const cacheKey = this.#entryKey(key);
    try {
      const encoded = JSON.stringify({ savedAt: now, value: safeValue });
      const bytes = encoded.length * 2;
      if (bytes > this.maxEntryBytes) return false;
      const previous = this.#index();
      for (const item of previous) if (item.storageKey === cacheKey || now - item.savedAt > CONTENT_MAX_AGE_MS) this.storage.removeItem(item.storageKey);
      let index = previous.filter(item => item.storageKey !== cacheKey && now - item.savedAt <= CONTENT_MAX_AGE_MS);
      let used = index.reduce((total, item) => total + item.bytes, 0);
      while (index.length && (index.length >= this.maxEntries || used + bytes > this.maxBytes)) {
        // Keep the rendered catalogue snapshots as the durable first-paint layer.
        // High-churn detail and discovery responses should be the first entries evicted.
        const catalogueIndex = index.findIndex(item => !item.key?.startsWith('catalogue:'));
        const [oldest] = index.splice(catalogueIndex < 0 ? 0 : catalogueIndex, 1);
        used -= oldest.bytes;
        this.storage.removeItem(oldest.storageKey);
      }
      this.storage.setItem(cacheKey, encoded);
      index.push({ storageKey: cacheKey, key, savedAt: now, bytes });
      this.storage.setItem(CONTENT_INDEX_KEY, JSON.stringify(index));
      return true;
    } catch { try { this.storage.removeItem(cacheKey); } catch { /* Best effort after quota failure. */ } return false; }
  }

  remove(key) {
    if (!this.storage) return;
    const storageKey = this.#entryKey(key);
    try {
      this.storage.removeItem(storageKey);
      this.storage.setItem(CONTENT_INDEX_KEY, JSON.stringify(this.#index().filter(item => item.storageKey !== storageKey)));
    } catch { /* Persistent storage is an acceleration layer only. */ }
  }
}

export const persistentContentCachePolicy = Object.freeze({ freshMs: CONTENT_FRESH_MS, maxAgeMs: CONTENT_MAX_AGE_MS, maxBytes: CONTENT_MAX_BYTES, maxEntryBytes: CONTENT_MAX_ENTRY_BYTES, maxEntries: CONTENT_MAX_ENTRIES });
