const STORAGE_KEY = 'spicexl:dynamic-features:v1';
const SYNC_VERSION = 1;

const safeJson = (value, fallback) => {
  try { return JSON.parse(value); } catch { return fallback; }
};
const readState = () => {
  try { return safeJson(localStorage.getItem(STORAGE_KEY) || '{}', {}); } catch { return {}; }
};
const writeState = value => {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); } catch { /* quota is optional */ }
};
const text = value => String(value || '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
const stableId = item => `${String(item?.type || 'movie').toLowerCase()}:${String(item?.id || '')}`;
const unique = items => [...new Map((Array.isArray(items) ? items : []).filter(item => item?.id).map(item => [stableId(item), item])).values()];
const releaseDate = item => String(item?.release_date || item?.first_air_date || item?.catalogue_added_at || '').slice(0, 10);
const releaseDateLabel = item => {
  const date = releaseDate(item);
  if (!date) return 'Verified signal date unavailable';
  if (item?.release_date || item?.first_air_date) return `Released ${date}`;
  if (item?.catalogue_added_at) return `Catalogue signal ${date}`;
  return `Verified signal ${date}`;
};
const mediaLabel = item => String(item?.type || item?.media_type || 'movie').toLowerCase() === 'tv' ? 'SERIES' : String(item?.type || item?.media_type || 'MOVIE').toUpperCase();

function encodeEnvelope(value) {
  const json = JSON.stringify(value);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}
function decodeEnvelope(value) {
  const normalized = String(value || '').replaceAll('-', '+').replaceAll('_', '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function createDynamicFeatureController({
  getState,
  getHome,
  getShelf,
  getPlayerPreferences,
  saveShelf,
  refreshReleases,
  recoverPlayback,
  onSyncImport
} = {}) {
  const persisted = readState();
  const runtime = {
    radar: Array.isArray(persisted.radar) ? persisted.radar : [],
    events: Array.isArray(persisted.events) ? persisted.events.slice(0, 24) : [],
    lastReleaseSignature: String(persisted.lastReleaseSignature || ''),
    pollTimer: 0,
    pollPending: false,
    panelOpen: false,
    playback: { video: null, handlers: null, stalls: 0, lastStall: 0, recoveryTimer: 0 },
    introButtonBound: false
  };

  const persist = () => writeState({
    radar: runtime.radar.slice(0, 24),
    events: runtime.events.slice(0, 24),
    lastReleaseSignature: runtime.lastReleaseSignature
  });
  const allHomeItems = () => {
    const home = getHome?.() || {};
    const rails = Object.values(home.rails || {}).flatMap(rail => rail?.results || []);
    return unique([home.hero, ...rails].filter(Boolean));
  };
  const addEvent = (kind, item, detail) => {
    const event = { id: `${kind}:${stableId(item)}:${releaseDate(item)}`, kind, title: item?.title || 'Catalogue signal', detail, at: Date.now() };
    runtime.events = [event, ...runtime.events.filter(existing => existing.id !== event.id)].slice(0, 24);
  };
  const reconcileRadar = (items, { announce = true } = {}) => {
    const incoming = unique(items).filter(item => item.poster || item.backdrop).sort((a, b) => releaseDate(b).localeCompare(releaseDate(a)));
    const previous = new Set(runtime.radar.map(stableId));
    const fresh = incoming.filter(item => !previous.has(stableId(item)));
    if (announce) fresh.slice(0, 8).forEach(item => addEvent('release', item, 'Verified release signal staged for the next catalogue snapshot.'));
    runtime.radar = incoming.slice(0, 24);
    runtime.lastReleaseSignature = runtime.radar.map(item => `${stableId(item)}:${releaseDate(item)}`).join('|');
    persist();
    return fresh;
  };
  const contextualHome = () => {
    const state = getState?.() || {};
    const unfinished = state.shelf?.playbackPosition && Object.keys(state.shelf.playbackPosition).length;
    const hour = new Date().getHours();
    const context = unfinished ? 'resume' : hour >= 18 || hour < 6 ? 'night' : 'day';
    const root = document.querySelector('.home-reference');
    if (root) {
      root.dataset.cinematicContext = context;
      const status = root.querySelector('.stage-status');
      if (status && !status.dataset.dynamicContext) {
        status.dataset.dynamicContext = 'true';
        status.insertAdjacentText('beforeend', context === 'resume' ? ' · Resume signal' : context === 'night' ? ' · Night signal' : ' · Day signal');
      }
    }
  };
  const radarMarkup = () => {
    const items = runtime.radar.slice(0, 8);
    const events = runtime.events.slice(0, 5);
    const state = getState?.() || {};
    const home = state.page === 'home';
    return `<section class="dynamic-signal-panel${runtime.panelOpen ? ' is-open' : ''}" data-signal-panel role="dialog" aria-modal="false" aria-hidden="${runtime.panelOpen ? 'false' : 'true'}" aria-label="SpiceXL live signals">
      <div class="dynamic-signal-head"><div class="dynamic-signal-identity"><span class="dynamic-signal-kicker"><i aria-hidden="true"></i> LIVE SIGNAL DESK</span><h2>Release Radar</h2><p>Fresh catalogue signals, staged without interrupting your current session.</p></div><button type="button" class="dynamic-signal-close" data-feature-hub-close aria-label="Close signal desk"><span aria-hidden="true">×</span></button></div>
      <div class="dynamic-signal-actions" aria-label="Release Radar actions"><button type="button" class="dynamic-action-primary" data-feature-radar-refresh ${runtime.pollPending ? 'disabled' : ''}><span class="dynamic-action-icon" aria-hidden="true">ϟ</span><span><b>${runtime.pollPending ? 'Checking signals' : 'Check for new releases'}</b><small>${runtime.pollPending ? 'Contacting discovery sources…' : 'Scan configured sources'}</small></span><span class="dynamic-action-arrow" aria-hidden="true">↗</span></button><button type="button" class="dynamic-action-secondary" data-sync-export><span class="dynamic-action-icon" aria-hidden="true">↑</span><span><b>Export continuity</b><small>Save this device state</small></span></button><button type="button" class="dynamic-action-secondary" data-sync-import><span class="dynamic-action-icon" aria-hidden="true">↓</span><span><b>Import continuity</b><small>Restore a saved state</small></span></button><input type="file" accept="application/json,.json" data-sync-file hidden></div>
      <div class="dynamic-radar-section"><div class="dynamic-section-heading"><div><span class="dynamic-section-label">VERIFIED DISCOVERIES</span><h3>Latest signals</h3></div><span class="dynamic-section-count">${items.length ? `${items.length} staged` : 'Quiet for now'}</span></div>
      ${items.length ? `<div class="dynamic-radar-grid">${items.slice(0, 8).map(item => `<article class="dynamic-radar-item"><div class="dynamic-radar-art${item.poster ? '' : ' is-missing'}">${item.poster ? `<img src="${text(item.poster)}" alt="" loading="lazy" decoding="async">` : '<span class="dynamic-radar-fallback" aria-hidden="true">✦</span>'}<span class="dynamic-radar-type">${text(mediaLabel(item))}</span></div><div class="dynamic-radar-copy"><b title="${text(item.title)}">${text(item.title || 'Untitled signal')}</b><small class="dynamic-radar-date">${text(releaseDateLabel(item))}</small></div></article>`).join('')}</div>` : '<div class="dynamic-empty"><span class="dynamic-empty-mark" aria-hidden="true">ϟ</span><div><b>No new verified signals</b><p>Release Radar will keep watching the configured discovery sources.</p></div></div>'}</div>
      ${events.length ? `<div class="dynamic-event-log"><div class="dynamic-section-heading"><div><span class="dynamic-section-label">SIGNAL LOG</span><h3>Recent activity</h3></div></div>${events.map(event => `<div class="dynamic-event-row"><i aria-hidden="true">${text(event.kind === 'release' ? '＋' : '↻')}</i><span><b>${text(event.title)}</b><small>${text(event.detail)}</small></span></div>`).join('')}</div>` : ''}
      <p class="dynamic-signal-foot"><span aria-hidden="true">◈</span>${home ? 'Active catalogue stays unchanged until a complete snapshot is ready.' : 'Signals stay available from every section.'}</p>
    </section>`;
  };
  const ensureHub = () => {
    const topbar = document.querySelector('.topbar');
    if (!topbar || topbar.querySelector('[data-feature-hub]')) return;
    const actions = topbar.querySelector('.topbar-actions');
    if (!actions) return;
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'quick-nav-button dynamic-signal-button';
    button.dataset.featureHub = 'true'; button.setAttribute('aria-label', 'Open live signal desk'); button.title = 'Live signal desk';
    button.innerHTML = '<span class="dynamic-signal-mark" aria-hidden="true">ϟ</span><span class="dynamic-signal-count" data-signal-count></span>';
    actions.append(button);
    const shell = document.querySelector('.app-shell');
    if (shell && !shell.querySelector('[data-signal-panel]')) shell.insertAdjacentHTML('beforeend', radarMarkup());
    const count = button.querySelector('[data-signal-count]');
    if (count) count.textContent = runtime.radar.length ? String(Math.min(runtime.radar.length, 9)) : '';
  };
  const redrawPanel = () => {
    const panel = document.querySelector('[data-signal-panel]');
    if (panel) panel.outerHTML = radarMarkup();
    const count = document.querySelector('[data-signal-count]');
    if (count) count.textContent = runtime.radar.length ? String(Math.min(runtime.radar.length, 9)) : '';
  };
  const checkRadar = async ({ force = false } = {}) => {
    if (runtime.pollPending || (!force && document.visibilityState !== 'visible')) return;
    runtime.pollPending = true; redrawPanel();
    try {
      const result = await refreshReleases?.({ force });
      const candidates = result?.items || result?.featured || result || allHomeItems();
      reconcileRadar(candidates, { announce: true });
    } catch (error) {
      addEvent('status', null, 'Release radar could not reach its provider; the last verified signal set is preserved.');
    } finally {
      runtime.pollPending = false; persist(); redrawPanel();
    }
  };
  const scheduleRadar = () => {
    clearTimeout(runtime.pollTimer);
    runtime.pollTimer = window.setTimeout(() => { void checkRadar(); scheduleRadar(); }, 10 * 60 * 1000);
  };
  const installPlaybackIntelligence = () => {
    const video = document.querySelector('.watch-frame video');
    if (!video || runtime.playback.video === video) return;
    if (runtime.playback.video && runtime.playback.handlers) {
      Object.entries(runtime.playback.handlers).forEach(([name, handler]) => runtime.playback.video.removeEventListener(name, handler));
    }
    const onGood = () => { runtime.playback.stalls = 0; video.closest('.video-shell')?.classList.remove('is-intelligence-recovering'); };
    const onStall = () => {
      runtime.playback.stalls += 1; runtime.playback.lastStall = Date.now();
      video.closest('.video-shell')?.classList.add('is-intelligence-recovering');
      clearTimeout(runtime.playback.recoveryTimer);
      runtime.playback.recoveryTimer = window.setTimeout(() => {
        if (runtime.playback.stalls >= 2 && !video.paused && Date.now() - runtime.playback.lastStall >= 1000) {
          void recoverPlayback?.({ reason: 'adaptive-stall', preserveTime: Number(video.currentTime) || 0 });
        }
      }, 1200);
    };
    const onError = () => void recoverPlayback?.({ reason: 'stream-error', preserveTime: Number(video.currentTime) || 0 });
    runtime.playback.video = video;
    runtime.playback.handlers = { playing: onGood, canplay: onGood, waiting: onStall, stalled: onStall, error: onError };
    Object.entries(runtime.playback.handlers).forEach(([name, handler]) => video.addEventListener(name, handler, { passive: true }));
  };
  const injectEpisodeContinuity = () => {
    const state = getState?.() || {};
    if (state.page !== 'watch' || !state.modal) return;
    const shell = document.querySelector('.watch-frame .video-shell');
    if (!shell || shell.querySelector('[data-episode-continuity]')) return;
    const episode = state.modal.type === 'tv' ? state.modal.seasons?.find(season => Number(season.season_number ?? season.number) === Number(state.selectedSeason))?.episodes?.find(entry => Number(entry.episode_number ?? entry.number) === Number(state.selectedEpisode)) : null;
    const overview = String(episode?.overview || state.modal.overview || '').trim();
    const start = Number(episode?.intro_start ?? state.modal?.intro_start);
    const end = Number(episode?.intro_end ?? state.modal?.intro_end);
    const recap = overview ? `<div class="dynamic-recap"><span class="eyebrow">Previously on this signal</span><p>${text(overview)}</p></div>` : '';
    const skip = Number.isFinite(start) && Number.isFinite(end) && end > start ? `<button type="button" class="dynamic-skip-intro" data-skip-intro="${start}:${end}">Skip intro <span>›</span></button>` : '';
    if (!recap && !skip) return;
    shell.insertAdjacentHTML('afterend', `<aside class="dynamic-episode-continuity" data-episode-continuity>${recap}${skip}</aside>`);
  };
  const exportSync = async () => {
    const payload = { version: SYNC_VERSION, createdAt: Date.now(), device: navigator.userAgent.slice(0, 80), shelf: getShelf?.() || {}, playerPreferences: getPlayerPreferences?.() || {}, scrollPositions: getState?.()?.scrollPositions || {} };
    const encoded = encodeEnvelope(payload);
    try { await navigator.clipboard?.writeText(encoded); } catch { /* share/download remains available */ }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'spicexl-continuity.json'; link.click(); URL.revokeObjectURL(link.href);
    addEvent('sync', null, 'Continuity envelope exported. Import it on another SpiceXL device to resume browsing.'); persist(); redrawPanel();
  };
  const importSync = () => document.querySelector('[data-sync-file]')?.click();
  const handleImportFile = async file => {
    if (!file) return;
    try {
      const raw = await file.text();
      const payload = raw.trim().startsWith('{') ? JSON.parse(raw) : decodeEnvelope(raw.trim());
      if (Number(payload?.version) !== SYNC_VERSION || !payload.shelf) throw new Error('Unsupported continuity envelope');
      await onSyncImport?.(payload);
      addEvent('sync', null, 'Continuity restored from the imported device envelope.'); persist(); redrawPanel();
    } catch { addEvent('status', null, 'Continuity import failed; the current local state was kept intact.'); persist(); redrawPanel(); }
  };
  const onClick = event => {
    if (event.target.closest('[data-feature-hub]')) { runtime.panelOpen = !runtime.panelOpen; redrawPanel(); return; }
    if (event.target.closest('[data-feature-hub-close]')) { runtime.panelOpen = false; redrawPanel(); return; }
    if (event.target.closest('[data-feature-radar-refresh]')) { void checkRadar({ force: true }); return; }
    if (event.target.closest('[data-sync-export]')) { void exportSync(); return; }
    if (event.target.closest('[data-sync-import]')) { importSync(); return; }
    const skip = event.target.closest('[data-skip-intro]');
    if (skip) { const video = document.querySelector('.watch-frame video'); const [start, end] = skip.dataset.skipIntro.split(':').map(Number); if (video) { video.currentTime = end; video.play?.(); } return; }
  };
  const onChange = event => { if (event.target.matches('[data-sync-file]')) void handleImportFile(event.target.files?.[0]); };
  const onVisibility = () => { if (document.visibilityState === 'visible') { contextualHome(); scheduleRadar(); } };
  const controller = {
    afterRender() {
      ensureHub(); contextualHome(); installPlaybackIntelligence(); injectEpisodeContinuity();
      if (!runtime.lastReleaseSignature) reconcileRadar(allHomeItems(), { announce: false });
    },
    start() {
      document.addEventListener('click', onClick, true);
      document.addEventListener('change', onChange, true);
      document.addEventListener('visibilitychange', onVisibility);
      scheduleRadar();
      window.addEventListener('online', () => { void checkRadar({ force: true }); });
    },
    checkRadar,
    getDiagnostics: () => ({ radar: runtime.radar.length, events: runtime.events.length, pending: runtime.pollPending })
  };
  return controller;
}
