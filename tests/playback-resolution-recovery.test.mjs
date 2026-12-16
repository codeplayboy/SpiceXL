import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('autoplay source resolution failures become a recoverable player error instead of an endless spinner', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(source, /else if\(!state\.sources\.length\)\{if\(autoplay\)\{state\.page='watch';state\.currentSource=null;state\.pendingPlayback=null;state\.playbackStatus='failed';state\.playbackError='No verified stream matches this title or episode/);
  assert.match(source, /if\(autoplay&&state\.page==='watch'\)\{state\.playbackStatus='failed';state\.playbackError='Could not check playback sources/);
  assert.match(source, /render\(\);if\(autoplay&&state\.page==='watch'&&state\.playbackError\)setPlayerError\(state\.playbackError\)/);
  assert.match(source, /data-player-retry/);
  assert.match(source, /setPlaybackState\('stalled','Reconnecting…'\);handlePlaybackFailure/);
  assert.match(source, /state\.playbackStatus='recovering'/);
  assert.match(source, /function setPlayerError\(message\)\{state\.playbackStatus='failed'/);
});

test('anime preserves the provider identity and uses the dedicated anime stream namespace', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const scan = source.match(/async function scanServers\(autoplay=false,recoverySnapshot=null\)\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(source, /item\?\.anilistId\|\|item\?\.anilist_id\|\|item\?\.aniListId/,
    'anime playback must preserve an explicit provider ID when the catalogue already provides one');
  assert.doesNotMatch(source, /api\.ani\.zip\/mappings\?themoviedb_id=/,
    'anime playback must not abort on an external mapping service before trying the working provider');
  assert.match(scan, /resolveAnimePlaybackId\(requestedItem,controller\.signal\)/,
    'anime playback must resolve from the complete title identity rather than assuming id is TMDB');
  assert.match(scan, /streamApiRoot=isAnime\?['"]\/anime\/api['"]:['"]\/api['"]/,
    'anime playback must use the dedicated anime API namespace');
  assert.match(scan, /sub_type=sub/,
    'anime playback must request the subtitle audio variant explicitly');
  assert.match(scan, /sourceValidation\(source,requestedItem,expectedEpisode\)/,
    'anime routes must pass the same title and episode identity validator');
  assert.match(scan, /routeCatalog=sourceRouteCatalog\(validations,playbackMediaKind\)/,
    'fallback routes must remain subject to HLS/media validation before selection');
  assert.match(scan, /availablePlaybackProviders\(controller\.signal\)/,
    'movie and TV playback must discover currently available providers beyond a stale alternates list');
  assert.match(source, /category==='movie_tv'/,
    'the common provider registry must be restricted to movie and TV playback providers');
});

test('normal scans probe the complete active provider registry instead of hiding native-language routes', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const scan = app.slice(app.indexOf('async function scanServers'), app.indexOf('const sourceKey='));
  assert.match(scan, /alternateProviders=\[\.\.\.new Set\(\[\.\.\.alternateProviders,\.\.\.registryProviders\]\)/,
    'all active registry providers must be included in normal route discovery');
  assert.match(scan, /resolvePlaybackProviders\([\s\S]*?isAndroid\?3:6/,
    'complete provider discovery must remain bounded on Android and desktop');
});

test('exhausting resolved routes triggers one shared identity-checked provider refresh and preserves playback position', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const fallback = source.match(/function fallbackPlayback\(error\)\{([\s\S]*?)\nfunction /)?.[1] || '';
  const scan = source.match(/async function scanServers\(autoplay=false,recoverySnapshot=null\)\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(fallback, /beginSourceRecovery\(state\.sourceRecoveryAttempts,positionKey\)/,
    'a shared per-title/episode guard must prevent provider-refresh loops');
  assert.match(fallback, /persistPlaybackPosition\(video,true\)/,
    'the latest timestamp must be saved before restarting source discovery');
  assert.match(fallback, /void scanServers\(true,snapshot\)/,
    'after existing safe sources fail, the common resolver must refresh provider results');
  assert.match(scan, /recoverySnapshot\|\|restoreStoredPlaybackPosition\(requestedItem\)/,
    'the refresh must restore the failed attempt position instead of restarting at zero');
  assert.match(scan, /eligibleSources=state\.sources\.filter\(source=>streamHealthMonitor\.isAvailable\(source\)\)/,
    'routes that just failed must not be immediately selected again');
  assert.match(fallback, /selectLanguageCompatibleFallback\(state\.sources/,
    'ordinary failover remains restricted to routes compatible with the requested audio');
});

test('Knockout resume metadata never combines an episode position with another episode title', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(source, /contextMatchesPosition=\(!season\|\|!context\.season\|\|Number\(context\.season\)===Number\(season\)\)&&\(!episodeNumber\|\|!context\.episode\|\|Number\(context\.episode\)===Number\(episodeNumber\)\)/);
  assert.match(source, /episodeTitle=contextMatchesPosition\?String\(context\.episodeTitle\|\|''\)\.trim\(\):''/);
});

test('failed playback renders one error message instead of duplicating it in the placeholder', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(source, /video-placeholder">\$\{state\.playbackError\?'':`<div class="spinner"><\/div><strong>Preparing your signal<\/strong>/);
});

test('scheduled episodes are reported as unavailable before provider discovery', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(source, /function selectedEpisodeRecord\(item=state\.modal\)/);
  assert.match(source, /function episodeIsScheduledForFuture\(episode,now=Date\.now\(\)\)/);
  assert.match(source, /if\(episodeIsScheduledForFuture\(episode\)\)\{[\s\S]*?state\.playbackError=scheduledEpisodeMessage\(episode\);[\s\S]*?return;/,
    'an unreleased episode must not enter retry/server scanning');
  assert.match(source, /This episode is scheduled for/,
    'the player must explain why an unreleased episode cannot start');
});
