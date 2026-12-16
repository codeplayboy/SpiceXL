import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('catalogue results render before poster warmup completes', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');

  assert.doesNotMatch(
    app,
    /(?:kids|dramas|animeBest|extras\[kind\]|discovery\[kind\])\s*=\s*[^;]*await preloadPosters/,
    'collection state must not wait for poster warmup before it is rendered'
  );
});

test('cached series reconciliation removes the stale first page before restoring 50 current cards', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const syncReconcile = app.match(/function reconcileCachedCatalogue\(main,mode[\s\S]*?\n\}/)?.[0] || '';
  const idleReconcile = app.match(/function reconcileCachedCatalogueWhenIdle\(main,mode,key\)[\s\S]*?\n\}/)?.[0] || '';

  assert.match(syncReconcile, /grid\.replaceChildren\(fragment\)/,
    'a stale cached grid must not retain duplicate cards when its current 50-card sequence is rebuilt');
  assert.match(idleReconcile, /grid\.replaceChildren\(fragment\)/,
    'idle reconciliation must also replace stale nodes after staging the complete current sequence');
});

test('search results render immediately instead of waiting for poster downloads', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /const cached=append\?null:contentCache\.read\(cacheableApiKey\(path\)\);[\s\S]*?if\(cached\)\{applyResults\(cached\.value\);if\(!cached\.stale\)return;\}/,
    'a previous search page must be restored synchronously before any poster warmup');
  assert.match(app, /state\.results=append\?uniqueTitles\(\[\.\.\.state\.results,\.\.\.items\]\):items;[\s\S]*?state\.searching=false;[\s\S]*?render\(\);void preloadPosters\(items,24,3\)/,
    'poster warmup must follow rendering for both first and subsequent pages');
});

test('title details use persisted metadata for the first paint and refresh it without a loading replacement', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /const cached=contentCache\.read\(cacheableApiKey\(path\)\);state\.modal=normalize\(\{\.\.\.item,\.\.\.\(cached\?\.value\|\|\{\}\)\}\);state\.detailLoading=false/,
    'catalogue metadata must render immediately while missing detail fields refresh in the background');
  assert.match(app, /api\(path,\{onCacheRefresh:fresh=>applyDetailResponse\(fresh,id,request\)\}\)/,
    'stale title metadata should update in the background when a refresh succeeds');
});

test('cached catalogue metadata never includes playback endpoint payloads', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const cache = await readFile(new URL('../content-cache.js', import.meta.url), 'utf8');
  assert.match(app, /function cacheableApiKey\(path\)[\s\S]*?\(discover\|details\|search\|season\)/);
  assert.match(cache, /source\|stream\|subtitle\|token\|secret\|authorization\|embed\|playback\|provider\|url/,
    'only safe catalogue metadata may be persisted; playback routes and subtitle URLs must stay transient');
});

test('catalogue navigation renders the existing catalogue immediately while discovery continues', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');

  assert.match(
    app,
    /async function openCatalogue\(mode\)[\s\S]*?state\.page='movies';[\s\S]*?render\(\);if\(!alreadyInitialized\)void hydrateCatalogue\(mode,request\);/,
    'navigation must render immediately without synchronously merging and persisting the catalogue before background hydration'
  );
  assert.doesNotMatch(
    app,
    /async function openCatalogue\(mode\)[\s\S]*?await Promise\.all\(tasks\)/,
    'navigation must never hold the first usable catalogue view behind every discovery request'
  );
});

test('background Home loading never blocks a catalogue selected by the user', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /state\.loading&&state\.page==='home'\?loadingView\(\)/,
    'The global Home request may show its skeleton only on Home; navigation must paint the chosen section immediately.');
});

