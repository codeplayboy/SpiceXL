import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const registry=app.match(/const HOME_GENRE_SHELVES=\[([\s\S]*?)\n\];/);
assert.ok(registry,'Home genre registry must exist');
const keys=[...registry[1].matchAll(/key:'([^']+)'/g)].map(match=>match[1]);

test('Home registry contains exactly the supported unique configured rails',()=>{
  assert.equal(keys.length,29,'29 supported extended rails plus 13 core rails remain after removing unsupported rails');
  assert.equal(new Set(keys).size,keys.length,'extended Home rail keys must be unique');
  for(const required of ['horror_movies','romance_movies','family_entertainment','documentary_movies','psychological_thriller','sports_movies','kdramas','cdramas']){
    assert.ok(app.includes(`'${required}'`)||app.includes(`key:'${required}'`),`${required} must remain configured`);
  }
  assert.doesNotMatch(registry[1],/key:'family_movies'/,'family_movies must not remain configured');
  for(const removed of ['coming_of_age_movies','survival_movies','supernatural_movies','martial_arts_movies','disaster_movies','horror_tv','fantasy_tv']){
    assert.doesNotMatch(registry[1],new RegExp(`key:'${removed}'`),`${removed} must not remain registered`);
  }
  assert.match(app,/const HOME_SHELF_ORDER=\[[\s\S]*\.\.\.HOME_GENRE_SHELVES\.map/);
  assert.match(app,/startupHomeRailKeys=\[[\s\S]*\.\.\.HOME_GENRE_SHELVES\.map/);
});

test('prepared Home keeps its DOM instead of rebuilding rails on same-route updates',()=>{
  assert.match(app,/if\(!state\.loading&&state\.page==='home'&&activeViewKey==='home'&&currentViewKey\(\)==='home'&&app\.querySelector\('\.home-reference'\)\)/);
  assert.match(app,/let preparedHomeView=null/);
  assert.match(app,/preparedHomeView=document\.querySelector\('\.home-reference'\)\?\.closest\('main'\)/);
});

test('Home rendering preserves configured rails even when a provider returns no eligible records',()=>{
  assert.match(app,/allowEmpty:homeWarmupReady/);
  assert.match(app,/configured:startupHomeRailKeys\.length/);
  assert.match(app,/homeCategoryMatches\(item,shelf\)/);
});
