import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('replacing a playback source must not autoplay when the saved player state is paused', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const mount = source.slice(source.indexOf('function mountStream(){'), source.indexOf('function currentViewKey(){'));
  const autoplayDisabled = mount.indexOf("video.autoplay=false;video.removeAttribute('autoplay');");
  assert.ok(autoplayDisabled >= 0 && autoplayDisabled < mount.indexOf("video.removeAttribute('src')"),
    'the autoplay attribute must be disabled before mountStream replaces the source');
  assert.match(source, /function restorePlayback\(snapshot,forcePlay=false/,
    'playback start must be controlled by the restored play/pause snapshot');
});