test('initial verified discovery cards stay staged until the 50-title batch is ready', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /new ResilientApiClient\(\{endpoints:runtimeConfig\.apiBases,timeoutMs:runtimeConfig\.requestTimeoutMs,health:apiHealth,maxConcurrentRequests:24,fetcher:apiFetch\}\)/,
    'the visible catalogue loader should keep bounded concurrency and the Android API-only native transport');
  assert.doesNotMatch(app, /onBatch:progressiveFirstBatch\?append:undefined/,
    'the initial 50-title batch must remain staged instead of being partially revealed');
  assert.match(app, /const detailBatchSize=48/,
    'first-page metadata should be queued in wider batches while the API client enforces its 24-request concurrency ceiling');
  assert.doesNotMatch(app, /if\(progressiveFirstBatch&&added\.length\)\{state\.discovery\[kind\]=/,
    'the first batch must not commit partial pages');
  assert.match(app, /if\(staged\.length\)\{state\.discovery\[kind\]=uniqueTitles/,
    'first load and See more both commit complete staged batches');
});

test('TV and Anime discovery prefetch bounded windows of feed pages to avoid serial page latency', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /const pageWindowSize=kind==='anime'\|\|kind==='series'\?6:kind==='live'\?4:1/,
    'TV and Anime retain their wider bounded page window while Movies overlaps a smaller four-page window.');
  assert.match(app, /const pageResults=await Promise\.allSettled\(pageWindow\.map\(async page=>\{[\s\S]*?return \{page,data:await api\(`/,
    'discovery pages should be fetched concurrently with the existing API client');
  assert.match(app, /for\(const result of pageResults\)\{[\s\S]*?const \{page,data\}=result\.value/,
    'prefetched results must be processed in deterministic page order');
});

test('Movies also prefetches a bounded page window to complete its cold first 50 without serial feed waits', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /const pageWindowSize=kind==='anime'\|\|kind==='series'\?6:kind==='live'\?4:1/);
  assert.match(app, /const windowRows=\[\];[\s\S]*?if\(windowRows\.length\)await collect\(windowRows\)/,
    'Movie page results should be staged together after their bounded parallel fetch window resolves.');
});

test('Movies verifies animation metadata before counting rows and still fills the 50-title batch', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const recent = app.match(/async function loadRecentCatalogueReleases\(mode[\s\S]*?\n\}/)?.[0] || '';
  const discovery = app.match(/async function loadDiscoveryCollectionOnce\(kind[\s\S]*?\n\}/)?.[0] || '';
  assert.match(recent, /if\(mode==='live'\)\{const verified=await resolveCatalogueItems\(mode,candidates\.map\(normalize\),\{limit:target,accept:hasReleasedByToday\}\)/,
    'The first movie batch must verify genres and release status before counting a title.');
  assert.match(discovery, /kind==='live'\s*\?await resolveCatalogueItems\(kind,rows\.map\(normalize\),\{limit:Math\.max\(0,limit-staged\.length\),accept:hasReleasedByToday\}\)/,
    'Movie pagination must use the same strict metadata gate to backfill excluded animation titles.');
  assert.match(app, /if\(mode==='live'\)return isVerifiedLiveActionMovie\(item\)&&isLiveActionMovie\(item\)/,
    'Unknown or explicitly animated items must not enter the Movies catalogue, including from cache.');
  assert.match(app, /if\(current<KIDS_INITIAL_COUNT\)\{if\(mode==='kids'\)await loadMoreKidsCollection[\s\S]*?else await loadDiscoveryBatch\(mode,KIDS_INITIAL_COUNT-current/,
    'The initial visible count should still backfill valid titles until it reaches fifty when more pages exist.');
  assert.match(app, /const priorityCatalogueImage=catalogue&&delay<8;[\s\S]*?loading="\$\{priorityCatalogueImage\?'eager':posterAttributes\.loading\}"[\s\S]*?fetchpriority="\$\{priorityCatalogueImage\?'high':catalogue\?'auto':posterAttributes\.fetchpriority\}"/,
    'Only the initial viewport should eagerly request posters; offscreen posters must remain lazy to avoid competing with navigation.');
  assert.match(app, /void preloadPosters\(fresh,KIDS_INITIAL_COUNT,8\)/,
    'The first 50 current-year movie posters should be warmed concurrently after the titles are committed.');
});

test('background catalogue enrichment puts newly released titles ahead of older retained items', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');

  assert.match(
    app,
    /cataloguePinned:Object\.fromEntries\(\['live','series','anime','kids'\]\.map\(mode=>\[mode,cachedCatalogues\[mode\]\?\.items\|\|\[\]\]\)\)/,
    'each catalogue should restore its retained ordering from the persistent cache before navigation'
  );
  assert.match(
    app,
    /function pinCatalogueItems\(mode,items=catalogueItems\(mode\)\)[\s\S]*?const next=mode==='live'\?orderLiveCatalogue\(combined\):recentFirst\(combined\)/,
    'existing items should be retained, with the live catalogue using its stable current-year-first order'
  );
  assert.match(
    app,
    /function displayCatalogueItems\(mode\)[\s\S]*?mode==='live'\?orderLiveCatalogue\(items\):recentFirst\(items\)/,
    'rendered live results must keep 2026 releases first and older titles in a stable randomized order'
  );
});

test('all catalogue types discover current-year releases independently of popularity feeds', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /release_date:detail\.release_date\|\|detail\.first_air_date\|\|item\.release_date/,
    'resolved release dates must survive metadata enrichment so titles can be ordered by actual release day');
  assert.match(app, /adult:enriched\.adult,release_date:enriched\.release_date,first_air_date:enriched\.first_air_date/,
    'the in-memory metadata cache must retain those dates across section revisits');
  assert.match(app, /function recentCatalogueFeedPath\(mode,type,year=new Date\(\)\.getFullYear\(\),page=1\)[\s\S]*?year:String\(year\)/);
  assert.match(app, /if\(mode==='kids'\)params\.set\('genre','16,10751'\)/);
  assert.match(app, /if\(mode==='anime'\)params\.set\('genre','16'\)/);
  assert.match(app, /const requests=types\.flatMap\(type=>Array\.from\(\{length:pageCount\}/,
    'the Kids current-year refresh must use multiple movie and TV pages without an arbitrary ten-title cap');
  assert.match(app, /function hasReleasedByToday\(item\)[\s\S]*?date<=Date\.now\(\)/);
  assert.match(app, /async function loadRecentCatalogueReleases\(mode[\s\S]*?recentCatalogueFeedPath\(mode,type,year,page\)/);
  assert.match(app, /async function refreshCatalogueSnapshot\(mode\)[\s\S]*?loadRecentCatalogueReleases\(mode/);
  assert.match(app, /async function hydrateCatalogue\(mode,request\)[\s\S]*?mode==='live'\)\{fresh=await loadRecentCatalogueReleases\(mode,\{target:KIDS_INITIAL_COUNT\}\)/,
    'Movies load a full current-year batch, validating metadata to exclude animation before rendering.');
  assert.match(app, /\}else\{const results=await Promise\.all\(\[loadRecentCatalogueReleases\(mode,\{target:20\}\),resolveCatalogueItems\(mode,catalogueCandidates\(mode\),\{limit:KIDS_INITIAL_COUNT\}\)\]\)/,
    'Other catalogues validate a bounded recent slice, then stage the balance from existing candidates or the matching paged feed.');
  assert.match(app, /const resolved=kind==='live'\s*\?await resolveCatalogueItems\(kind,rows\.map\(normalize\)/,
    'Movie discovery rows must be genre-verified before they are rendered.');
  assert.match(app, /async function openCatalogue\(mode\)[\s\S]*?Date\.now\(\)-\(catalogueRefreshLastRun\.get\(mode\)\|\|0\)>10\*60\*1000\)void refreshCatalogueSnapshot\(mode\)/);
});

test('current-year release refresh scans multiple pages before adding older catalogue entries', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /function recentCatalogueFeedPath\(mode,type,year=new Date\(\)\.getFullYear\(\),page=1\)[\s\S]*?new URLSearchParams\(\{page:String\(page\),type,year:String\(year\)\}\)/,
    'Release feed URLs must preserve page cursors rather than pinning every lookup to page one.');
  assert.match(app, /async function loadRecentCatalogueReleases\(mode,[\s\S]*?pageCount=Math\.min\(4,[\s\S]*?recentCatalogueFeedPath\(mode,type,year,page\)/,
    'Fresh-start hydration must collect multiple current-year pages so new releases are not displaced by page-one popularity results.');
  assert.doesNotMatch(app.match(/async function loadRecentCatalogueReleases\(mode[\s\S]*?\n\}/)?.[0]||'', /fetchYear\(currentYear-1\)/,
    'A short current-year lane should go directly to the already-paged full catalogue, not spend another round trip paging the previous year.');
  assert.match(app, /loadRecentCatalogueReleases\(mode,\{priority:10,target:20\}\)/,
    'Background refresh should stay bounded while first-open hydration can fill the complete initial batch.');
  assert.match(app, /loadRecentCatalogueReleases\(mode,\{target:20\}\)[\s\S]*?loadKidsCollection\(\{renderLifecycle:false\}\)/,
    'Kids must prioritize a bounded recent-release slice, then use the category feed to complete the remaining verified first-batch titles.');
});

test('cached catalogue titles stay visible while the first 50 are hydrated automatically', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /const content=available\.length\?`<div class="grid catalogue-grid">/,
    'Any cached or progressively available titles remain visible while the full initial batch is being hydrated.');
  assert.match(app, /const initialHydration=!state\.catalogueInitialized\[mode\]&&state\.catalogueHydrating/,
    'Opening a cold catalogue continues its automatic first-batch hydration without a manual CTA.');
  assert.doesNotMatch(app, /if\(progressiveFirstBatch&&verified\.length\)\{state\.kids=/,
    'Kids metadata results must remain staged until the initial batch is complete.');
  assert.doesNotMatch(app, /if\(progressiveFirstBatch&&added\.length\)\{state\.discovery\[kind\]=/,
    'Other category pages must remain staged until the initial batch is complete.');
});

test('home normalization fills an empty named rail instead of rendering a blank section', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /function ensureHomeRails\(/);
  assert.match(app, /const controller=new AbortController\(\);[\s\S]*?api\('\/api\/home',\{signal:controller\.signal,timeoutMs:8500,totalTimeoutMs:8500\}\)/);
  assert.match(app, /state\.home=ensureHomeRails\(\{\.\.\.data,rails:freshRails\}\)/);
});

test('refreshing the general Home feed does not overwrite enriched 50-title language rails', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const loadHome = app.slice(app.indexOf('async function loadHome(){'), app.indexOf('async function refreshFeaturedReleases'));
  assert.match(loadHome, /for\(const key of \['airing_anime','kdramas','cdramas'\]\)/);
  assert.match(loadHome, /key==='kdramas'\?state\.kdramas:key==='cdramas'\?state\.cdramas/);
  assert.match(loadHome, /enriched\.length>incoming\.length/);
  assert.match(loadHome, /state\.home=ensureHomeRails\(\{\.\.\.data,rails:freshRails\}\)/);
});

test('home shelves keep titles visible when poster image requests fail', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /onerror="this\.closest\('\.poster'\)\?\.classList\.add\('is-fallback'\);this\.remove\(\)"/);
  assert.doesNotMatch(app, /onerror="this\.closest\('\.card'\)\?\.remove\(\)"/);
});

test('home rails retain up to 50 titles, sort newest first, and refresh while the app remains open', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const cache = await readFile(new URL('../content-cache.js', import.meta.url), 'utf8');
  assert.match(app, /const homeRailLimit=50/);
  assert.match(app, /function recentFirst\(items\)/);
  assert.match(app, /function ensureHomeRails\(home\)[\s\S]*?recentFirst\([\s\S]*?homeRailLimit/);
  assert.match(app, /function section\([\s\S]*?recentFirst\(unique\(items\)\)\.slice\(0,homeRailLimit\)/);
  assert.match(cache, /const MAX_RAIL_ITEMS = 50/);
  assert.match(app, /setInterval\(refreshHomeIfStale,60_000\)/);
  assert.match(app, /api\('\/api\/home',\{signal:controller\.signal/);
});

test('home rail cards keep rail-scoped identities so repeated titles cannot be moved between sections', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /const cachedMain=nextViewKey&&!?\(nextViewKey==='search'&&cachedSignature!==signature\)\?viewCache\.get\(nextViewKey,signature,\{allowStale:true\}\):null/, 'unchanged views restore immediately while stale search views are rebuilt for their current query');
  assert.match(app, /function reconcileCachedCatalogue\(main,mode,\{updateButton=true\}=\{\}\)[\s\S]*?nodes\.get\(fresh\.dataset\.cardKey\)\|\|fresh[\s\S]*?fragment\.append\(node\)[\s\S]*?grid\.append\(fragment\)/, 'newly loaded catalogue titles should be reconciled in one DOM batch while reusing already-decoded poster nodes');
  assert.match(app, /function viewSignature\(key\)\{if\(key==='home'\)return 'home:v1'/, 'background Home refreshes must not invalidate the already-rendered Home DOM');
  assert.match(app, /\.\.\.Object\.values\(state\.cataloguePinned\)\.flat\(\)/, 'cards restored from persistent catalogue snapshots must remain resolvable when opened');
  assert.match(app, /catalogueVisibleByMode/, 'returning to a catalogue must preserve its already-loaded page count');
  assert.match(app, /const key=`\$\{state\.page\}:\$\{scope\?`\$\{scope\}:`:''\}\$\{item\.type\|\|'movie'\}:\$\{item\.id\}`/);
  assert.match(app, /const scope=opts\.key\|\|titleKey\(title\);[\s\S]*?card\(x,i\*35,scope\)/);
  assert.match(app, /section\('Popular films',[\s\S]*?rails\.popular_movies\?\.results\|\|fallback/);
  assert.doesNotMatch(app, /function popularHomeMovies\(/, 'keep the popular feed distinct instead of masking a feed collision by mixing rails');
  assert.doesNotMatch(app, /function bind\(\)[\s\S]*?querySelectorAll\('\[data-open\]'\)/, 'high-volume card actions should use delegation instead of rebinding every card after renders');
  assert.match(app, /document\.addEventListener\('click',event=>\{const control=event\.target\.closest\('\[data-open\]'\)/);
});

test('home catalogues load additional pages from the matching movie or TV genre feed', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /async function loadHomeRailPages\(\)/);
  assert.match(app, /\['popular_movies','movie'\]/);
  assert.match(app, /\['popular_tv','tv'\]/);
  assert.match(app, /\['action_movies','movie',28\]/);
  assert.match(app, /\['scifi_movies','movie',878\]/);
  assert.match(app, /\['thriller_movies','movie',53\]/);
  assert.match(app, /\['comedy_movies','movie',35\]/);
  assert.match(app, /const firstPage=key==='new_releases'&&year\?1:2;[\s\S]*?page=firstPage;page<=3&&\(key==='new_releases'&&year\?newest\.length:merged\.length\)<homeRailLimit/,
    'New releases must read current-year pages beginning at page one rather than relying on the Home API snapshot.');
  assert.match(app, /const homeBackgroundTasks=\[[\s\S]*?\(\)=>loadHomeRailPages\(\)/);
});

test('Anime catalogue and home shelf put the newest release years first', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /const anime=recentFirst\(uniqueTitles\(\[\.\.\.animeBest,\.\.\.recentAnime,\.\.\.state\.discovery\.anime\]\)\)/);
  assert.match(app, /Latest anime releases first, followed by all-time favorites/);
  assert.match(app, /state\.animeBest=recentFirst\(uniqueTitles\(items\)\)/);
});

test('Home fills and persists the recent Japanese-anime rail from verified releases', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /async function loadRecentAnime\(\)/);
  assert.match(app, /const years=\[new Date\(\)\.getFullYear\(\),new Date\(\)\.getFullYear\(\)-1,new Date\(\)\.getFullYear\(\)-2\]/);
  assert.match(app, /Array\.from\(\{length:8\},\(_,index\)=>index\+1\)/);
  assert.match(app, /String\(item\.original_language\|\|''\)\.toLowerCase\(\)==='ja'/);
  assert.match(app, /airing_anime:\{\.\.\.\(state\.home\.rails\.airing_anime\|\|\{\}\),results:ranked\}/);
  assert.match(app, /const homeBackgroundTasks=\[[\s\S]*?\(\)=>loadRecentAnime\(\)/);
  assert.match(app, /Recent Anime/);
  assert.match(app, /writeHomeCategoryCache\(\{kdramas:\{results:state\.kdramas\},cdramas:\{results:state\.cdramas\},airing_anime:\{results:ranked\}\}\)/);
  assert.match(app, /HOME_CATEGORY_CACHE_KEY='spicexl:home-category-rails:v1'/);
  assert.match(app, /const existing=withoutCachedUnavailable\(state\.home\.rails\?\.airing_anime\?\.results\|\|\[\]\)/);
  assert.match(app, /!cachedTitleUnavailable\(item\)/);
});

test('featured Home rails target 50 real results and regional drama rows verify language metadata', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /const homeRailLimit=50/);
  const regionalLoader = app.slice(app.indexOf('async function loadRegionalDramaCollections'), app.indexOf('async function loadKidsCollection'));
  assert.match(regionalLoader, /homeRailLimit\*3/);
  assert.match(regionalLoader, /api\/details\?id=.*type=tv/);
  assert.match(regionalLoader, /originalLanguage\|\|''\)\.toLowerCase\(\);if\(originalLanguage===language/);
  assert.match(regionalLoader, /try\{const korean=await collect\(KDRAMA_QUERIES,'ko',state\.kdramas\);await waitForHomeIdle\(\);const chinese=await collect\(CDRAMA_QUERIES,'zh',state\.cdramas\)/);
  assert.match(regionalLoader, /kdramas:\{\.\.\.\(state\.home\.rails\.kdramas\|\|\{\}\),results:korean\}/);
  assert.match(regionalLoader, /cdramas:\{\.\.\.\(state\.home\.rails\.cdramas\|\|\{\}\),results:chinese\}/);
  assert.match(regionalLoader, /writeHomeCategoryCache\(\{kdramas:\{results:korean\},cdramas:\{results:chinese\},airing_anime:/);
  assert.match(regionalLoader, /!cachedTitleUnavailable\(detail\)/);
  assert.match(app, /kdramas:initialHome\?\.rails\?\.kdramas\?\.results\|\|\[\]/);
  assert.match(app, /cdramas:initialHome\?\.rails\?\.cdramas\?\.results\|\|\[\]/);
  for (const name of ['KDRAMA_QUERIES', 'CDRAMA_QUERIES']) {
    const match = app.match(new RegExp(`const ${name}=\\[([^\\]]+)\\]`));
    assert.ok(match, `${name} exists`);
    const titles = [...match[1].matchAll(/'([^']+)'/g)].map(entry => entry[1].toLowerCase());
    assert.ok(new Set(titles).size >= 50, `${name} has at least 50 distinct lookup candidates`);
  }
});


test('Home adds the requested genre shelves and a verified family-animation feed', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  for (const [key, label, genre] of [
    ['horror_movies', 'Horror', 27], ['romance_movies', 'Romance', 10749],
    ['crime_movies', 'Crime', 80], ['mystery_movies', 'Mystery', 9648],
    ['fantasy_movies', 'Fantasy', 14], ['adventure_movies', 'Adventure', 12],
    ['family_animation', 'Family animation', 16], ['documentary_movies', 'Documentaries', 99]
  ]) {
    assert.match(app, new RegExp(`key:'${key}',title:'${label}'.*genre:${genre}`));
  }
  assert.match(app, /function loadHomeRailPages\(\)[\s\S]*?HOME_GENRE_SHELVES\.map\(shelf=>\[shelf\.key,'movie',shelf\.genre\]\)/);
  assert.match(app, /key==='family_animation'\?\[1,2,3,4,5,6\]:\[1,2,3\]/);
  assert.match(app, /family_animation[\s\S]*?isVerifiedKidsItem/);
});

test('Home omits the empty upcoming shelf and keeps the populated top-rated shelf', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /Upcoming releases|upcoming_movies|loadUpcomingMovies/);
  assert.match(app, /function refreshTopRatedRail\(\)[\s\S]*?sort\(\(a,b\)=>Number\(b\.rating\)-Number\(a\.rating\)\)[\s\S]*?top_rated_movies/);
  assert.match(app, /Top rated/);
  assert.doesNotMatch(app, /homeBackgroundTasks=[\s\S]{0,400}upcoming/);
});

test('initial catalogue hydration keeps fetching bounded batches until 50 titles are ready', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /async function loadDiscoveryBatch\(kind,target=50,\{renderLifecycle=false\}=\{\}\)[\s\S]*?while\(total<target&&state\.discoveryHasMore\[kind\][\s\S]*?attempts<24[\s\S]*?emptyPasses<6/);
  assert.match(app, /if\(added\)emptyPasses=0;else if\(state\.catalogueFeedPage\[kind\]>pageBefore\)emptyPasses=0;else\{emptyPasses\+=1;await new Promise\(resolve=>setTimeout\(resolve,Math\.min\(1500,250\*emptyPasses\)\)\);\}/,
    'No-result pages advance normally, while stalled or failed pages receive bounded backoff retries instead of ending the first batch immediately.');
  assert.match(app, /const rows=items\.filter\(item=>item\?\.type===expected&&item\.id&&!isSupplemental\(item\)&&!seen\.has\(/, 'Previously loaded Home titles must be skipped before expensive per-title metadata requests.');
  assert.match(app, /loadDiscoveryBatch\(mode,KIDS_INITIAL_COUNT-current,\{renderLifecycle:false\}\)/);
  assert.match(app, /const candidates=unique\(items\.filter\(item=>item\?\.id&&hasArtwork\(item\)&&item\.type===type/,
    'Titles without usable poster artwork must not count toward the promised visible first-50 batch.');
  assert.match(app, /const accepted=enriched\.filter\(item=>hasArtwork\(item\)&&matchesCatalogueMode\(item,mode\)&&accept\(item\)\)/,
    'Resolved items must satisfy metadata exclusions and release eligibility or rejected titles consume batch slots.');
  assert.doesNotMatch(app, /firstBatchPreparing\?catalogueLoadingGrid/,
    'Cached first-page titles are never replaced by a full-page preparation screen.');
});

test('Kids and Anime See more stage and append each complete 50-title batch atomically', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /catalogueBatchRange\(currentlyLoaded,state\.catalogueVisible,KIDS_INITIAL_COUNT\)/,
    'Pagination must plan from the number of titles actually loaded, not the reserved initial page size.');
  assert.match(app, /const missing=Math\.max\(0,target-available\.length\)/);
  assert.match(app, /const visibleKeys=new Set\(\[\.\.\.\(grid\?\.querySelectorAll\('\.card\[data-card-key\]'\)\|\|\[\]\)\][\s\S]*?catalogueAppendCandidates\(available,visibleKeys/,
    'the appended batch must exclude cards already visible if refreshes reorder the catalogue during pagination');
  assert.match(app, /const end=Math\.min\(target,start\+batch\.length\)/,
    'the visible count must advance by the number of newly appended unique cards, not the requested offset');
  assert.match(app, /state\.catalogueAppendingMode===mode/,
    'A pending batch in one category must not disable another category.');
  assert.match(app, /if\(!state\.catalogueAppending\|\|event\.target\.closest\('\[data-see-more\]'\)\)return;if\(event\.target\.closest\([\s\S]*?\)cancelCatalogueAppend\(\)/,
    'Navigating away while a batch is loading must release the active view immediately.');
  assert.match(app, /loadMoreKidsCollection\(\{renderLifecycle:false,target:state\.kids\.length\+missing\}\)/);
  assert.match(app, /loadDiscoveryBatch\(mode,missing,\{renderLifecycle:false\}\)/);
  assert.match(app, /grid\.insertAdjacentHTML\('beforeend',batch\.map\(\(item,index\)=>card\(item,start\+index\)\)\.join\(''\)\)/);
  assert.doesNotMatch(app, /const batchSize=Math\.min\(12/);
  assert.doesNotMatch(app, /state\.catalogueVisible=Math\.min\(targetVisible,loadedCount\(\)\);render\(\)/);
});

test('Series discovery does not count rejected TV rows toward the 50-title batch', async () => {
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const discovery = app.match(/async function loadDiscoveryCollectionOnce\(kind[\s\S]*?\n\}\nasync function loadDiscoveryBatch/)?.[0] || '';
  assert.match(discovery, /if\(kind==='anime'\)return matchesCatalogueMode\(item,'anime'\)/);
  assert.match(discovery, /return matchesCatalogueMode\(item,'series'\)/,
    'Series fallback rows must pass the verified Series predicate before consuming the batch quota');
  assert.doesNotMatch(discovery, /return item\.type==='tv'\|\|item\.type==='series';/,
    'Unclassified TV rows must not be counted as valid Series titles');
});
