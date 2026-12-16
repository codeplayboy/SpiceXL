const STORAGE_KEY = 'spicexl:provider-availability:v1';
const CACHE_TTL = 1000 * 60 * 60 * 24 * 7;
const MAX_ENTRIES = 600;

const sourceCount = payload => {
  const sources = payload?.sources ?? payload?.detail?.sources;
  return Array.isArray(sources) ? sources.length : null;
};

export function classifyProviderScan(primary, alternates = []) {
  if (!primary || primary.failed) return 'unknown';
  const primaryCount = sourceCount(primary);
  if (primaryCount == null) return 'unknown';
  if (primaryCount > 0) return 'available';
  if (!Array.isArray(alternates) || alternates.some(result => !result || result.failed)) return 'unknown';
  const alternateCounts = alternates.map(sourceCount);
  if (alternateCounts.some(count => count == null)) return 'unknown';
  if (alternateCounts.some(count => count > 0)) return 'available';
  return 'unavailable';
}

export function readProviderAvailability(storage, now = Date.now()) {
  try {
    const raw = JSON.parse(storage?.getItem(STORAGE_KEY) || 'null');
    const entries = Object.entries(raw?.entries || {}).filter(([, value]) =>
      ['available', 'unavailable'].includes(value?.status) &&
      Number.isFinite(value?.checkedAt) && now - value.checkedAt <= CACHE_TTL
    ).slice(-MAX_ENTRIES);
    const clean = Object.fromEntries(entries);
    if (JSON.stringify(clean) !== JSON.stringify(raw?.entries || {})) {
      storage?.setItem(STORAGE_KEY, JSON.stringify({ entries: clean }));
    }
    return new Map(entries);
  } catch { return new Map(); }
}

export function writeProviderAvailability(storage, entries, key, status, now = Date.now()) {
  if (!storage || !key || !['available', 'unavailable'].includes(status)) return false;
  try {
    entries.set(key, { status, checkedAt: now });
    while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value);
    storage.setItem(STORAGE_KEY, JSON.stringify({ entries: Object.fromEntries(entries) }));
    return true;
  } catch { return false; }
}

export const providerAvailabilityPolicy = Object.freeze({ storageKey: STORAGE_KEY, ttlMs: CACHE_TTL, maxEntries: MAX_ENTRIES });
