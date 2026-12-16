import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isCompletedPlayback, latestUnfinishedPlayback, normalizeWatchShelf, saveWatchProgress } from '../watch-progress.js';

const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
const androidPreparer = await readFile(new URL('../scripts/prepare-android.mjs', import.meta.url), 'utf8');

test('loading an existing shelf preserves watched history and playback data', () => {
  const watched = [{ id: 'film', title: 'Finished Film' }];
  const shelf = normalizeWatchShelf({ watched, playbackPosition: { film: { time: 90, duration: 200 } } });
  assert.equal(shelf.watched, watched);
  assert.equal(shelf.playbackPosition.film.time, 90);
  assert.deepEqual(shelf.pending, []);
});

test('loading an existing shelf preserves bounded per-episode source preferences', () => {
  const shelf = normalizeWatchShelf({
    sourcePreferences: {
      'film:s1:e2': 'sparky|sparky route|1080p|ko',
      bad: { provider: 'giant' },
    },
  });
  assert.equal(shelf.sourcePreferences['film:s1:e2'], 'sparky|sparky route|1080p|ko');
  assert.equal(shelf.sourcePreferences.bad, undefined);
});

test('Continue Watching selects most recently played unfinished content, not insertion order', () => {
  const shelf = {
    pending: [
      { id: 'nakamura', type: 'tv', title: 'Go for It, Nakamura-kun!!' },
      { id: 'clayface', type: 'movie', title: 'Clayface' },
    ],
    progress: { nakamura: 1, clayface: 12 },
    playbackPosition: {
      'nakamura:s1:e1': { time: 12, duration: 1400, updatedAt: 200 },
      clayface: { time: 1460, duration: 6000, updatedAt: 300 },
    },
    playbackContext: { nakamura: { season: 1, episode: 1 } },
  };

  assert.equal(latestUnfinishedPlayback(shelf)?.item.id, 'clayface');
});

test('a newer unfinished position in legacy watched history outranks an older pending title', () => {
  const shelf = {
    pending: [{ id: 'older', type: 'movie', title: 'Older title' }],
    watched: [{ id: 'clayface', type: 'movie', title: 'Clayface' }],
    progress: { older: 18, clayface: 0 },
    playbackPosition: {
      older: { time: 100, duration: 1000, updatedAt: 100 },
      clayface: { time: 15.33, duration: 6121, updatedAt: 200 },
    },
  };
  assert.equal(latestUnfinishedPlayback(shelf)?.item.id, 'clayface');
});

test('saving progress retains title and episode identities, activity time, source, and preferences', () => {
  const watched = [{ id: 'series', type: 'tv', title: 'Series' }];
  const shelf = { pending: [], watched, progress: {}, playbackPosition: {} };
  const next = saveWatchProgress(shelf, {
    titleId: 'series', episode: { season: 2, episode: 4 }, time: 532.5,
    duration: 1800, updatedAt: 999, server: 'giant-en', preferences: { playbackRate: 1.25 },
  });

  assert.deepEqual(next.playbackPosition['series:s2:e4'], {
    time: 532.5, duration: 1800, updatedAt: 999, season: 2, episode: 4,
    server: 'giant-en', preferences: { playbackRate: 1.25 },
  });
  assert.equal(next.playbackContext.series.lastWatchedAt, 999);
  assert.equal(next.episodeProgress['series:s2:e4'], Math.round(532.5 / 1800 * 100));
  assert.equal(next.watched[0], watched[0], 'saving an unfinished title must not erase its existing Watch History record');
});

test('a startup zero-time event cannot overwrite a previously saved resume point', () => {
  const shelf = { progress: { film: 24 }, playbackPosition: { film: { time: 1457, duration: 6000, updatedAt: 500 } } };
  const next = saveWatchProgress(shelf, { titleId: 'film', time: 0, duration: 6000, updatedAt: 600 });

  assert.equal(next.playbackPosition.film.time, 1457);
  assert.equal(next.playbackPosition.film.updatedAt, 500);
});

test('episode positions remain independent and completed items are excluded from Continue Watching', () => {
  let shelf = { pending: [{ id: 'series', type: 'tv', title: 'Series' }], progress: {}, playbackPosition: {} };
  shelf = saveWatchProgress(shelf, { titleId: 'series', episode: { season: 1, episode: 1 }, time: 900, duration: 1800, updatedAt: 100 });
  shelf = saveWatchProgress(shelf, { titleId: 'series', episode: { season: 1, episode: 2 }, time: 20, duration: 1800, updatedAt: 200 });
  assert.equal(latestUnfinishedPlayback(shelf)?.position.time, 20);
  assert.equal(latestUnfinishedPlayback({ ...shelf, progress: { series: 100 } }), null);
});

test('a watched-bucket label cannot discard a real unfinished resume position', () => {
  const shelf = { watched: [{ id: 'clayface' }], progress: { clayface: 0 } };
  assert.equal(isCompletedPlayback(shelf, 'clayface', 'clayface', { time: 15.33, duration: 6121 }), false);
  assert.equal(isCompletedPlayback(shelf, 'clayface', 'clayface', null), true);
  assert.equal(isCompletedPlayback({ ...shelf, progress: { clayface: 100 } }, 'clayface', 'clayface', { time: 15, duration: 6000 }), true);
  assert.equal(isCompletedPlayback({ episodeProgress: { 'series:s1:e1': 100 } }, 'series', 'series:s1:e1', { time: 900, duration: 1800 }), true);
});

test('the app persists real playback activity, picks the latest saved item, and restores its server and timestamp', () => {
  assert.match(app, /state\.shelf=saveWatchProgress\(state\.shelf/);
  assert.match(app, /const latest=latestUnfinishedPlayback\(state\.shelf\)/);
  assert.match(app, /const savedServer=String\(saved\?\.server\|\|''\)/);
  assert.match(app, /isCompletedPlayback\(state\.shelf/);
  assert.match(app, /source\.routeName,source\.name/);
  assert.match(app, /sourcePreferences/);
  assert.match(app, /rememberSourcePreference/);
  assert.match(app, /snapshot:\{\.\.\.\(saved\|\|\{\}\),time:Number\(saved\?\.time\)\|\|0,paused:recoverySnapshot\?Boolean\(recoverySnapshot\.paused\):false\},forcePlay:recoverySnapshot\?!recoverySnapshot\.paused:true/);
  assert.match(app, /visibilityState==='hidden'\)persistPlaybackPosition/);
  assert.match(app, /if\(state\.page==='watch'&&event\.target\.closest\(\'\[data-nav\]/);
  assert.doesNotMatch(app, /shelf\.watched=\[\];localStorage\.setItem\(SHELF_HISTORY_RESET_KEY/);
  assert.match(androidPreparer, /'watch-progress\.js'/, 'Android must package the imported progress module');
});
