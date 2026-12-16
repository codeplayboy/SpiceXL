import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const appSource = () => readFile(new URL('../app.js', import.meta.url), 'utf8');

test('catalogues show a stable Show More label and never gate the first titles behind a button', async () => {
  const source = await appSource();
  const pageView = source.slice(source.indexOf('function cataloguePageView('), source.indexOf('function featuredDotsMarkup'));
  const pagination = source.slice(source.indexOf('function updateCatalogueMoreButton'), source.indexOf("document.addEventListener('fullscreenchange'"));

  assert.match(pageView, /data-see-more[\s\S]*?Show More/, 'The catalogue button must retain one user-facing label while busy.');
  assert.doesNotMatch(pageView + pagination, /Load the first 50 titles|Loading first 50|Loading more|Preparing the first 50|Preparing 50 more|See more/,
    'Internal first-page and preparation copy must not appear in any catalogue mode.');
  assert.doesNotMatch(pageView, /firstBatchPreparing\?catalogueLoadingGrid/,
    'A partial cached catalogue must remain visible while its initial batch auto-hydrates.');
  assert.match(pageView, /!state\.catalogueInitialized\[mode\]&&state\.catalogueHydrating/,
    'Initial hydration should be represented as an automatic background operation, not a manual first-page action.');
  assert.match(source, /if\(!alreadyInitialized\)void hydrateCatalogue\(mode,request\)/,
    'Opening any uninitialized catalogue must start first-batch loading automatically.');
});

test('busy pagination only adds a button-local spinner and appends staged cards without replacing the grid', async () => {
  const source = await appSource();
  const pagination = source.slice(source.indexOf('function updateCatalogueMoreButton'), source.indexOf("document.addEventListener('fullscreenchange'"));
  assert.match(pagination, /button\.textContent='Show More'/,
    'Busy and ready button states must keep the same visible label.');
  assert.match(pagination, /button\.classList\.toggle\('is-loading',Boolean\(busy\)\)/,
    'Only a subtle spinner inside the existing button should signal a pending append.');
  assert.match(pagination, /grid\.insertAdjacentHTML\('beforeend'/,
    'A completed batch must append below the existing cards.');
  assert.doesNotMatch(pagination, /app\.innerHTML/,
    'Normal pagination must not replace the application shell or rebuild other sections.');
});

test('catalogue poster loading prioritizes the initial viewport and defers offscreen images', async () => {
  const source = await appSource();
  assert.match(source, /const priorityCatalogueImage=catalogue&&delay<8;[\s\S]*?loading="\$\{priorityCatalogueImage\?'eager':posterAttributes\.loading\}"/,
    'Only the first eight catalogue cards should be eager; the rest use the existing lazy-image policy.');
  assert.match(source, /fetchpriority="\$\{priorityCatalogueImage\?'high':catalogue\?'auto':posterAttributes\.fetchpriority\}"/,
    'High priority should be limited to the initial catalogue viewport.');
});

test('catalogue cards isolate offscreen layout work without changing their measured geometry', async () => {
  const styles = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\.catalogue-grid\s*>\s*\.catalogue-card\s*\{[^}]*content-visibility:\s*auto[^}]*contain-intrinsic-size:\s*auto\s+324px/,
    'Offscreen cards should skip expensive style/layout work while keeping a stable poster-row footprint.');
});

test('idle prefetch warms bounded previews for each not-yet-visited catalogue section', async () => {
  const source = await appSource();
  assert.match(source, /\(\)=>warmCataloguePreviews\(\)/,
    'Catalogue previews should be queued with the existing idle Home background work.');
  assert.match(source, /async function warmCataloguePreviews\(\)[\s\S]*?minimum=12[\s\S]*?for\(const mode of \['live','series','anime','kids'\]/,
    'Only a small initial preview should be warmed for each catalogue mode.');
  assert.match(source, /loadDiscoveryCollection\(mode,\{renderLifecycle:false,limit:minimum-loaded,maxPages:1,priority:-20\}\)/,
    'Non-Kids previews should use one low-priority feed page and must not compete with user requests.');
  assert.match(source, /pageWindowSize:1,priority:-20/,
    'Kids preview warming should stay to one low-priority movie/TV page pair.');
  assert.match(source, /document\.visibilityState!=='visible'\|\|state\.page!=='home'\)return/,
    'Prefetch must stop scheduling additional categories after Home is no longer active.');
});

