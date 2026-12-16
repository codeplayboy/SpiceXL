import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Kids catalogue trusts only the dedicated family-animation feed or verified metadata', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(source, /function matchesCatalogueMode\(item,mode\)\{if\(mode==='kids'\)return isVerifiedKidsItem\(item\)/,
    'Kids must filter retained and newly fetched cards through the authoritative family feed or full metadata.');
  assert.match(source, /item\?\.__familyFeedVerified===true/, 'The provider’s explicit animation+family genre filter is valid classification evidence.');
  assert.match(source, /const verified=recentFirst\(candidates\.map\(item=>\(\{\.\.\.normalize\(item\),__familyFeedVerified:true\}\)\)\)/, 'Kids initial batches should not block on one metadata request per title from an already genre-filtered feed.');
});

test('an incomplete persisted Kids cache cannot be treated as exhausted before 50 titles', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(source, /hasCompleteCachedCatalogue = mode=>hasCachedCatalogue\(mode\)&&\(mode==='live'\?cachedCatalogues\.live\.items\.filter\(isVerifiedLiveActionMovie\)\.length>=KIDS_INITIAL_COUNT:cachedCatalogues\[mode\]\.items\.length>=KIDS_INITIAL_COUNT\|\|mode!=='kids'&&cachedCatalogues\[mode\]\.hasMore===false\)/,
    'A cached Movies collection is complete only when it contains 50 verified live-action titles; exhausted metadata cannot certify a short cache.');
  assert.match(source, /cachedCatalogues\.kids\?\.hasMore===false\)\{state\.discoveryHasMore\.kids=true;state\.kidsDiscoveryPage=1;/,
    'Incomplete exhausted snapshots must restart the Kids feed cursor and recover additional pages.');
});

test('an underfilled cached Movies collection reopens discovery after a stale exhausted cursor', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(source, /\(cachedCatalogues\.live\?\.items\|\|\[\]\)\.filter\(isVerifiedLiveActionMovie\)\.length<KIDS_INITIAL_COUNT\)\{state\.catalogueInitialized\.live=false/,
    'Cached cards rejected by the live-action metadata gate must not count toward the initial Movies batch.');
  assert.match(source, /cachedCatalogues\.live\?\.hasMore===false\)\{state\.discoveryHasMore\.live=true;state\.catalogueFeedPage\.live=1;state\.catalogueFeedTotalPages\.live=Infinity;/,
    'A stale exhausted cursor must restart discovery so rejected animated rows can be replaced with eligible films.');
});

test('persisted Kids feed provenance survives cache sanitization and is restored for legacy snapshots', async () => {
  const cache = await readFile(new URL('../content-cache.js', import.meta.url), 'utf8');
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(cache, /SAFE_CONTENT_FIELDS = new Set\(`[^`]*__familyFeedVerified/,
    'New Kids catalogue snapshots must retain the trusted family-feed marker.');
  assert.match(source, /mode==='kids'&&Array\.isArray\(entry\?\.value\?\.items\).*items:entry\.value\.items\.map\(item=>\(\{\.\.\.item,__familyFeedVerified:true\}\)\)/,
    'Legacy Kids snapshots from the dedicated Kids cache must be trusted on restore so their posters render immediately.');
});

