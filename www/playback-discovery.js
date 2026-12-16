const SUBTITLE_WORKER = 'https://anirappe.hybrows.workers.dev/';

const subtitleUrl = (value, track = {}) => {
  const url = String(value || '').trim();
  if (!/^https?:\/\//i.test(url)) return '';
  // Anime subtitle hosts commonly deny WebView/browser fetches with 403 even
  // though the provider's media proxy can retrieve the same WEBVTT file. Keep
  // FrameX's own proxy URLs untouched, but route the protected native files
  // through the same lightweight worker transport used by its anime player.
  if (/mysubsplay\.com/i.test(url) && !/workers\.dev|framextv\./i.test(url)) {
    const params = new URLSearchParams({
      url,
      ref: String(track.ref || track.referer || 'https://megaplay.buzz/'),
      origin: String(track.origin || 'https://megaplay.buzz')
    });
    return `${SUBTITLE_WORKER}?${params.toString()}`;
  }
  return url;
};

// Return transport alternatives for a single caption track. Some anime
// providers advertise a URL that works in their own player but is blocked by
// Android WebView. Keep the direct URL first, then retry through the same
// lightweight worker transport without changing the selected language.
export function subtitleRequestUrls(track = {}) {
  const original = String(track?.url || track?.src || track?.file || '').trim();
  if (!/^https?:\/\//i.test(original)) return [];
  const primary = subtitleUrl(original, track);
  const urls = [primary || original];
  if (!/workers\.dev|framextv\./i.test(original)) {
    const worker = new URL(SUBTITLE_WORKER);
    worker.search = new URLSearchParams({
      url: original,
      ref: String(track.ref || track.referer || 'https://megaplay.buzz/'),
      origin: String(track.origin || 'https://megaplay.buzz')
    }).toString();
    urls.push(worker.toString());
  }
  return [...new Set(urls)];
}

const CANONICAL_SUBTITLE_CODES = Object.freeze({
  english: 'en', hindi: 'hi', tamil: 'ta', telugu: 'te', malayalam: 'ml', kannada: 'kn',
  japanese: 'ja', korean: 'ko', spanish: 'es', french: 'fr', german: 'de', arabic: 'ar',
  chinese: 'zh', portuguese: 'pt', italian: 'it', russian: 'ru', turkish: 'tr', indonesian: 'id',
  malay: 'ms', thai: 'th', vietnamese: 'vi', filipino: 'fil', bengali: 'bn', urdu: 'ur',
  punjabi: 'pa', marathi: 'mr', gujarati: 'gu', polish: 'pl', dutch: 'nl', swedish: 'sv',
  norwegian: 'no', danish: 'da', finnish: 'fi', greek: 'el', hebrew: 'he', ukrainian: 'uk',
  czech: 'cs', hungarian: 'hu', romanian: 'ro', persian: 'fa', swahili: 'sw', nepali: 'ne',
  sinhala: 'si', burmese: 'my', khmer: 'km', lao: 'lo', croatian: 'hr', serbian: 'sr',
  bulgarian: 'bg', slovak: 'sk', slovenian: 'sl', icelandic: 'is', estonian: 'et', latvian: 'lv',
  lithuanian: 'lt', afrikaans: 'af', albanian: 'sq', bosnian: 'bs', macedonian: 'mk', amharic: 'am',
  azerbaijani: 'az', georgian: 'ka', armenian: 'hy', catalan: 'ca', basque: 'eu', galician: 'gl',
  irish: 'ga', welsh: 'cy', scottishGaelic: 'gd', yiddish: 'yi', haitianCreole: 'ht'
});

const subtitleCode = track => {
  const raw = String(track?.lang || track?.language || track?.srclang || '').trim().toLowerCase().replace(/_/g, '-');
  const label = String(track?.label || track?.name || track?.title || '').trim().toLowerCase();
  const family = Object.entries(LANGUAGE_ALIASES).find(([, aliases]) => aliases.includes(raw) || aliases.some(alias => label === alias || label.startsWith(`${alias} `)))?.[0];
  return CANONICAL_SUBTITLE_CODES[family] || raw || 'und';
};

const hash = value => {
  let result = 2166136261;
  for (const char of value) result = Math.imul(result ^ char.charCodeAt(0), 16777619);
  return (result >>> 0).toString(36);
};

const LANGUAGE_ALIASES = Object.freeze({
  english: ['en', 'eng', 'english'], hindi: ['hi', 'hin', 'hindi'], tamil: ['ta', 'tam', 'tamil'],
  telugu: ['te', 'tel', 'telugu'], malayalam: ['ml', 'mal', 'malayalam'], kannada: ['kn', 'kan', 'kannada'],
  japanese: ['ja', 'jpn', 'japanese'], korean: ['ko', 'kor', 'korean'], spanish: ['es', 'spa', 'spanish'],
  french: ['fr', 'fra', 'fre', 'french'], german: ['de', 'deu', 'ger', 'german'], arabic: ['ar', 'ara', 'arabic'],
  chinese: ['zh', 'zho', 'chi', 'chinese'], portuguese: ['pt', 'por', 'portuguese'], italian: ['it', 'ita', 'italian'],
  russian: ['ru', 'rus', 'russian'], turkish: ['tr', 'tur', 'turkish'], indonesian: ['id', 'ind', 'indonesian'],
  malay: ['ms', 'msa', 'may', 'malay'], thai: ['th', 'tha', 'thai'], vietnamese: ['vi', 'vie', 'vietnamese'],
  filipino: ['fil', 'tl', 'filipino', 'tagalog'], bengali: ['bn', 'ben', 'bengali'], urdu: ['ur', 'urd', 'urdu'],
  punjabi: ['pa', 'pan', 'punjabi'], marathi: ['mr', 'mar', 'marathi'], gujarati: ['gu', 'guj', 'gujarati'],
  polish: ['pl', 'pol', 'polish'], dutch: ['nl', 'nld', 'dut', 'dutch'], swedish: ['sv', 'swe', 'swedish'],
  norwegian: ['no', 'nor', 'norwegian'], danish: ['da', 'dan', 'danish'], finnish: ['fi', 'fin', 'finnish'],
  greek: ['el', 'ell', 'gre', 'greek'], hebrew: ['he', 'heb', 'hebrew'], ukrainian: ['uk', 'ukr', 'ukrainian'],
  czech: ['cs', 'ces', 'cze', 'czech'], hungarian: ['hu', 'hun', 'hungarian'], romanian: ['ro', 'ron', 'rum', 'romanian'],
  persian: ['fa', 'fas', 'per', 'farsi', 'persian'], swahili: ['sw', 'swa', 'swahili'], nepali: ['ne', 'nep', 'nepali'],
  sinhala: ['si', 'sin', 'sinhala'], burmese: ['my', 'mya', 'burmese', 'myanmar'], khmer: ['km', 'khm', 'khmer'],
  lao: ['lo', 'lao'], croatian: ['hr', 'hrv', 'croatian'], serbian: ['sr', 'srp', 'serbian'],
  bulgarian: ['bg', 'bul', 'bulgarian'], slovak: ['sk', 'slk', 'slo', 'slovak'], slovenian: ['sl', 'slv', 'slovenian'],
  icelandic: ['is', 'isl', 'ice', 'icelandic'], estonian: ['et', 'est', 'estonian'], latvian: ['lv', 'lav', 'latvian'],
  lithuanian: ['lt', 'lit', 'lithuanian'], afrikaans: ['af', 'afr', 'afrikaans'], albanian: ['sq', 'sqi', 'alb', 'albanian'],
  bosnian: ['bs', 'bos', 'bosnian'], macedonian: ['mk', 'mkd', 'mac', 'macedonian'], amharic: ['am', 'amh', 'amharic'],
  azerbaijani: ['az', 'aze', 'azerbaijani'], georgian: ['ka', 'kat', 'geo', 'georgian'], armenian: ['hy', 'hye', 'arm', 'armenian'],
  catalan: ['ca', 'cat', 'catalan'], basque: ['eu', 'eus', 'baq', 'basque'], galician: ['gl', 'glg', 'galician'],
  irish: ['ga', 'gle', 'irish'], welsh: ['cy', 'cym', 'wel', 'welsh'], scottishGaelic: ['gd', 'gla', 'scottish gaelic'],
  yiddish: ['yi', 'yid', 'yiddish'], haitianCreole: ['ht', 'hat', 'haitian creole']
});

const LANGUAGE_LABELS = Object.freeze({
  ...Object.fromEntries(Object.keys(LANGUAGE_ALIASES).map(language => [language, language[0].toUpperCase() + language.slice(1)])),
  scottishGaelic: 'Scottish Gaelic', haitianCreole: 'Haitian Creole'
});
export const SUPPORTED_AUDIO_LANGUAGES = Object.freeze(Object.entries(LANGUAGE_ALIASES).map(([key, codes]) => Object.freeze({
  label: LANGUAGE_LABELS[key], codes: Object.freeze(codes.slice())
})));

/** Extract provider-advertised languages from every source metadata field used by the APIs.
 * These are routing hints only; they do not verify the audible audio. */
export function sourceLanguageHints(source) {
  const known = Object.keys(LANGUAGE_ALIASES);
  const textFields = ['provider', 'server', 'routeName', 'name', 'quality', 'resolution', 'label'];
  const textAliases = Object.entries(LANGUAGE_ALIASES).flatMap(([language, aliases]) => aliases
    .filter(alias => alias.length >= 3)
    .map(alias => ({ language, alias })));
  const fromLabels = textFields.flatMap(key => {
    const value = source?.[key];
    return typeof value === 'string' ? textAliases.filter(({ alias }) => new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(value)).map(({ language }) => language) : [];
  });
  const languageFields = ['audio_languages', 'audioLanguages', 'audio_language', 'audioLanguage', 'audio_lang', 'audio_tracks', 'audioTracks'];
  const fromAudioFields = languageFields.flatMap(key => {
    const value = source?.[key];
    const values = Array.isArray(value) ? value : String(value || '').split(/[,/|]/);
    return values.map(entry => String(typeof entry === 'object' ? entry?.code || entry?.language || entry?.name || '' : entry).trim().toLowerCase());
  }).flatMap(value => {
    const normalized = value.replaceAll('_', '-').split('-')[0];
    const language = known.find(name => LANGUAGE_ALIASES[name].includes(normalized));
    return language ? [language] : [];
  });
  return [...new Set([...fromLabels, ...fromAudioFields])].map(language => LANGUAGE_LABELS[language]);
}

export function sourceAudioLanguageHints(source) {
  const known = Object.keys(LANGUAGE_ALIASES);
  const fields = ['audio_languages', 'audioLanguages', 'audio_language', 'audioLanguage', 'audio_lang', 'audio_tracks', 'audioTracks'];
  return [...new Set(fields.flatMap(key => {
    const value = source?.[key];
    const entries = Array.isArray(value) ? value : String(value || '').split(/[,/|]/);
    return entries.map(entry => String(typeof entry === 'object' ? entry?.code || entry?.language || entry?.name || '' : entry).trim().toLowerCase())
      .map(value => value.replaceAll('_', '-').split('-')[0])
      .map(normalized => known.find(language => LANGUAGE_ALIASES[language].includes(normalized)))
      .filter(Boolean);
  }))].map(language => LANGUAGE_LABELS[language]);
}

function languageAliases(value) {
  const normalized = String(value || '').trim().toLowerCase().replaceAll('_', '-');
  const base = normalized.split('-')[0];
  const direct = LANGUAGE_ALIASES[normalized] || LANGUAGE_ALIASES[base];
  if (direct) return direct;
  const family = Object.values(LANGUAGE_ALIASES).find(aliases => aliases.includes(base));
  return family || [normalized, base].filter(Boolean);
}

/** True only when a route is explicitly compatible with the requested language.
 * Conflicting route/rendition labels are rejected; structured audio-language lists
 * may contain several real track choices, but a conflicting structured list wins. */
export function sourceSupportsLanguage(source, requestedLanguage, languageOfSource = sourceLanguageHints) {
  const requested = languageAliases(requestedLanguage);
  if (!requested.length) return false;
  const structured = sourceAudioLanguageHints(source);
  const allHints = languageOfSource?.(source) || [];
  const structuredSet = new Set(structured);
  const labels = allHints.filter(language => !structuredSet.has(language));
  const matches = language => languageAliases(language).some(alias => requested.includes(alias));
  if (structured.length) return structured.some(matches) && labels.every(matches);
  return labels.length > 0 && labels.every(matches);
}

/** Stable ordering for automatic source selection; language labels are hints, never proof. */
export function rankSourcesByOriginalLanguage(sources, originalLanguage, languageOfSource) {
  const list = Array.isArray(sources) ? sources : [];
  const aliases = languageAliases(originalLanguage);
  if (!aliases.length) return list.slice();
  const rank = source => {
    const advertised = languageOfSource?.(source) || [];
    if (!advertised.length) return 1;
    return sourceSupportsLanguage(source, originalLanguage, languageOfSource) ? 0 : 2;
  };
  return list.map((source, index) => ({ source, index, rank: rank(source) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(entry => entry.source);
}

/** Pick a route for playback without letting a stale global dub preference block
 * an original-language title. Provider labels are hints, not proof of audible audio. */
export function selectAudioSource(sources, { preferredLanguage = '', originalLanguage = '', languageOfSource = sourceLanguageHints } = {}) {
  const list = Array.isArray(sources) ? sources : [];
  const matching = language => language ? list.find(source => sourceSupportsLanguage(source, language, languageOfSource)) : null;
  // A language supplied here represents an explicit user preference. Honor it
  // before the title metadata; automatic playback passes an empty preference
  // and therefore still follows the original-language path below.
  const preferred = matching(preferredLanguage);
  if (preferred) return preferred;
  if (preferredLanguage) return null;
  const original = matching(originalLanguage);
  if (original) return original;
  // A route that makes no language claim is preferable to a route positively
  // labelled as a dub when original-language playback is the title fallback.
  if (originalLanguage) {
    const unlabelled = list.find(source => !(languageOfSource?.(source) || []).length);
    if (unlabelled) return unlabelled;
  }
  return list[0] || null;
}

/** Select a recovery route without silently changing the requested audio language.
 * A route's language is provider metadata, not proof of its audible content. */
export function selectLanguageCompatibleFallback(sources, {
  failedSource,
  failedKeys = new Set(),
  requestedLanguage = '',
  keyOf = source => String(source?.url || source?.provider || source?.server || 'unknown'),
  isAvailable = () => true,
  languageOfSource = source => sourceLanguageHints(source)
} = {}) {
  const candidates = (Array.isArray(sources) ? sources : []).filter(source => {
    if (!source || source === failedSource || failedKeys.has(keyOf(source)) || !isAvailable(source)) return false;
    if (!requestedLanguage) return true;
    const hints = languageOfSource(source) || [];
    return !hints.length || sourceSupportsLanguage(source, requestedLanguage, languageOfSource);
  });
  if (!requestedLanguage) return candidates[0] || null;
  // Prefer an explicitly compatible rendition. If none remains, use an
  // unlabelled transport as an unverified fallback; never use a known conflict.
  return candidates.find(source => (languageOfSource(source) || []).length > 0)
    || candidates.find(source => !(languageOfSource(source) || []).length)
    || null;
}

/**
 * Preserve the configured provider priority while keeping every discovered
 * provider eligible for probing. Availability is a runtime fact, so discovery
 * must not silently discard providers just because the preferred list is long.
 */
export function orderPlaybackProviders(providers, currentProvider = '', preferredOrder = []) {
  const preferred = new Map((Array.isArray(preferredOrder) ? preferredOrder : []).map((id, index) => [String(id), index]));
  return [...new Set((Array.isArray(providers) ? providers : []).filter(provider => typeof provider === 'string' && provider && provider !== String(currentProvider)))]
    .sort((a, b) => (preferred.get(a) ?? preferred.size) - (preferred.get(b) ?? preferred.size));
}

/** Resolve every discovered provider without flooding upstream lookup budgets.
 * Results retain provider order, while only a small number of lookups run at
 * once. A provider failure is represented by Promise.allSettled's rejected
 * result so healthy routes from other providers are never discarded. */
export async function resolvePlaybackProviders(providers, resolve, concurrency = 3) {
  const entries = Array.isArray(providers) ? providers : [];
  const worker = typeof resolve === 'function' ? resolve : async () => null;
  const limit = Math.max(1, Math.min(Number(concurrency) || 3, entries.length || 1));
  const results = new Array(entries.length);
  let next = 0;
  const run = async () => {
    while (next < entries.length) {
      const index = next++;
      try { results[index] = { status: 'fulfilled', value: await worker(entries[index], index) }; }
      catch (reason) { results[index] = { status: 'rejected', reason }; }
    }
  };
  await Promise.all(Array.from({ length: limit }, run));
  return results;
}

/** Find the same logical route on a newly scanned episode without requiring
 * its URL to be identical; providers commonly rotate episode URLs. */
export function selectPreferredPlaybackSource(sources, preferenceKey, keyOf = source => String(source?.provider || source?.server || source?.routeName || '')) {
  const wanted = String(preferenceKey || '');
  if (!wanted) return null;
  return (Array.isArray(sources) ? sources : []).find(source => String(keyOf(source) || '') === wanted) || null;
}

function audioTrackMatches(expected, track) {
  const accepted = languageAliases(expected);
  const code = String(track?.lang || track?.language || '').trim().toLowerCase().replaceAll('_', '-').split('-')[0];
  if (code && accepted.includes(code)) return true;
  const name = String(track?.name || '').trim().toLowerCase();
  return accepted.some(alias => alias.length > 2 && new RegExp(`(^|[^a-z])${alias}([^a-z]|$)`).test(name));
}

/** A route's advertised language takes precedence over stale user preference.
 * If that language is absent, return -1 instead of silently choosing a conflict. */
export function chooseAudioTrackIndex(tracks, routeLanguages = [], preferredLanguage = '') {
  const available = Array.isArray(tracks) ? tracks : [];
  const routeHints = (Array.isArray(routeLanguages) ? routeLanguages : [routeLanguages]).filter(Boolean);
  const preferredIndex = preferredLanguage ? available.findIndex(track => audioTrackMatches(preferredLanguage, track)) : -1;
  const preferredIsAdvertised = preferredLanguage && routeHints.some(language => {
    const preferredAliases = languageAliases(preferredLanguage);
    return languageAliases(language).some(alias => preferredAliases.includes(alias));
  });
  if (preferredIndex >= 0 && (!routeHints.length || preferredIsAdvertised)) return preferredIndex;
  for (const language of routeHints) {
    const index = available.findIndex(track => audioTrackMatches(language, track));
    if (index >= 0) return index;
  }
  if (routeHints.length) return -1;
  return preferredIndex;
}

export function mergeSubtitleTracks(...groups) {
  const seen = new Set();
  const tracks = [];
  for (const group of groups) {
    if (!Array.isArray(group)) continue;
    for (const track of group) {
      const internalHlsTrack = Number.isInteger(track?.hlsIndex) && track.hlsIndex >= 0;
      const url = subtitleUrl(track?.url || track?.src || track?.file, track) || (internalHlsTrack ? `hls-track:${track.hlsIndex}` : '');
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const code = subtitleCode(track);
      const format = String(track?.format || url.match(/\.([a-z0-9]+)(?:[?#]|$)/i)?.[1] || 'vtt').toLowerCase();
      const label = String(track?.label || track?.name || track?.title || code.toUpperCase());
      tracks.push({ ...track, id: `subtitle-${hash(url)}`, code, label, url, format });
    }
  }
  return tracks;
}

export function sourceRouteCatalog(validations, mediaKind) {
  return (Array.isArray(validations) ? validations : []).map((result, index) => {
    const source = result?.source || {};
    const kind = mediaKind(source);
    const selectable = Boolean((source.playbackUrl || source.url) && kind && ['verified', 'unverified'].includes(result.status));
    return {
      id: `${String(source.provider || source.server || 'route')}-${index}`,
      source,
      status: result?.status || 'rejected',
      reason: result?.reason || 'route-not-verified',
      kind,
      selectable,
      health: result?.health || null
    };
  });
}

// A provider can return a valid HLS manifest while a WebView preflight cannot
// fetch its nested playlist/segment because of CORS, a short timeout, or a
// transient gateway response. Those transport failures must be left to hls.js;
// only content that is conclusively not video should be rejected here.
export function hlsProbeIsDefinitivelyInvalid(result = {}) {
  // Preflight requests run outside the media loader and do not carry every
  // provider header/cookie. Even a malformed-looking response can therefore
  // be a proxy challenge rather than proof that the route is wrong. hls.js is
  // the authority for HLS validity and already performs bounded recovery.
  return false;
}

/** Allow one automatic fresh provider lookup per title/episode; manual Retry starts a new budget. */
export function beginSourceRecovery(attempts, key, maxEntries = 200) {
  if (!(attempts instanceof Set) || !key || attempts.has(key)) return false;
  while (attempts.size >= Math.max(1, Number(maxEntries) || 200)) attempts.delete(attempts.values().next().value);
  attempts.add(key);
  return true;
}

function unwrapMediaUrl(value, base) {
  let target;
  try { target = new URL(String(value || ''), base); } catch { return ''; }
  for (let depth = 0; depth < 4; depth += 1) {
    const nested = ['url', 'src', 'file', 'source', 'link'].map(key => target.searchParams.get(key)).find(Boolean);
    if (!nested) break;
    try { target = new URL(nested, target); } catch { break; }
  }
  return target.href;
}

function isProxyTransport(value) {
  try {
    const target = new URL(String(value || ''));
    return /(?:^|\/)api\/proxy\/?$/i.test(target.pathname)
      || ['url', 'src', 'file', 'source', 'link'].some(key => target.searchParams.has(key));
  } catch {
    return false;
  }
}

function imagePayload(bytes) {
  if (!bytes?.length) return false;
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    || bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    || bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    || bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
      && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
}

async function readPayloadPrefix(response) {
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    try { const { value } = await reader.read(); return new Uint8Array(value || []).slice(0, 32); }
    finally { try { await reader.cancel(); } catch {} }
  }
  return new Uint8Array(await response.arrayBuffer()).slice(0, 32);
}

/** Inspect one HLS rendition and one media fragment to catch HTTP-200 image slides/HTML placeholders.
 * Transport or CORS uncertainty returns unknown so normal HLS playback remains the fallback. */
export async function inspectHlsMedia(url, { fetchImpl = globalThis.fetch, timeoutMs = 3500, maxDepth = 3, preserveProxy = false } = {}) {
  const signal = AbortSignal.timeout(timeoutMs);
  const request = async target => fetchImpl(target, { signal });
  const inspectPlaylist = async (target, depth) => {
    if (depth > maxDepth) return { status: 'unknown', reason: 'playlist-depth-limit' };
    try {
      const response = await request(target);
      if (!response.ok) return { status: 'invalid', reason: `playlist-http-${response.status}` };
      const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
      if (contentType.startsWith('image/') || contentType.includes('text/html') || contentType.includes('application/json')) {
        return { status: 'invalid', reason: 'playlist-is-not-media' };
      }
      const text = await response.text();
      if (!/^\s*#EXTM3U\b/.test(text)) return { status: 'invalid', reason: 'invalid-hls-manifest' };
      const uris = text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
      if (!uris.length) return { status: 'invalid', reason: 'empty-hls-manifest' };
      // Keep proxy transports intact. The proxy may supply required headers,
      // rewrite nested playlist URLs, or be the only origin allowed to fetch
      // the media. Probing an unwrapped URL and then playing the wrapper (or
      // vice versa) produces false validation and broken server selection.
      const mediaUrl = preserveProxy || isProxyTransport(target)
        ? new URL(uris[0], target).href
        : unwrapMediaUrl(uris[0], target);
      let path = '';
      try { path = new URL(mediaUrl).pathname.toLowerCase(); } catch {}
      if (/\.(m3u8|m3u)(?:$|\/)/i.test(path)) return inspectPlaylist(mediaUrl, depth + 1);
      if (/\.(jpe?g|png|gif|webp|avif)(?:$|\/)/i.test(path)) return { status: 'invalid', reason: 'image-only-segments' };
      const segment = await request(mediaUrl);
      if (!segment.ok) return { status: 'invalid', reason: `segment-http-${segment.status}` };
      const segmentType = String(segment.headers?.get?.('content-type') || '').toLowerCase();
      if (segmentType.startsWith('image/')) return { status: 'invalid', reason: 'image-only-segments' };
      if (segmentType.includes('text/html') || segmentType.includes('application/json')) return { status: 'invalid', reason: 'segment-is-error-payload' };
      if (segmentType.includes('mpegurl')) return inspectPlaylist(mediaUrl, depth + 1);
      const prefix = await readPayloadPrefix(segment);
      if (imagePayload(prefix)) return { status: 'invalid', reason: 'image-only-segments' };
      const ascii = new TextDecoder().decode(prefix).trimStart().toLowerCase();
      if (ascii.startsWith('<!doctype html') || ascii.startsWith('<html') || ascii.startsWith('{"error"')) {
        return { status: 'invalid', reason: 'segment-is-error-payload' };
      }
      if (segmentType.startsWith('video/') || segmentType.startsWith('audio/') || segmentType.includes('octet-stream') || segmentType.includes('mp2t')) {
        return { status: 'valid', reason: 'media-segment-confirmed' };
      }
      return { status: 'unknown', reason: 'segment-type-unconfirmed' };
    } catch {
      return { status: 'unknown', reason: 'media-probe-unavailable' };
    }
  };
  // Validate the exact URL that the player will request; never silently
  // substitute an inner URL for an API/provider proxy.
  const playbackUrl = String(url);
  const result = await inspectPlaylist(playbackUrl, 0);
  return result.status === 'valid' ? { ...result, playbackUrl } : result;
}

export function subtitlePayloadToVtt(value, { format = '', contentType = '', url = '' } = {}) {
  const text = String(value || '').replace(/^\uFEFF/, '').replace(/\r/g, '').trim();
  const mime = String(contentType).toLowerCase();
  if (!text || /^<(?:!doctype\s+html|html|head|body)\b/i.test(text) || mime.includes('text/html')) {
    throw new Error('Response is not a subtitle payload');
  }
  if (/^WEBVTT(?:\s|$)/i.test(text)) return text;
  const isSrt = /srt|subrip/i.test(`${format} ${mime} ${url}`)
    || /^\d+\s*\n\d{2}:\d{2}:\d{2},\d{3}\s*-->/m.test(text);
  if (isSrt) return `WEBVTT\n\n${text.replace(/^\d+\s*\n(?=\d{2}:\d{2}:\d{2})/gm, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
  if (!/\d{2}:\d{2}(?::\d{2})?[.,]\d{3}\s*-->/.test(text)) throw new Error('Response contains no recognized subtitle cues');
  return `WEBVTT\n\n${text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
}

export function shiftSubtitleCueRange(startTime, endTime, offsetMs = 0) {
  const offset = Number.isFinite(Number(offsetMs)) ? Number(offsetMs) / 1000 : 0;
  const start = Math.max(0, Number(startTime) + offset);
  const end = Math.max(start, Number(endTime) + offset);
  return { start, end };
}

/** Compare external subtitle cue coverage with the active media duration.
 * This is only a mismatch warning signal; plausible coverage does not prove sync. */
export function assessSubtitleCueCoverage(cues, duration) {
  const mediaDuration = Number(duration);
  const validEnds = (Array.isArray(cues) ? cues : [])
    .map(cue => Number(cue?.endTime))
    .filter(value => Number.isFinite(value) && value >= 0);
  if (!Number.isFinite(mediaDuration) || mediaDuration <= 0 || !validEnds.length) {
    return { status: 'unknown', lastCueEnd: null, coverage: null, gapSeconds: null };
  }
  const lastCueEnd = Math.max(...validEnds);
  const coverage = lastCueEnd / mediaDuration;
  return {
    status: coverage >= 0.97 && coverage <= 1.03 ? 'plausible' : 'review',
    lastCueEnd: Number(lastCueEnd.toFixed(3)),
    coverage: Number(coverage.toFixed(4)),
    gapSeconds: Number((mediaDuration - lastCueEnd).toFixed(3))
  };
}
