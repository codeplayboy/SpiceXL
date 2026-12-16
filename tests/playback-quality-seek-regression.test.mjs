import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');

test('quality normalization keeps 4K aliases selectable', () => {
  const quality = app.match(/function sourceQualityHeight\(source\)\{([\s\S]*?)\n?\}/)?.[1] || '';
  assert.match(quality, /4080|4096|3840/, 'provider 4K aliases must not be discarded as unknown quality');
  assert.match(quality, /2160/, '4K aliases must normalize to the 2160p tier');
});

test('seek rebuffering cannot immediately enter source-failure recovery', () => {
  const attempt = app.match(/function watchPlaybackAttempt\(video,token\)\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(attempt, /seeking/, 'the playback attempt must track active seeks');
  assert.match(attempt, /video\.seeking|lastSeek|seekGrace/, 'active seek state must guard the recovery watchdog');
  assert.match(attempt, /handlePlaybackFailure/, 'genuine non-seek media failures must still recover');
});

test('internal media seeking cannot be presented as a user Seeking state', () => {
  const attempt = app.match(/function watchPlaybackAttempt\(video,token\)\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(attempt, /video\.seeking\|\|Date\.now\(\)<seekGraceUntil\)return/,
    'normal waiting events must not relabel internal media seeks as user seeking');
  assert.match(attempt, /Date\.now\(\)<playerUserSeekUntil\)setPlaybackState\('seeking','Seeking…'\)/,
    'the Seeking label must be gated by an explicit user seek window');
  assert.match(app, /playerUserSeekUntil=Date\.now\(\)\+4000/,
    'manual seek controls must mark the seek as user initiated');
});

test('fatal HLS errors during a seek are deferred before rotating servers', () => {
  const hlsErrorHandler = app.match(/player\.on\(window\.Hls\.Events\.ERROR,\(_,data\)=>\{([\s\S]*?)\n    \}\);/)?.[1] || '';
  assert.match(hlsErrorHandler, /video\.seeking\|\|state\.playbackStatus==='seeking'/);
  assert.match(hlsErrorHandler, /setTimeout/);
  assert.match(hlsErrorHandler, /readyState<2\|\|video\.error/);
});

test('HLS audio defaults to the title original language before other advertised renditions', () => {
  assert.match(app, /const expected=titleLanguage\?\[titleLanguage,\.\.\.advertised\.filter/,
    'the title original language must be the first automatic rendition preference');
  assert.match(app, /const requestedAudio=audioTrackManuallySelected\?playbackPreferences\.audioLanguage:''/,
    'a saved language must not override the native default unless the user explicitly chose it');
});
