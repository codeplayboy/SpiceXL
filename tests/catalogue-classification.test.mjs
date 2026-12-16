import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { classifyCatalogueItem, isVerifiedLiveActionMovie, playbackApiType } from '../catalogue-classification.js';

test('TV catalogue classification separates anime, western animation, and live-action series by metadata', () => {
  assert.equal(classifyCatalogueItem({ type: 'tv', title: 'JUJUTSU KAISEN', original_language: 'ja', genres: ['Animation', 'Action & Adventure'] }), 'anime');
  assert.equal(classifyCatalogueItem({ type: 'tv', title: 'Family Guy', original_language: 'en', genres: ['Animation', 'Comedy'] }), 'animation');
  assert.equal(classifyCatalogueItem({ type: 'tv', title: 'Law & Order', original_language: 'en', genres: ['Crime', 'Drama'] }), 'series');
});

test('TV catalogue classification recognizes numeric animation genre IDs from provider feeds', () => {
  assert.equal(classifyCatalogueItem({ type: 'tv', title: 'Elena of Avalor', genre_ids: [16, 10751], original_language: 'en' }), 'animation');
  assert.equal(classifyCatalogueItem({ type: 'tv', title: 'Star vs. the Forces of Evil', genres: [{ id: 16 }, { id: 10751 }], original_language: 'en' }), 'animation');
});

test('playback source and subtitle lookups use the anime provider namespace for verified anime', () => {
  const kamui = {
    type: 'tv', title: "KAMUI: He's Behind You", original_language: 'ja',
    genres: ['Animation', 'Comedy']
  };
  assert.equal(playbackApiType(kamui), 'anime');
  assert.equal(playbackApiType({ type: 'tv', title: 'The Crown', original_language: 'en', genres: ['Drama'] }), 'tv');
  assert.equal(playbackApiType({ type: 'movie', title: 'Anime Feature', original_language: 'ja', genres: ['Animation'] }), 'movie');
});

test('Movie catalogue classification excludes anime and family animation without dropping live-action titles', () => {
  assert.equal(classifyCatalogueItem({ type: 'movie', title: 'Coco', original_language: 'en', genres: ['Family', 'Animation'] }), 'animation');
  assert.equal(classifyCatalogueItem({ type: 'movie', title: 'The Dark Knight', original_language: 'en', genres: ['Action', 'Crime'] }), 'movie');
  assert.equal(classifyCatalogueItem({ type: 'movie', title: 'Anime Feature', original_language: 'ja', genres: ['Animation'] }), 'animation');
});

test('summary-only discover rows conservatively flag explicit anime and animation wording', () => {
  assert.equal(classifyCatalogueItem({ type: 'tv', title: 'Family Guy', overview: 'Animated series featuring the Griffin family.' }), 'animation');
  assert.equal(classifyCatalogueItem({ type: 'tv', title: 'Naruto', overview: 'A Japanese anime adventure.' }), 'anime');
  assert.equal(classifyCatalogueItem({ type: 'tv', title: 'The Crown', overview: 'A historical drama.' }), 'unknown');
});

test('Movies rejects unclassified release-feed rows until metadata verifies they are live-action', () => {
  const summaryOnly = {
    id: '1465063', type: 'movie', title: 'Forgotten Island', year: '2026',
    overview: 'Two friends travel through a magical island and fight to return home.',
    __catalogueMetadataUnavailable: true
  };
  const verifiedAnimation = {
    ...summaryOnly,
    genres: ['Animation', 'Adventure', 'Fantasy', 'Comedy', 'Family'],
    original_language: 'en',
    release_date: '2026-09-10'
  };

  assert.equal(isVerifiedLiveActionMovie(summaryOnly), false,
    'unknown metadata must not be treated as proof a title belongs in Movies');
  assert.equal(isVerifiedLiveActionMovie(verifiedAnimation), false,
    'the actual Forgotten Island metadata identifies it as animation');
  assert.equal(isVerifiedLiveActionMovie({
    type: 'movie', title: 'The Dark Knight', original_language: 'en', genres: ['Action', 'Crime']
  }), true, 'metadata-confirmed live-action movies remain eligible');
});

test('TV catalogue rendering keeps verified anime out of the Series section', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.ok(app.includes("const isSeriesTitle=item=>['tv','series'].includes(item?.type)&&classifyCatalogueItem(item)==='series'"),
    'the shared TV predicate must require positive live-series metadata');
  assert.ok(app.includes("const series=recentFirst(uniqueTitles([...all.filter(x=>x.type==='tv'||x.type==='series'),...state.dramas,...state.discovery.series])).filter(isSeriesTitle)"),
    'the TV catalogue must use the canonical live-series classifier, excluding anime and animation');
  assert.ok(app.includes("if(mode==='series')return recentFirst(uniqueTitles([...home.filter(isSeriesTitle),...state.dramas,...state.discovery.series])).filter(item=>isSeriesTitle(item)&&!isAnimeTitle(item))"),
    'the cached/discovered Series path must remain explicit and is expected to be tightened');
});
