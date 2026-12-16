import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [app, styles] = await Promise.all([
  readFile(new URL('../app.js', import.meta.url), 'utf8'),
  readFile(new URL('../styles.css', import.meta.url), 'utf8')
]);

test('Home enrichment runs one job at a time and yields to recent foreground input', () => {
  assert.ok(/homeBackgroundTasks\[homeBackgroundTaskIndex\+\+\]/.test(app), 'background feed work is serialized so concurrent enrichment cannot monopolize the WebView');
  assert.ok(/function scheduleIdleWork\(callback\)[\s\S]*?lastForegroundInputAt<700[\s\S]*?requestIdleCallback\(run\)/.test(app), 'idle work waits for genuine idle time and recent user input has priority');
  assert.ok(/document\.addEventListener\('pointerdown',noteForegroundInput,\{capture:true,passive:true\}\)/.test(app), 'touches update the foreground-priority clock before click handlers run');
  const loadCore = app.slice(app.indexOf('async function loadHomeRailPages'), app.indexOf('async function loadAdditionalHomeRails'));
  const loadGenres = app.slice(app.indexOf('async function loadAdditionalHomeRails'), app.indexOf('async function loadRecentAnime'));
  assert.ok(/updateHomeShelves\(/.test(loadCore), 'core enrichment updates only its shelves');
  assert.ok(/updateHomeShelves\(/.test(loadGenres), 'genre enrichment updates only its shelves');
  assert.ok(!/\brender\(\)/.test(loadCore), 'core enrichment must not rebuild the full Home DOM');
  assert.ok(!/\brender\(\)/.test(loadGenres), 'genre enrichment must not rebuild the full Home DOM');
});

test('priority Home categories are scheduled before heavyweight catalogue warming', () => {
  const tasks = app.slice(app.indexOf('const homeBackgroundTasks=['), app.indexOf('];', app.indexOf('const homeBackgroundTasks=[')));
  assert.ok(tasks.indexOf('loadPriorityHomeCategories') < tasks.indexOf('warmCatalogueViewCache'), 'recent anime and regional drama rails should not wait behind catalogue warming');
});

test('regional and anime enrichment accept normalized metadata instead of exact API formatting', () => {
  const regional = app.slice(app.indexOf('async function loadRegionalDramaCollections'), app.indexOf('async function loadHomeRailPages'));
  const anime = app.slice(app.indexOf('async function loadRecentAnime'), app.indexOf('async function loadAnimeBest'));
  assert.match(app, /normalizedLanguage=.*split\(\/\[-_\]\//, 'regional language codes such as ko-KR and zh-CN should normalize to their language root');
  assert.match(app, /normalizedGenres=.*genre_ids/, 'Recent Anime metadata should preserve numeric animation genre IDs for classification');
});

test('Home cards defer provider probing during first paint', () => {
  const sectionBody = app.slice(app.indexOf('function section('), app.indexOf('function titleKey('));
  assert.match(sectionBody, /card\(x,i\*35,scope,\{checkAvailability:false\}\)/, 'Home poster rendering must not block itself on one provider check per card');
});

test('Home shelf ordering is initialized after genre shelf configuration', () => {
  assert.ok(app.indexOf('const HOME_SHELF_ORDER=') > app.indexOf('const HOME_GENRE_SHELVES=['), 'shelf order must not read genre config in its temporal dead zone');
});

test('featured releases refresh after both the live Home response and deferred release feeds', () => {
  const loadHome = app.slice(app.indexOf('async function loadHome(){'), app.indexOf('async function refreshFeaturedReleases'));
  const loadCore = app.slice(app.indexOf('async function loadHomeRailPages'), app.indexOf('async function loadAdditionalHomeRails'));
  assert.match(loadHome, /refreshFeaturedReleases\(\{force:true\}\)/, 'new Home snapshots bypass the previous featured-cache throttle');
  assert.match(loadCore, /refreshFeaturedReleases\(\{force:true\}\)/, 'newly fetched release pages also refresh the carousel');
  assert.match(app, /movieCandidates\.slice\(0,60\),\.\.\.tvCandidates\.slice\(0,40\)/, 'bounded movie and TV feeds are both eligible for release ranking');
});

test('warm Home revalidation does not replace the retained prepared DOM', () => {
  const loadHome = app.slice(app.indexOf('async function loadHome(){'), app.indexOf('async function refreshFeaturedReleases'));
  assert.match(loadHome, /if\(needsWarmup\)revealPreparedHome\(\)/,
    'only the initial warm-up may reveal Home; background revalidation must stay staged');
  assert.doesNotMatch(loadHome, /homeLastLoadedAt=Date\.now\(\);\s*revealPreparedHome\(\);/,
    'a later Home response must not force a full DOM replacement');
});

test('the featured carousel ranks recent TV premieres with movies and preserves their media type', () => {
  assert.match(app, /type=tv&year=\$\{currentYear\}/, 'the latest current-year TV discovery pages are considered');
  assert.match(app, /popular_tv\?\.results[\s\S]*?airing_anime\?\.results/, 'Home TV and anime feeds are included alongside the current-year TV feed');
  assert.match(app, /featuredMediaLabel\(item\)/, 'the featured metadata identifies a movie or TV series');
  assert.match(app, /play\.dataset\.type=String\(item\.type\|\|'movie'\)/, 'the Play action retains the selected title type');
  assert.match(app, /releaseKey\(candidate\.type,candidate\.id\)/, 'movie and TV metadata with matching IDs are kept distinct');
  assert.match(app, /selectFeaturedReleases\(cache\.items,cache\.items\)/, 'cached mixed-media slides keep their original media types on restart');
});

test('incremental Home shelf appends deduplicate cards by their stable card key', () => {
  assert.ok(/function updateHomeShelves\(/.test(app), 'incremental Home shelf updater exists');
  assert.ok(/data-card-key/.test(app), 'existing stable card identity is used');
  assert.ok(/insertAdjacentHTML\('beforeend'/.test(app), 'only missing cards are appended');
  assert.ok(/job\.items\.slice\(job\.offset,job\.offset\+Math\.min\(1,budget,availableSlots\)\)/.test(app), 'a single card is inserted per idle callback to keep touch scrolling responsive');
  assert.ok(/items\.slice\(0,homeRailLimit\)\.map/.test(app), 'each populated Home rail mounts its complete prepared batch');
  assert.ok(/function enqueueHomeRailContinuation\(rail\)/.test(app), 'remaining Home items stay queued and append when the user reaches that rail');
  assert.ok(/homeRailContinuations\.set\(rail,job\)/.test(app), 'unrendered cards remain available instead of being dropped or capped');
  assert.ok(/scheduleIdleWork\(append\)/.test(app), 'card hydration yields to foreground input instead of being forced during busy frames');
  assert.ok(/homeScrollActive\)\{keys\.forEach\(key=>pendingHomeShelfKeys\.add\(key\)\);return;\}/.test(app), 'Home DOM updates pause while a touch scroll is active');
  assert.ok(/homeScrollIdleTimer=setTimeout\(\(\)=>\{[\s\S]*?\},500\)/.test(app), 'queued shelf work resumes only after a meaningful pause in touch scrolling');
  assert.ok(/const initial=list;/.test(app), 'Home does not hide prepared rail titles behind a delayed mobile slice');
  assert.ok(/function homeShelfPrefetchMargin\(\)\{return Math\.max\(900,Math\.round\(innerHeight\*1\.25\)\)\}/.test(app), 'only near-future shelves should enter the rendering queue while scrolling');
  assert.ok(/rootMargin:`\$\{homeShelfPrefetchMargin\(\)\}px 0px`/.test(app), 'shelf hydration radius follows the mobile viewport instead of eagerly activating three screens');
  assert.ok(/homeShelfPrefetchMargin\(\)/.test(app), 'far shelves use the same bounded prefetch horizon as the observer');
});

test('touch devices avoid expensive sibling poster hover filters', () => {
  assert.match(styles, /@media\s*\(hover:none\),\s*\(pointer:coarse\),\s*\(max-width:820px\)[\s\S]*?\.rail:has\(\.card:hover\)[\s\S]*?filter:none/);
  assert.match(styles, /@media\s*\(hover:none\),\s*\(pointer:coarse\),\s*\(max-width:820px\)[\s\S]*?\.card \.poster img \{ transition:none; \}/);
  assert.match(styles, /@media\s*\(hover:none\),\s*\(pointer:coarse\),\s*\(max-width:820px\)[\s\S]*?\.card \{ animation:none !important; animation-delay:0s !important; \}/);
  assert.match(styles, /@media\s*\(hover:none\),\s*\(pointer:coarse\),\s*\(max-width:820px\)[\s\S]*?body::before \{ animation:none; filter:none; \}/);
  assert.match(styles, /@media\s*\(hover:none\),\s*\(pointer:coarse\),\s*\(max-width:820px\)[\s\S]*?\.stage-glow \{ animation:none; \}/);
  assert.match(styles, /@media\s*\(hover:none\),\s*\(pointer:coarse\),\s*\(max-width:820px\)[\s\S]*?\.mobile-bottom-nav,[\s\S]*?backdrop-filter:none/);
  assert.match(styles, /@media\s*\(hover:none\),\s*\(pointer:coarse\),\s*\(max-width:820px\)[\s\S]*?\.home-reference > \.section:not\(\.home-resume-shelf\) \{ contain-intrinsic-size:auto 320px; \}/);
});
