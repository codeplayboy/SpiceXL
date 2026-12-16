const KEY = 'spicexl:player-preferences:v1';

export const DEFAULT_PLAYER_PREFERENCES = Object.freeze({
  playbackRate: 1,
  qualityHeight: 0,
    subtitleLanguage: '',
    audioLanguage: '',
  audioLanguageExplicit: false,
  // Stable server identity -> preferred route. This is deliberately kept
  // separate from the resume shelf, which is episode/session scoped.
  serverBySeries: Object.freeze({}),
    subtitleDelays: Object.freeze({}),
  aspectRatio: 'auto',
  subtitle: Object.freeze({
    size: 'medium',
    position: 'bottom',
    color: '#ffffff',
    background: '#000000',
    opacity: 0.72,
    outline: true,
    weight: 'normal'
  })
});

const RATE_OPTIONS = new Set([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);
const ASPECT_OPTIONS = new Set(['auto', 'fit', 'fill', 'zoom', '16:9', '4:3', '21:9']);
const SIZE_OPTIONS = new Set(['small', 'medium', 'large', 'xlarge']);
const POSITION_OPTIONS = new Set(['bottom', 'middle', 'top']);
const COLOR_OPTIONS = new Set(['#ffffff', '#f4d35e', '#8ee9ff']);
const BACKGROUND_OPTIONS = new Set(['#000000', '#07131f', 'transparent']);

function choice(value, allowed, fallback) {
  return allowed.has(value) ? value : fallback;
}

export function normalizePlayerPreferences(value = {}) {
  const subtitle = value?.subtitle || {};
  const opacity = Number(subtitle.opacity);
  const subtitleDelays = {};
  if (value.subtitleDelays && typeof value.subtitleDelays === 'object' && !Array.isArray(value.subtitleDelays)) {
    for (const [key, raw] of Object.entries(value.subtitleDelays).slice(-100)) {
      if (!/^sub-[a-z0-9]{1,12}$/.test(key) || !Number.isFinite(Number(raw))) continue;
      subtitleDelays[key] = Math.max(-10000, Math.min(10000, Math.round(Number(raw) / 250) * 250));
    }
  }
  const serverBySeries = {};
  if (value.serverBySeries && typeof value.serverBySeries === 'object' && !Array.isArray(value.serverBySeries)) {
    for (const [seriesKey, serverKey] of Object.entries(value.serverBySeries).slice(-200)) {
      if (!seriesKey || typeof serverKey !== 'string' || !serverKey.trim()) continue;
      serverBySeries[String(seriesKey).slice(0, 160)] = serverKey.trim().slice(0, 240);
    }
  }
  return {
    playbackRate: RATE_OPTIONS.has(Number(value.playbackRate)) ? Number(value.playbackRate) : 1,
    qualityHeight: Number.isInteger(Number(value.qualityHeight)) && Number(value.qualityHeight) > 0 ? Number(value.qualityHeight) : 0,
    subtitleLanguage: typeof value.subtitleLanguage === 'string' ? value.subtitleLanguage.slice(0, 24) : '',
    audioLanguage: typeof value.audioLanguage === 'string' ? value.audioLanguage.slice(0, 24) : '',
    audioLanguageExplicit: value.audioLanguageExplicit === true,
    serverBySeries,
    subtitleDelays,
    aspectRatio: choice(value.aspectRatio, ASPECT_OPTIONS, 'auto'),
    subtitle: {
      size: choice(subtitle.size, SIZE_OPTIONS, 'medium'),
      position: choice(subtitle.position, POSITION_OPTIONS, 'bottom'),
      color: choice(subtitle.color, COLOR_OPTIONS, '#ffffff'),
      background: choice(subtitle.background, BACKGROUND_OPTIONS, '#000000'),
      opacity: Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 0.72,
      outline: subtitle.outline !== false,
      weight: subtitle.weight === 'bold' ? 'bold' : 'normal'
    }
  };
}

export function preferredServerForSeries(preferences, seriesKey) {
  const key = String(seriesKey || '').trim();
  if (!key) return '';
  return String(preferences?.serverBySeries?.[key] || '').trim();
}

export function rememberServerForSeries(preferences, seriesKey, serverKey) {
  const key = String(seriesKey || '').trim();
  const value = String(serverKey || '').trim();
  if (!key || !value) return normalizePlayerPreferences(preferences);
  return normalizePlayerPreferences({
    ...preferences,
    serverBySeries: { ...(preferences?.serverBySeries || {}), [key]: value }
  });
}

function stableHash(value) {
  let result = 2166136261;
  for (const char of String(value)) result = Math.imul(result ^ char.charCodeAt(0), 16777619);
  return (result >>> 0).toString(36);
}

export function subtitleSourceIdentity(source) {
  let mediaIdentity = '';
  try {
    const url = new URL(String(source?.url || ''));
    mediaIdentity = `${url.host.toLowerCase()}${url.pathname}`;
  } catch {}
  return [source?.provider, source?.server, source?.routeName, mediaIdentity].filter(Boolean).join('|').toLowerCase();
}

export function subtitleTimingKey(contentId, source, trackId) {
  const sourceIdentity = subtitleSourceIdentity(source);
  return `sub-${stableHash(`${contentId || ''}|${sourceIdentity}|${trackId || ''}`)}`;
}

export function subtitleDelayFor(preferences, key) {
  return Number(preferences?.subtitleDelays?.[key]) || 0;
}

export function updateSubtitleDelay(preferences, key, milliseconds) {
  const value = Math.max(-10000, Math.min(10000, Math.round((Number(milliseconds) || 0) / 250) * 250));
  const subtitleDelays = { ...(preferences?.subtitleDelays || {}) };
  // Store zero explicitly so reset is preserved for this title/source/track.
  subtitleDelays[key] = value;
  return normalizePlayerPreferences({ ...preferences, subtitleDelays });
}

export function readPlayerPreferences(storage = globalThis.localStorage) {
  try {
    return normalizePlayerPreferences(JSON.parse(storage.getItem(KEY) || '{}'));
  } catch {
    return normalizePlayerPreferences();
  }
}

export function writePlayerPreferences(storage = globalThis.localStorage, value = {}) {
  const preferences = normalizePlayerPreferences(value);
  try {
    storage.setItem(KEY, JSON.stringify(preferences));
  } catch {
    // Playback remains usable if WebView storage is temporarily unavailable.
  }
  return preferences;
}
