import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PLAYER_PREFERENCES, normalizePlayerPreferences, preferredServerForSeries, readPlayerPreferences, rememberServerForSeries, writePlayerPreferences } from '../player-preferences.js';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');

function storageWith(value) {
  const entries = new Map(value === undefined ? [] : [['spicexl:player-preferences:v1', JSON.stringify(value)]]);
  return { getItem: key => entries.get(key) ?? null, setItem: (key, next) => entries.set(key, next), entries };
}

test('playback preferences accept only real supported setting values', () => {
  const value = normalizePlayerPreferences({ playbackRate: 1.75, qualityHeight: 1080, aspectRatio: '4:3', audioLanguage: 'en', subtitleDelayMs: 1750, subtitle: { size: 'xlarge', position: 'top', opacity: 2, color: '#8ee9ff' } });
  assert.equal(value.playbackRate, 1.75);
  assert.equal(value.qualityHeight, 1080);
  assert.equal(value.aspectRatio, '4:3');
  assert.equal(value.subtitle.size, 'xlarge');
  assert.equal(value.subtitle.position, 'top');
  assert.equal(value.subtitle.opacity, 1);
  assert.equal(value.subtitle.color, '#8ee9ff');
  assert.equal(value.audioLanguage, 'en');
  assert.equal(Object.hasOwn(value, 'subtitleDelayMs'), false,
    'global timing values are ignored; offsets must be keyed to the actual track/source');
  const globalAndSharedLegacy = normalizePlayerPreferences({ subtitleDelayMs: 30000, subtitleDelays: { 'subsrc-legacy': 5000, 'sub-abc123': -250 } });
  assert.deepEqual(globalAndSharedLegacy.subtitleDelays, { 'sub-abc123': -250 },
    'old global and source-shared offsets must not silently carry into the new per-track model');
  assert.equal(normalizePlayerPreferences({ playbackRate: 8, aspectRatio: 'fake' }).playbackRate, 1);
  assert.equal(normalizePlayerPreferences({ playbackRate: 8, aspectRatio: 'fake' }).aspectRatio, 'auto');
});

test('player preferences persist and recover defaults from malformed storage', () => {
  const storage = storageWith();
  const saved = writePlayerPreferences(storage, { ...DEFAULT_PLAYER_PREFERENCES, playbackRate: 1.5, aspectRatio: 'zoom' });
  assert.equal(saved.playbackRate, 1.5);
  assert.deepEqual(readPlayerPreferences(storage), saved);
  storage.setItem('spicexl:player-preferences:v1', '{broken');
  assert.deepEqual(readPlayerPreferences(storage), normalizePlayerPreferences());
});

test('legacy audio preferences stay automatic until the user explicitly chooses a language', () => {
  const legacy = normalizePlayerPreferences({ audioLanguage: 'en' });
  assert.equal(legacy.audioLanguage, 'en');
  assert.equal(legacy.audioLanguageExplicit, false);
  const explicit = normalizePlayerPreferences({ audioLanguage: 'ko', audioLanguageExplicit: true });
  assert.equal(explicit.audioLanguageExplicit, true);
});

test('series server preference persists independently from episode resume state', () => {
  const storage = storageWith();
  const initial = readPlayerPreferences(storage);
  const saved = rememberServerForSeries(initial, 'tv:show-42', 'sparky|sparky route|1080p|ko');
  writePlayerPreferences(storage, saved);
  const restored = readPlayerPreferences(storage);
  assert.equal(preferredServerForSeries(restored, 'tv:show-42'), 'sparky|sparky route|1080p|ko');
  assert.equal(preferredServerForSeries(restored, 'tv:show-42:s2:e3'), '');
});

test('server preference storage is bounded and malformed entries are ignored', () => {
  const value = normalizePlayerPreferences({ serverBySeries: { 'tv:ok': 'server-a', '': 'bad', 'tv:bad': '', 'tv:object': { nope: true } } });
  assert.deepEqual(value.serverBySeries, { 'tv:ok': 'server-a' });
});

test('production source flow restores subtitle language by metadata and saves off explicitly', () => {
  assert.match(app, /const preferredSubtitle=String\(playbackPreferences\.subtitleLanguage\|\|''\)\.trim\(\)\.toLowerCase\(\)/);
  assert.match(app, /if\(id==='off'\)\{savePlaybackPreferences\(\{subtitleLanguage:''\}\)/);
  assert.match(app, /preferredServerForSeries\(playbackPreferences,seriesPreferenceKey\(requestedItem\)\)/);
});

test('the settings panel exposes implemented subpages and omits unsupported settings', () => {
  for (const page of ['server', 'quality', 'speed', 'subtitles', 'appearance', 'aspect']) {
    assert.ok(app.includes(`settingRow('${page}'`), `the ${page} setting has a real submenu`);
  }
  assert.match(app, /\[0\.5,0\.75,1,1\.25,1\.5,1\.75,2\]/);
  assert.match(app, /This stream provides one/);
  assert.match(app, /No selectable quality variants or verified alternate resolutions are available/);
  const settings = app.match(/function settingsPageMarkup\(page=playerSettingsPage\)\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.doesNotMatch(settings, /Audio Boost|Download|Connect Wallet/);
  assert.match(app, /data-aspect-choice=/);
  assert.match(app, /data-subtitle-opacity/);
});

test('saved playback speed takes precedence over stale source snapshots during resume', () => {
  const restore = app.match(/function restorePlayback\(snapshot,forcePlay=false,token=playbackAttemptId,onRestored=\(\)=>\{\}\)\{([\s\S]*?)\nfunction /);
  assert.ok(restore, 'playback restoration remains in place');
  assert.match(restore[1], /video\.playbackRate=playbackPreferences\.playbackRate/);
  assert.doesNotMatch(restore[1], /video\.playbackRate=Number\(snapshot\.rate\)/);
});
