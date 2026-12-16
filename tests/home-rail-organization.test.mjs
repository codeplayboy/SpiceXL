import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = () => readFile(new URL('../app.js', import.meta.url), 'utf8');

test('Top Rated is a movie rail and cannot be filled by K/C dramas', async () => {
  const app = await source();
  assert.match(app, /function refreshTopRatedRail\(\)[\s\S]*?filter\(item=>item\?\.type==='movie'&&Number\.isFinite\(Number\(item\.rating\)\)\)/);
  assert.match(app, /top_rated_movies:\{\.\.\.\(top\|\|\{\}\),results:topMovies\.slice\(0,homeRailLimit\)\}/);
  const homeRails = app.slice(app.indexOf('async function loadHomeRailPages'), app.indexOf('async function loadAdditionalHomeRails'));
  assert.match(homeRails, /filter\(item=>item\?\.type==='movie'&&Number\.isFinite\(Number\(item\.rating\)\)\)/);
});

test('New in the catalogue does not retain an old cached rail as its candidate pool', async () => {
  const app = await source();
  assert.match(app, /const merged=key==='new_releases'\?\[\]:\[\.\.\.base\]/);
  assert.match(app, /function isFreshNewRelease\(item\)/);
  assert.match(app, /new_releases:\{\.\.\.\(rail\|\|\{\}\),results:fresh\.slice\(0,homeRailLimit\)\}/);
});

test('K/C drama refresh is independent from the generic Home snapshot timestamp', async () => {
  const app = await source();
  assert.match(app, /regionalDramaLastSync=Number\(window\.localStorage\.getItem\('spicexl:regional-drama-sync-at'\)\)/);
  assert.match(app, /if\(state\.regionalDramasLoading\)return;/);
  assert.match(app, /try\{window\.localStorage\.setItem\('spicexl:regional-drama-sync-at',String\(regionalDramaLastSync\)\)\}catch\{\}/);
  assert.match(app, /return sortRegionalDramas\(uniqueTitles\(verified\)\)\.slice\(0,homeRailLimit\)/);
});
