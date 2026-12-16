import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const cardStart = source.indexOf('function card(');
const cardEnd = source.indexOf('\nfunction section(', cardStart);
const cardRenderer = source.slice(cardStart, cardEnd);

test('regular Home movie cards route to details instead of only replacing the hero', () => {
  assert.notEqual(cardStart, -1, 'Home card renderer exists');
  assert.notEqual(cardEnd, -1, 'Home card renderer boundary exists');
  assert.doesNotMatch(
    cardRenderer,
    /data-featured|const featured\s*=|\$\{featured\}/,
    'regular Home cards must not carry the hero-scene selection marker',
  );
  assert.match(
    source,
    /if\(control\.dataset\.featured\)\{selectFeatured\(control\.dataset\.open,control\.dataset\.type\);return;\}state\.returnPage=state\.page;state\.returnScrollY=window\.scrollY;openDetail\(control\.dataset\.open,control\.dataset\.type\);/,
    'only explicitly marked hero scene controls should use hero selection; normal cards fall through to openDetail',
  );
});

test('regular catalogue cards do not render playback progress while Continue Watching retains it', () => {
  assert.doesNotMatch(cardRenderer, /progress-track|state\.shelf\.progress/);
  assert.match(source, /class="resume-progress"><i style="width:\$\{progress\}%"><\/i><\/div>/);
  assert.match(source, /state\.shelf\.progress\?\.\[title\.id\]/);
});
