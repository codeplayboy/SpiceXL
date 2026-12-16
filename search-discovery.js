const normalizeQuery = input => String(input ?? '').trim().toLowerCase();

export function readRecentSearches(storage, key = 'spicexl:recent-searches-v1') {
  try {
    const value = JSON.parse(storage.getItem(key) || '[]');
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const cleaned = value.map(item => String(item).trim()).filter(item => {
      const normalized = normalizeQuery(item);
      if (!normalized || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    }).slice(0, 5);
    if (JSON.stringify(cleaned) !== JSON.stringify(value)) {
      try { storage.setItem(key, JSON.stringify(cleaned)); } catch { /* History remains usable if storage is unavailable. */ }
    }
    return cleaned;
  } catch { return []; }
}

export function rememberSearch(storage, query, key = 'spicexl:recent-searches-v1') {
  const normalized = String(query || '').trim();
  if (!normalized) return readRecentSearches(storage, key);
  const next = [normalized, ...readRecentSearches(storage, key).filter(item => normalizeQuery(item) !== normalizeQuery(normalized))].slice(0, 5);
  try { storage.setItem(key, JSON.stringify(next)); } catch { /* Search history is optional when storage is full. */ }
  return next;
}

export function removeRecentSearch(storage, query, key = 'spicexl:recent-searches-v1') {
  const normalized = normalizeQuery(query);
  const next = readRecentSearches(storage, key).filter(item => normalizeQuery(item) !== normalized);
  try { storage.setItem(key, JSON.stringify(next)); } catch { /* Search history is optional when storage is full. */ }
  return next;
}
