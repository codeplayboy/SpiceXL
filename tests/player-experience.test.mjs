import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

test('all player overlay regions hide together at every viewport width', () => {
  assert.match(css, /\.video-shell:not\(\.controls-visible\) \.player-overlay[\s\S]*?visibility:hidden[\s\S]*?pointer-events:none/,
    'the top and bottom bars must follow the same controls-visible state in portrait and landscape');
  assert.match(css, /\.video-shell:not\(\.controls-visible\) \.player-center[\s\S]*?visibility:hidden[\s\S]*?pointer-events:none/,
    'central playback buttons must hide and stop intercepting video taps');
  assert.match(app, /video\.paused\|\|document\.querySelector\('\.player-menu\.open'\)\|\|shell\.querySelector\('\[data-player-seek\]:active,\[data-player-volume\]:active'\)/,
    'auto-hide must pause while a settings or subtitle menu is open');
});

test('playback settings omit unsupported Audio Boost, Download, and Wallet entries', () => {
  const settings = app.match(/function settingsPageMarkup\(page=playerSettingsPage\)\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.doesNotMatch(settings, /<b>Audio Boost<\/b>|<b>Download<\/b>|<b>Connect Wallet<\/b>/);
  assert.match(settings, /settingRow\('server'/);
  assert.match(settings, /settingRow\('quality'/);
  assert.match(settings, /data-autoplay-setting/);
});

test('failed subtitles are not presented as successfully selected', () => {
  assert.match(app, /subtitleLoadErrorId===active\.id\?`Couldn't load the \$\{active\.label\} caption track/);
  assert.match(app, /button\.classList\.toggle\('selected',selected\)/);
  assert.match(app, /activeSubtitleReady/);
});

test('subtitle selection updates the active video track without rendering or remounting playback', () => {
  const apply = app.match(/async function applySubtitle\(id,attempted=new Set\(\)\)\{([\s\S]*?)\n(?=function |async function )/);
  assert.ok(apply, 'subtitle selection has a dedicated in-place implementation');
  assert.match(apply[1], /video\.append\(element\)/);
  assert.match(app, /function clearSubtitleAttachment\(video=.*?track\.mode='disabled'/);
  assert.doesNotMatch(apply[1], /render\(|renderWithPlayback\(/);
  assert.match(app, /stopImmediatePropagation\(\);void applySubtitle\(choice\.dataset\.languageChoice\)/);
  assert.match(app, /mergeSubtitleTracks\(orderedSources\.flatMap\(source=>source\.__subtitleTracks\|\|\[\]\),state\.providerSubtitles\)/);
  assert.match(app, /state\.selectedLanguage===s\.id/);
  assert.match(app, /subtitleLoadTimer=setTimeout/);
  assert.match(app, /subtitleLoadErrorId=subtitle\.id;\s*syncSubtitleControls\(\)/);
});

test('detail and player close controls respond on pointer release in Android WebView', () => {
  assert.match(app, /document\.addEventListener\('pointerup',event=>\{const control=event\.target\.closest\('\[data-back-home\],\[data-back-modal\],\[data-close-modal\]'\)/,
    'close actions need a direct pointer path instead of relying only on delayed click synthesis');
  assert.match(app, /control\.classList\.contains\('modal-layer'\)&&event\.target\.closest\('\.modal'\)\)return/,
    'modal content must not be interpreted as a backdrop close gesture');
});

test('player subtitle choices use stable track IDs instead of language codes', () => {
  assert.match(app, /find\(entry=>entry\.id===id\|\|entry\.code===id\)/,
    'saved language-code selections must still resolve to their current track');
});

test('server discovery resolves provider IDs and keeps unhealthy direct-media routes listed', () => {
  assert.match(app, /data\.alternates[\s\S]*?streamPath\(provider\)/);
  assert.match(app, /sourceRouteCatalog\(validations,playbackMediaKind\)/);
  assert.doesNotMatch(app, /\.filter\(source=>source\.health\.healthy\)/);
  assert.match(app, /state\.sourceDiagnostics\.map\(route=>`<div class="player-option player-option-disabled"/);
});

test('server selection swaps the live video route in place and preserves playback state', () => {
  const select = app.match(/function selectPlaybackSource\(index\)\{([\s\S]*?)\nfunction /);
  assert.ok(select, 'server selection has a dedicated in-place path');
  assert.ok(select[1].indexOf('savePlaybackPreferences({audioLanguage:routeLanguages[0]})') < select[1].indexOf('if(source===state.currentSource&&!state.pendingSource)'),
    'tapping the active English-labelled route must persist the language before the same-source early return');
  assert.match(select[1], /video\.dataset\.streamUrl=source\.url/);
  assert.match(select[1], /state\.pendingPlayback=\{snapshot,forcePlay:!snapshot\.paused\}/);
  assert.match(select[1], /mountStream\(\)/);
  assert.match(app, /stopImmediatePropagation\(\);selectPlaybackSource\(source\.dataset\.serverSelect\)/);
});

test('choosing a server from a playback error clears the failure before mounting the selected route', () => {
  const playSource = app.match(/function playSource\(index\)\{[^\n]+/)?.[0] || '';
  assert.match(playSource, /state\.playbackError=null/,
    'manual route selection after a failed scan must clear the stale error so the selected video element can mount');
});

test('failed-source recovery never changes an explicit or original-language request', () => {
  assert.match(app, /const sourceLanguages=sourceLanguageHints/);
  assert.match(app, /selectLanguageCompatibleFallback\(state\.sources,\{failedSource:failed,failedKeys:state\.sourceFailures,requestedLanguage,keyOf:sourceKey,isAvailable:source=>streamHealthMonitor\.isAvailable\(source\),languageOfSource:sourceLanguages\}\)/);
  assert.match(app, /language-safe-fallback-unavailable/);
  assert.doesNotMatch(app, /const previous=state\.pendingSource&&state\.currentSource[\s\S]*?const next=previous\|\|state\.sources\.find/);
  const fallback = app.match(/function fallbackPlayback\(error\)\{([\s\S]*?)\n(?=function |async function )/)?.[1] || '';
  assert.match(fallback, /Trying another \$\{languageName\(requestedLanguage\)\|\|'compatible'\}/);
});

test('quality choices are recomputed immediately when a source is replaced', () => {
  const mount = app.match(/function mountStream\(\)\{([\s\S]*?)\n\}/);
  assert.ok(mount, 'stream mounting has a dedicated implementation');
  assert.match(mount[1], /if\(hlsInstance\)\{hlsInstance\.destroy\(\);hlsInstance=null;\}\s*refreshQualityOptions\(\)/);
  assert.match(app, /No selectable quality variants or verified alternate resolutions are available/);
  assert.match(app, /data-quality-source=/);
  assert.match(app, /separate playback source/);
  assert.match(app, /player\.on\(window\.Hls\.Events\.MANIFEST_PARSED,\(\)=>\{state\.requestedQualityLevel=-1;state\.appliedQualityLevel=player\.currentLevel;refreshQualityOptions\(\);selectAdvertisedAudio\(\);begin\(\);\}\)/);
  assert.match(app, /state\.requestedQualityLevel=level;hlsInstance\.currentLevel=level;refreshQualityOptions\(\)/);
  assert.match(app, /state\.requestedQualityLevel===index/);
  assert.match(app, /window\.Hls\.Events\.LEVEL_SWITCHED/);
  assert.match(app, /video\?\.videoHeight/);
  assert.match(app, /Playing \$\{height\}p/);
});

test('server handoff waits for the replacement source seek to finish before resuming', () => {
  const restore = app.match(/function restorePlayback\(snapshot,forcePlay=false,token=playbackAttemptId,onRestored=\(\)=>\{\}\)\{([\s\S]*?)\nfunction /);
  assert.ok(restore);
  assert.match(restore[1], /video\.seekable/);
  assert.match(restore[1], /video\.addEventListener\('seeked',onSeeked\)/);
  assert.match(restore[1], /const resume=\(\)=>/);
  assert.match(restore[1], /video\.removeEventListener\(event,seekAndResume\)/);
});

test('failed source retries retain the original title-scoped position instead of saving the failed source start', () => {
  assert.match(app, /if\(\(state\.pendingSource\|\|state\.playbackStatus==='failed'\|\|state\.playbackStatus==='recovering'\)&&state\.handoffPlaybackKey===key&&state\.handoffPlaybackSnapshot\)return \{\.\.\.state\.handoffPlaybackSnapshot\}/);
  assert.match(app, /state\.handoffPlaybackKey===positionKey&&state\.handoffPlaybackSnapshot\?\{\.\.\.state\.handoffPlaybackSnapshot\}:state\.pendingPlayback\?\.snapshot/);
  assert.match(app, /if\(!state\.pendingSource&&video\.currentTime>\.25\)/);
  assert.match(app, /completePendingSource\(video,token\)/);
  assert.match(app, /if\(!seekable\)return/);
  assert.match(app, /if\(!video\.seeking&&Math\.abs\(video\.currentTime-bounded\)<=\.5\)resume\(\)/);
});

test('audio language selection uses exact track language codes and never infers audio from quality labels', () => {
  assert.match(app, /function languageMatchesTrack\(expected,track\)/);
  assert.match(app, /const expected=titleLanguage\?\[titleLanguage,\.\.\.advertised\.filter\(language=>language\.toLowerCase\(\)!==titleLanguage\.toLowerCase\(\)\)\]:advertised;const tracks=player\.audioTracks\|\|\[\];const requestedAudio=audioTrackManuallySelected\?playbackPreferences\.audioLanguage:'';const match=chooseAudioTrackIndex\(tracks,expected,requestedAudio\)/);
  assert.match(app, /audible content not independently verified/);
  assert.match(app, /const sourceLanguages=sourceLanguageHints/);
  assert.match(app, /audible content not independently verified/);
  assert.match(app, /routeName:s\.routeName\|\|rawName/);
  assert.match(app, /const language=detectedAudioLanguage\(track\);if\(language\)savePlaybackPreferences\(\{audioLanguage:language\}\)/,
    'manual track choice saves a normalized known language without persisting unknown/und metadata as a preference');
});

test('server selection keeps advertised language, route rendition quality, and actual audio evidence distinct', () => {
  assert.match(app, /rankSourcesByOriginalLanguage\(state\.sources,originalLanguageCode\|\|playbackPreferences\.audioLanguage,sourceLanguages\)/,
    'original-language routes should rank ahead of a stale global dub preference');
  assert.match(app, /selectAudioSource\(eligibleSources,\{preferredLanguage:playbackPreferences\.audioLanguage,originalLanguage:originalLanguageCode,languageOfSource:sourceLanguages\}\)/,
    'an unlabelled, not-recently-failed route may be used as an explicitly unverified original-language fallback');
  assert.match(app, /sourceSupportsLanguage\(savedSource,requestedAudioLanguage,sourceLanguages\)/,
    'a saved route labelled as another language must not override the title-specific language selection');
  assert.match(app, /if\(!preferredSource\)/,
    'fail only when all sources are positively labelled as a conflicting language or no route is usable');
  assert.match(app, /Advertised language: \$\{esc\(advertised\)\} · not proof of audio language/);
  assert.match(app, /Source rendition: \$\{esc\(sourceRenditionLabel\(source\)\)\}/);
  assert.match(app, /Actual audio language not exposed by this source/);
  assert.match(app, /function sourceDisplayName\(source\)\{return String\([\s\S]*?\.trim\(\);\}/);
  assert.match(app, /languageSuffix=languages\.length\?` · \$\{languages\.join\(', '\)\} \(provider label\)`/);
  assert.match(app, /savedConflictsWithRequested/);
  assert.match(app, /if\(routeLanguages\.length===1\)\{savePlaybackPreferences\(\{audioLanguage:routeLanguages\[0\]\}\)/,
    'choosing a language-labelled server persists the request so retries and future playback respect it');
  assert.match(app, /server:sourcePreferenceKey\(source\)/,
    'watch history remembers the exact route variant rather than only its shared provider name');
});

test('a rejected episode route shows playback recovery instead of silently staying on detail', () => {
  assert.match(app, /else if\(!state\.sources\.length\)\{if\(autoplay\)\{state\.page='watch';state\.currentSource=null;state\.pendingPlayback=null;state\.playbackStatus='failed';state\.playbackError=/,
    'when every server is rejected for a title/episode mismatch, show the player recovery overlay rather than a toast or wrong media');
});

test('anime Watch Now uses the catalogue TMDB id without a mapping-service dependency', () => {
  assert.match(app, /const fallbackId=String\(item\?\.tmdbId/,
    'the anime API accepts the catalogue TMDB id directly');
  assert.match(app, /return fallbackId;/,
    'a missing AniList mapping must not block an otherwise playable anime title');
  assert.doesNotMatch(app, /api\.ani\.zip\/mappings/,
    'Watch Now must not make the unavailable mapping service a playback prerequisite');
});

test('fresh source scans can recover routes that are temporarily health-blocked', () => {
  assert.match(app, /let eligibleSources=state\.sources\.filter\(source=>streamHealthMonitor\.isAvailable\(source\)\);if\(!eligibleSources\.length\)\{state\.sources\.forEach\(source=>streamHealthMonitor\.clear\(source\)\);eligibleSources=state\.sources;/,
    'a fresh provider scan must not be rejected solely by the previous media-attempt cooldown');
  assert.match(app, /fresh-scan-health-reset/);
});

test('source-specific subtitle tracks are preferred before title-wide fallback tracks', () => {
  assert.match(app, /state\.subtitles=mergeSubtitleTracks\(source\.__subtitleTracks\|\|\[\],state\.providerSubtitles\)/);
  assert.match(app, /matchScope:'title'/);
  assert.match(app, /matchScope:'provider'/);
  assert.match(app, /matchScope:'source'/);
  assert.match(app, /function playSource\(index\)\{[\s\S]*?state\.subtitles=mergeSubtitleTracks\(source\.__subtitleTracks\|\|\[\],state\.providerSubtitles\)/);
  assert.match(app, /Never auto-attach a title-wide\/provider caption by language alone/);
  assert.match(app, /sameSource&&selectedTrackId&&subtitleLanguages\(\)\.find\(track=>track\.id===selectedTrackId&&track\.matchScope==='source'\)/);
  assert.equal((app.match(/sameSource&&selectedTrackId&&subtitleLanguages\(\)\.find\(track=>track\.id===selectedTrackId&&track\.matchScope==='source'\)/g)||[]).length, 2,
    'both initial route selection and in-player source switching must refuse language-only track carryover');
});

test('source resolution in its actual URL takes precedence over provider-advertised labels', () => {
  assert.match(app, /function sourceQualityHeight\(source\)\{const pathHeight=Number\(String\(source\?\.url\|\|''\)\.match/);
  assert.match(app, /return pathHeight\|\|Number\(source\?\.qualityHeight\)/);
  assert.match(app, /function sourceRenditionLabel\(source\).*pathHeight!==apiHeight/);
  assert.match(app, /route · API advertises/);
  assert.match(app, /function sourceDisplayName\(source\)/);
  assert.match(app, /Advertised language: \$\{esc\(advertised\)\} · not proof of audio language/);
});

test('HLS source language metadata selects a matching real audio track when available', () => {
  assert.match(app, /player\.audioTracks\|\|\[\]/);
  assert.match(app, /player\.audioTrack=match/);
  assert.match(app, /AUDIO_TRACKS_UPDATED/);
  assert.match(app, /Advertised language: \$\{esc\(advertised\)\} · not proof of audio language/);
  assert.match(app, /stream exposes no selectable audio renditions; actual audio unverified/);
  assert.match(app, /Its server label is not proof of the audible language/);
  assert.match(app, /function sourceLabel\(source\) \{ return String\(source\?\.quality\|\|source\?\.resolution\|\|source\?\.label\|\|'Auto'\); \}/);
  assert.match(app, /data-audio-track=/);
});

test('Audio settings identify the active rendition separately from selectable language tracks', () => {
  const audioStart = app.indexOf("if(page==='audio')return");
  const audioEnd = app.indexOf("if(page==='sync')", audioStart);
  const audioSettings = audioStart >= 0 && audioEnd > audioStart ? app.slice(audioStart, audioEnd) : '';
  assert.match(audioSettings, /Currently playing/);
  assert.match(audioSettings, /data-current-audio/);
  assert.match(audioSettings, /Available language tracks/);
  assert.match(audioSettings, /data-audio-track=/);
  assert.match(audioSettings, /Language-labelled playback servers/);
  assert.match(audioSettings, /data-server-select=/);
  assert.match(audioSettings, /aria-pressed="\$\{active\}"/);
  assert.match(app, /Audible language is only shown when the stream exposes track metadata/);
});

test('subtitle sync preference shifts live cues and persists a reversible offset', () => {
  assert.match(app, /shiftSubtitleCueRange\(base\.start,base\.end,delay\)/);
  assert.match(app, /data-subtitle-delay/);
  assert.match(app, /saveActiveSubtitleDelay\(delay\)/);
  assert.match(app, /subtitleTimingKey\(playbackPositionKey\(\),source,subtitle\.id\)/);
  assert.doesNotMatch(app, /subtitleSourceTimingCalibration/);
  assert.match(app, /data-subtitle-delay-reset/);
  assert.match(app, /applySubtitleTiming\(video\)/);
  assert.match(app, /lastCueEnd:cues\.length\?Number\(cues\[cues\.length-1\]\.endTime\.toFixed\(3\)\):null/);
  assert.match(app, /const coverage=assessSubtitleCueCoverage\(cues,video\.duration\)/);
  assert.match(app, /\.\.\.coverage\}\);syncSubtitleControls\(\)/);
});

test('server switching disables old subtitle tracks before mounting the replacement source', () => {
  const select = app.match(/function selectPlaybackSource\(index\)\{([\s\S]*?)\nfunction /);
  assert.ok(select);
  assert.match(select[1], /clearSubtitleAttachment\(video\)/);
  assert.ok(select[1].indexOf('clearSubtitleAttachment(video)') < select[1].indexOf('mountStream()'));
  assert.match(app, /track\.mode='disabled'/);
  assert.match(app, /URL\.revokeObjectURL\(subtitleObjectUrl\)/);
});

test('Android Back exits fullscreen before closing the watch page', () => {
  assert.match(app, /window\.addEventListener\('spicexlback',\(\)=>\{if\(document\.fullscreenElement\|\|document\.documentElement\.classList\.contains\('player-fullscreen'\)/);
  assert.match(app, /const active=document\.fullscreenElement===frame\|\|document\.documentElement\.classList\.contains\('player-fullscreen'\)/);
});

test('source recovery keeps a title-scoped playback snapshot when a failed replacement is at time zero', () => {
  assert.match(app, /handoffPlaybackSnapshot:null, handoffPlaybackKey:null/);
  assert.match(app, /state\.handoffPlaybackSnapshot=\{time:video\.currentTime,paused:video\.paused,muted:video\.muted,volume:video\.volume,rate:video\.playbackRate\};state\.handoffPlaybackKey=playbackPositionKey\(\)/);
  assert.match(app, /if\(state\.handoffPlaybackKey===key&&state\.handoffPlaybackSnapshot\)return \{\.\.\.state\.handoffPlaybackSnapshot\}/);
  assert.match(app, /state\.handoffPlaybackSnapshot=null;state\.handoffPlaybackKey=null/);
  assert.match(app, /function fallbackPlayback\(error\)\{[\s\S]*?const snapshot=playbackSnapshot\(\)/);
});

test('playback restore has a bounded Android fallback when HLS never exposes a seekable range', () => {
  assert.match(app, /function restorePlayback\(snapshot,forcePlay=false/);
  assert.match(app, /let restoreTimer=0/);
  assert.match(app, /Android\/WebView HLS proxies never publish a seekable range/);
  assert.match(app, /restoreTimer=window\.setTimeout\(\(\)=>\{/);
  assert.match(app, /restored=true;resume\(\);/);
});

test('HLS normalizes mislabeled relay segments for Android WebView without altering manifests', () => {
  assert.match(app, /const hlsUrlKind=requestUrl=>/);
  assert.match(app, /return \/\\\.m3u8\(\?:\$\|\[\?\#\]\)\/i\.test\(inner\)\?'manifest':'segment'/);
  assert.match(app, /xhr\.overrideMimeType\?\.\('video\/mp2t'\)/);
});

test('mobile episode browser defaults to compact rows with an explicit two-column grid option', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(app, /data-episode-browser data-episode-view="\$\{defaultEpisodeView\(\)\}"/);
  assert.match(app, /data-episode-search/);
  assert.match(app, /data-episode-season/);
  assert.match(app, /data-episode-select/);
  assert.match(css, /\.detail-episode-grid \{ display:grid; grid-template-columns:1fr;/);
  assert.match(css, /\.detail-episodes\[data-episode-view="list"\] \.detail-episode-grid \{ display:flex !important; flex-direction:column;/);
  assert.match(css, /\.detail-episode \{ grid-template-rows:auto !important;/);
  assert.match(css, /\.detail-episodes\[data-episode-view="grid"\] \.detail-episode-grid \{ grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /\.episode-search input/);
});

test('Home exposes available editorial and regional drama shelves without duplicate fallback posters', () => {
  assert.match(app, /injectHomeEditorialShelves/);
  assert.match(app, /\['kdramas','K-Dramas'/);
  assert.match(app, /\['cdramas','C-Dramas'/);
  assert.match(app, /state\.kdramas=korean;state\.cdramas=chinese/);
  assert.match(app, /\['comedy_movies','Comedy'/);
  assert.match(app, /\['popular_anime','Anime'/);
});

test('title details include trailers, cast, related titles and factual metadata when returned by the API', () => {
  assert.match(app, /function detailExtrasView\(item\)/);
  for (const section of ['Trailers', 'Cast & crew', 'Related', 'Original language']) {
    assert.ok(app.includes(section), `detail view includes ${section}`);
  }
  assert.ok(app.includes('...(state.modal?.similar||[])'));
  assert.ok(app.includes('...(state.modal?.recommendations||[])'));
});

test('the legacy signal-report modal is not appended over the original cinematic detail page', () => {
  const render = app.match(/function render\(\) \{([\s\S]*?)\n\}/)?.[1] || '';
  assert.doesNotMatch(render, /modalView\(\)/,
    'returning from playback must not render the legacy media-detail surface');
  assert.match(render, /state\.page==='detail'\?\(state\.detailLoading\?detailLoadingView\(\):detailView\(\)\)/,
    'the original cinematic title-details page must remain the detail renderer');
});

test('unreleased episode badges wrap their complete release date inside the row', () => {
  assert.match(app, /const status=scheduled\?`<span class="episode-release-status"/,
    'the release status must be a dedicated row beneath the episode title');
  assert.match(css, /episode-release-status \{[^}]*width:max-content[^}]*max-width:100%[^}]*white-space:normal/,
    'the unreleased status must use the full text column without horizontal overflow');
});
