import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = () => readFile(new URL('../app.js', import.meta.url), 'utf8');

test('cold catalogue presentation is gated until the organized first snapshot is ready', async () => {
  const app = await source();
  assert.match(app, /const initialHydration=!state\.catalogueInitialized\[mode\]&&state\.catalogueHydrating/);
  assert.match(app, /const content=initialHydration\?catalogueLoadingGrid\(\):available\.length\?/);
  assert.match(app, /state\.catalogueInitialized\[mode\]=displayCatalogueItems\(mode\)\.filter\(hasArtwork\)\.length>=KIDS_INITIAL_COUNT\|\|!state\.discoveryHasMore\[mode\];persistCatalogueSnapshot\(mode\)/);
});

test('first-open hydration does not publish the live catalogue mid-fetch', async () => {
  const app = await source();
  const hydrate = app.slice(app.indexOf('async function hydrateCatalogue'), app.indexOf('async function openCatalogue'));
  assert.doesNotMatch(hydrate, /void preloadPosters\(fresh,KIDS_INITIAL_COUNT,isAndroid\?2:8\);renderCatalogueWhenIdle\(\)/);
  assert.match(app, /if\(!state\.catalogueInitialized\[mode\]&&state\.catalogueHydrating\)\{updateSectionNavigation\(\);syncPageLoadingOverlay\(\);return true;\}/);
});

test('an organized cached snapshot remains the immediate fast path', async () => {
  const app = await source();
  assert.match(app, /const alreadyInitialized=!needsFirstBatch&&state\.catalogueInitialized\[mode\];/);
  assert.match(app, /state\.catalogueHydrating=!alreadyInitialized;\s*render\(\);\s*if\(!alreadyInitialized\)void hydrateCatalogue\(mode,request\);/);
});