test('Kids pagination auto-hydrates the first batch and keeps a stable Show More action', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(source, /async function loadMoreKidsCollection\(/, 'Kids needs a dedicated paged loader.');
  assert.match(source, /pageWindow\.flatMap\(page=>\['movie','tv'\]/, 'Kids should fetch a bounded window of real family-animation movie and TV pages concurrently.');
  assert.match(source, /api\(`\/api\/discover\?\$\{new URLSearchParams\(\{page:String\(page\),type,genre:'16,10751'\}\)\}`,\{priority\}\)/, 'Kids must page through the actual family-animation movie and TV feeds, not unrelated global results.');
  assert.match(source, /kidsFeedTotalPages:cachedCatalogues\.kids\?\.kidsFeedTotalPages\|\|\{movie:Infinity,tv:Infinity\}/, 'Kids movie and TV feed cursors must advance independently and survive app restarts.');
  assert.match(source, /const KIDS_INITIAL_COUNT=50;/, 'The initial Kids collection must contain at least 50 titles.');
  assert.match(source, /const initialHydration=!state\.catalogueInitialized\[mode\]&&state\.catalogueHydrating/, 'Opening an incomplete catalogue starts the first 50-title load automatically.');
  assert.match(source, /const showMore=available\.length>0&&\(canContinue\|\|busy\);[\s\S]*?Show More/, 'Show More remains the only button label and is available at the bottom of a populated catalogue.');
  assert.match(source, /catalogueBatchRange\(currentlyLoaded,state\.catalogueVisible,KIDS_INITIAL_COUNT\)/, 'An incomplete first batch must target 50 total; a completed batch must advance by exactly 50.');
  assert.match(source, /loadMoreKidsCollection\(\{renderLifecycle:false,target:state\.kids\.length\+missing\}\)/, 'Kids Show More must retain its verified loader and stage enough items for one atomic batch.');
  assert.match(source, /loadDiscoveryBatch\(mode,missing,\{renderLifecycle:false\}\)/, 'Other catalogues must stage the complete missing batch before revealing it.');
  assert.match(source, /grid\.insertAdjacentHTML\('beforeend',batch\.map\(\(item,index\)=>card\(item,start\+index\)\)\.join\(''\)\)/, 'A completed batch must append once without rebuilding the whole view.');
});

test('catalogue batches commit atomically and always release their loading state', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(source, /async function loadDiscoveryCollectionOnce[\s\S]*?try\{[\s\S]*?\}finally\{state\.discoveryLoading\[kind\]=false;/, 'A failed discovery request must never leave a section locked in Loading more.');
  assert.match(source, /const discoveryCollectionInFlight=new Map\(\);[\s\S]*?if\(running\)\{await running;return uniqueTitles/,
    'Concurrent first-batch callers must wait for the active feed window and count its committed titles instead of exhausting retries against a busy loader.');
  assert.match(source, /const appending=state\.catalogueAppending&&state\.catalogueAppendingMode===mode;/, 'Only an active append for this category may disable its See more button.');
  assert.doesNotMatch(source, /if\(renderLifecycle&&verified\.length\)render\(\);/, 'Kids must not render partial metadata-validation pages.');
});

test('Kids pagination stops on an empty page and caps each batch so loading cannot lock forever', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(source, /let pagesRead=0;[\s\S]*?while\(before\+staged\.length<target&&pagesRead<24\)/);
  assert.match(source, /if\(!rows\.length\)state\.kidsFeedTotalPages\[type\]=Math\.min\(state\.kidsFeedTotalPages\[type\],page-1\)/);
  assert.match(source, /finally\{state\.kidsLoading=false;/);
});

test('cold Kids first batch is staged and committed atomically', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /if\(progressiveFirstBatch&&verified\.length\)\{state\.kids=/,
    'verified Kids titles must not leak into the visible grid before the full first batch is ready');
  assert.match(source, /if\(staged\.length\)\{state\.kids=recentFirst\(unique\(\[\.\.\.state\.kids,\.\.\.staged\]\)\)/,
    'the complete initial or See more batch is committed once after staging');
});

test('Android web bundle stays identical to the catalogue source', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const bundled = await readFile(new URL('../www/app.js', import.meta.url), 'utf8');
  assert.equal(bundled, source, 'Capacitor must package the same catalogue loader that the web source tests.');
});

test('non-home catalogue modes continue through their independent paged feeds without an arbitrary item cap', async () => {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(source, /catalogueFeedPage:\{live:cachedCatalogues\.live\?\.feedPage\|\|1,series:cachedCatalogues\.series\?\.feedPage\|\|1,anime:cachedCatalogues\.anime\?\.feedPage\|\|1,kids:cachedCatalogues\.kids\?\.feedPage\|\|1\}/, 'Each catalogue needs its own open-ended feed cursor, restored from persistent state.');
  assert.match(source, /const firstPage=state\.catalogueFeedPage\[kind\]/, 'Every See more request must resume at its own feed cursor.');
  assert.match(source, /new URLSearchParams\(\{page:String\(page\),type:expected\}\)/, 'TV and Movies feeds must remain type-scoped.');
  assert.match(source, /const detailBatchSize=48;for\(let index=0;index<candidates\.length&&resolved\.length<limit;index\+=detailBatchSize\)\{const enriched=await Promise\.all\(candidates\.slice\(index,index\+detailBatchSize\)/, 'Metadata lookups should be batched wider while the API client keeps a bounded request ceiling.');
  assert.match(source, /if\(kind==='anime'\)params\.set\('genre','16'\)/, 'Anime pagination must continue through animation discovery pages.');
  assert.doesNotMatch(source, /state\.cataloguePinned\[mode\]=uniqueTitles\(\[\.\.\.pinned,\.\.\.items\]\)\.slice\(0,250\)/, 'Previously loaded category cards must not be discarded at an arbitrary 250-card limit.');
});
