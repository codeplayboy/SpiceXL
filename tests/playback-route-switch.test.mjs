import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('server switching commits the exact playback route selected by the user', () => {
  const mount = app.match(/function mountStream\(\)\{([\s\S]*?)\n\}/)?.[1] || '';
  const select = app.match(/function selectPlaybackSource\(index\)\{([\s\S]*?)\nfunction /)?.[1] || '';
  const complete = app.match(/function completePendingSource\(video,token\)\{([\s\S]*?)\nfunction /)?.[1] || '';

  assert.match(app, /function playbackSourceUrl\(source/,
    'the player must have one canonical URL resolver for provider routes');
  assert.match(select, /playbackSourceUrl\(source\)/,
    'selecting a provider must stage the URL that the player will actually request');
  assert.match(mount, /playbackSourceUrl\(source/,
    'mounting must use the selected provider route, not stale video state');
  assert.match(mount, /removeAttribute\('data-stream-url'\)/,
    'remounting must clear the previous route before staging the new one');
  assert.match(complete, /playbackSourceUrl\(source\)/,
    'the pending route must be committed using the same canonical URL');
  assert.match(complete, /dataset\.streamProvider/,
    'the active video must retain provider identity for route-switch verification');
});

test('server buttons are not handled by the legacy bind-time playSource listener', () => {
  assert.doesNotMatch(app, /querySelectorAll\('\[data-quality-source\]'\)\.forEach\(b=>b\.onclick=\(\)=>playSource\(/,
    'server selection must have one handler; the legacy playSource listener can overwrite the selected provider after the switch handler runs');
});

test('media route classification accepts non-HLS direct transports', () => {
  assert.match(app, /application\/dash\+xml|\.mpd/,
    'DASH routes must not be rejected as unknown media');
  assert.match(app, /video\/mp2t|\.ts/,
    'MPEG-TS routes must be classified before validation');
  assert.match(app, /\.mov|\.mkv|\.avi/,
    'additional direct video extensions must be recognized');
});