test('cold catalogue views are cached in idle-sized card chunks before a tab is opened', async () => {
  const source = await appSource();
  const view = source.slice(source.indexOf('function cataloguePageView('), source.indexOf('function featuredDotsMarkup'));
  const warmup = source.slice(source.indexOf('function warmCatalogueViewCache'), source.indexOf('async function loadDramaCollections'));
  assert.match(view, /function cataloguePageView\(\{includeCards=true,initialCardCount=state\.catalogueVisible,checkAvailability=true\}=\{\}\)/,
    'The view builder must support a lightweight first viewport and detached catalogues.');
  assert.match(warmup, /items\.length<50\)continue/,
    'Background DOM preparation must not prebuild incomplete catalogues.');
  assert.match(warmup, /scheduleIdleWork\(appendChunk\)/,
    'Catalogue DOM preparation must yield to active UI work.');
  assert.match(warmup, /const count=1;/,
    'Each idle slice should parse exactly one card, minimizing any main-thread task that overlaps a tap.');
  assert.match(warmup, /card\(item,index\+offset,'',\{checkAvailability:false\}\)/,
    'Pre-rendering must not start provider scans while composing detached DOM.');
  assert.match(warmup, /viewCache\.set\(key,signature,main\)/,
    'Only completed detached catalogue views should enter the bounded view cache.');
  assert.match(source, /\(\)=>warmCatalogueViewCache\(\)/,
    'Full cold views should be prepared during Home idle work.');
  const transition = source.slice(source.indexOf('function renderCachedSectionTransition'), source.indexOf('function renderActiveCatalogueUpdate'));
  const append = source.slice(source.indexOf('function appendCatalogueCardsWhenIdle'), source.indexOf('function renderCachedSectionTransition'));
  assert.match(transition, /initialCardCount:catalogueSeedCount,checkAvailability:false/,
    'A cold tap should paint the first viewport without starting per-card provider checks.');
  assert.match(transition, /appendCatalogueCardsWhenIdle\(nextMain,state\.catalogue,\s*nextKey,coldCatalogueItems,catalogueSeedCount\)/,
    'The remaining initial catalogue cards should continue after the view is visible.');
  assert.match(append, /count<2[\s\S]*?scheduleIdleWork\(append\)/,
    'The rest of the initial collection should append in very small input-aware idle chunks.');
});

test('warm navigation swaps only the visible main view and keeps search focus behavior explicit', async () => {
  const source = await appSource();
  const transition = source.slice(source.indexOf('function renderCachedSectionTransition'), source.indexOf('function render()'));
  assert.match(transition, /\['home','movies','library','search'\]/,
    'Cached Home, catalogue, library, and search views should use the fast main-only transition path.');
  assert.match(transition, /currentMain\.replaceWith\(nextMain\)/,
    'A section switch must retain the app shell, header, and bottom navigation DOM.');
  assert.match(transition, /if\(nextKey==='search'&&previousKey!=='search'\)[\s\S]*?input\.focus\(\)/,
    'Opening Search from another tab must retain its existing focus behavior.');
});

test('coarse-pointer header and navigation buttons use immediate tap recognition', async () => {
  const styles = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\.mobile-bottom-nav button,[\s\S]*?\.section-actions button \{ touch-action:manipulation;/,
    'Android controls should not wait for double-tap zoom recognition before firing click');
});

test('stale cached catalogues reconcile cards in one DOM batch while reusing loaded poster nodes', async () => {
  const source = await appSource();
  const reconcile = source.slice(source.indexOf('function reconcileCachedCatalogue'), source.indexOf('function syncSavedCard'));
  assert.match(reconcile, /const fragment=document\.createDocumentFragment\(\)/,
    'Card order reconciliation should be staged off-DOM before updating the visible grid.');
  assert.match(reconcile, /nodes\.get\(fresh\.dataset\.cardKey\)\|\|fresh/,
    'Already loaded poster card elements must be reused rather than remounted.');
  assert.match(reconcile, /grid\.replaceChildren\(fragment\)/,
    'The reconciled catalogue should replace stale child nodes in one DOM operation while avoiding repeated layout work.');
});

test('cold catalogue navigation does not rebuild unrelated Home rails before rendering the selected catalogue', async () => {
  const source = await appSource();
  const view = source.slice(source.indexOf('function cataloguePageView('), source.indexOf('function featuredDotsMarkup'));
  assert.doesNotMatch(view, /allHomeItems\(state\.home\)|uniqueTitles\(state\.animeBest\)|recentAnime|const filtered=/,
    'The cold tab path must not synchronously derive every Home rail and unused catalogue before rendering only the selected section.');
  assert.match(view, /const available=displayCatalogueItems\(mode\)\.filter\(hasArtwork\)/,
    'The selected catalogue view should derive only its own available titles.');
});

test('cached catalogue tab switches show the cached view before reconciling stale cards', async () => {
  const source = await appSource();
  const transition = source.slice(source.indexOf('function renderCachedSectionTransition'), source.indexOf('function render()'));
  const reconcile = source.slice(source.indexOf('function reconcileCachedCatalogueWhenIdle'), source.indexOf('function syncSavedCard'));
  const swap = transition.indexOf('currentMain.replaceWith(nextMain)');
  assert.ok(swap >= 0 && transition.includes('reconcileCachedCatalogueWhenIdle(nextMain,'),
    'The cached view swap and stale-data reconciliation should both remain implemented.');
  assert.match(reconcile, /scheduleIdleWork\(work\)/,
    'Stale card reconciliation should yield until after the navigation transition is visible, without forcing work into a busy frame.');
  assert.match(reconcile, /processed<2[\s\S]*?deadline\.timeRemaining\(\)>2/,
    'Each idle slice should prepare at most two cards before yielding again.');
  assert.match(reconcile, /Date\.now\(\)-lastSectionNavigationAt<450/,
    'Background card work must wait until the user has paused tab switching.');
});

test('catalogue data refreshes update the active cached view without rebuilding the app shell', async () => {
  const source = await appSource();
  const render = source.slice(source.indexOf('function render()'), source.indexOf('let startupReadyNotified'));
  assert.match(render, /renderActiveCatalogueUpdate\(\)/,
    'Data updates for an already-open catalogue should use the focused in-place update path.');
  const update = source.slice(source.indexOf('function renderActiveCatalogueUpdate'), source.indexOf('let startupReadyNotified'));
  assert.match(update, /reconcileCachedCatalogueWhenIdle/,
    'Updated catalogue cards should be reconciled in idle slices rather than rebuilding the shell synchronously.');
});
