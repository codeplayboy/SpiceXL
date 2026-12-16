import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = async path => readFile(new URL(path, import.meta.url), 'utf8');

test('mobile player selection panels are integrated overlays inside the player', async () => {
  const css = await source('../styles.css');
  const app = await source('../app.js');
  assert.match(app, /<div class="video-shell controls-visible"[\s\S]*?id="settings-menu"[\s\S]*?id="language-menu"/);
  assert.match(css, /\.player-menu,\.player-menu-wide\s*\{\s*position:absolute;/);
  assert.match(css, /\.player-menu\.open\s*\{\s*display:grid;/);
});

test('buffering veil cannot swallow player-control taps and detail info fills mobile content width', async () => {
  const css = await source('../styles.css');
  const app = await source('../app.js');
  assert.match(css, /html\.is-android \.app-shell:not\(\.detail-shell\) > main\.watch \{ padding-top:18px; \}/);
  assert.match(css, /\.watch-frame \.player-overlay \{ z-index:6; \}/);
  assert.match(css, /\.watch-frame \.player-buffering \{ z-index:3; pointer-events:none; \}/);
  assert.match(css, /html\.is-android \.watch > \.movie-info \{\s*width:calc\(100% \+ 28px\);\s*max-width:none;\s*margin-left:-14px;/);
  assert.match(app, /state\.page='detail';render\(\);/);
});

test('player exposes integrated transport, seek, volume, subtitle, server, speed and fullscreen controls', async () => {
  const app = await source('../app.js');
  assert.match(app, /data-player-toggle/);
  assert.match(app, /data-player-seek/);
  assert.match(app, /data-player-mute/);
  assert.match(app, /data-player-skip="-10"/);
  assert.match(app, /data-player-skip="10"/);
  assert.match(app, /data-server-select=/);
  assert.match(app, /data-quality-level=/);
  assert.match(app, /data-menu-toggle="language-menu"/);
  assert.match(app, /data-menu-toggle="settings-menu"/);
  assert.match(app, /data-player-rate=/);
  assert.match(app, /hlsInstance\.currentLevel=level/);
  assert.match(app, /document\.addEventListener\('change',event=>\{if\(!event\.target\.matches\('\[data-player-seek\]'\)\)/);
  assert.doesNotMatch(app.match(/function attachPlayerRuntime\(video\)\{([\s\S]*?)\nfunction/)[1], /createElement\('input'\)/);
  assert.match(app, /data-player-fullscreen/);
  assert.match(app, /data-player-current/);
  assert.match(app, /data-player-duration/);
});

test('fullscreen request starts in the user gesture and only rotates after requesting fullscreen', async () => {
  const app = await source('../app.js');
  const css = await source('../styles.css');
  const implementation = app.match(/function enterPlayerFullscreen\(\)\{([\s\S]*?)\nasync function exitPlayerFullscreen/)[1];
  assert.match(implementation, /await frame\.requestFullscreen|frame\.requestFullscreen/);
  assert.match(implementation, /player-fullscreen-fallback/);
  assert.match(css, /\.player-center\s*\{[\s\S]*?display:flex !important/);
  assert.match(css, /html\.player-fullscreen \.player-center,[\s\S]*?position:absolute; inset:0/);
});

test('mobile navigation is a distinct five-tab dock and adds viewport clearance', async () => {
  const app = await source('../app.js');
  const css = await source('../styles.css');
  assert.match(app, /function mobileBottomNav\(\)/);
  assert.match(app, /mobile-bottom-nav/);
  assert.match(css, /\.mobile-bottom-nav \{ position:fixed;/);
  assert.match(css, /\.app-shell \{ padding-bottom:calc\(72px \+ env\(safe-area-inset-bottom/);
});

test('interactive controls suppress Android tap flashes and use rounded, accessible press feedback', async () => {
  const css = await source('../styles.css');
  const app = await source('../app.js');
  assert.match(css, /:where\(a,button,input,select,textarea,summary,\[role="button"\],\.card-open\)\s*\{\s*-webkit-tap-highlight-color:transparent;/);
  assert.match(css, /\.card-open:active \.poster\s*\{\s*transform:scale\(\.98\);[\s\S]*?box-shadow:/);
  assert.match(css, /\.card-open \.poster\s*\{\s*transition:transform 150ms ease,border-color 150ms ease,box-shadow 150ms ease;/);
  assert.match(css, /\.card-open:focus-visible \.poster\s*\{[\s\S]*?box-shadow:/);
  assert.match(css, /\.rail\.is-scrolling \.card-open:active \.poster/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\s*\{[\s\S]*?\.card-open:active \.poster/);
  assert.match(app, /pointerdown[\s\S]*?activeRailTouch/);
  assert.match(app, /pointermove[\s\S]*?is-scrolling/);
});

test('detail trailer, cast and related headings align to the left on mobile', async () => {
  const css = await source('../styles.css');
  assert.match(css, /\.detail-extras-block \.detail-section-head,\s*\.detail-extras-block \.detail-section-head > div \{ text-align:left; \}/);
});

test('prepared Home rails stay visible so scrolling cannot trigger late rasterization', async () => {
  const css = await source('../styles.css');
  assert.match(css, /\.home-reference > \.section:not\(\.home-resume-shelf\)\s*\{\s*content-visibility:visible;\s*contain-intrinsic-size:auto;/);
});

test('fullscreen has a native Android orientation bridge without an activity-level portrait lock', async () => {
  const app = await source('../app.js');
  const activity = await source('../android/app/src/main/java/com/spicexl/app/MainActivity.java');
  const plugin = await source('../android/app/src/main/java/com/spicexl/app/SpiceXLOrientationPlugin.java');
  const manifest = await source('../android/app/src/main/AndroidManifest.xml');
  assert.match(app, /data-player-fullscreen/);
  assert.match(app, /window\.Capacitor\?\.Plugins\?\.SpiceXLOrientation/);
  assert.match(app, /nativeOrientation\.setOrientation\(\{orientation\}\)/);
  assert.match(app, /visibilitychange[\s\S]*?setPlaybackOrientation\('portrait'\)/);
  assert.match(activity, /SCREEN_ORIENTATION_UNSPECIFIED/);
  assert.match(plugin, /SCREEN_ORIENTATION_SENSOR_LANDSCAPE/);
  assert.match(manifest, /android:screenOrientation="unspecified"/);
});

test('desktop fullscreen exits without waiting on an unavailable orientation lock', async () => {
  const app = await source('../app.js');
  assert.match(app, /window\.SpiceXLDesktop/,
    'the renderer must identify the Electron host');
  assert.match(app, /if\(!isAndroid&&window\.SpiceXLDesktop\)/,
    'Electron must not enter the mobile Screen Orientation lock path');
  assert.match(app, /playerFullscreenTransition=playerFullscreenTransition\.catch\(\(\)=>\{\}\)\.then\(/,
    'fullscreen operations must remain serialized after repeated toggles');
});

test('fullscreen exit clears stale renderer locks before replacing the player view', async () => {
  const app = await source('../app.js');
  assert.ok(app.includes("document.documentElement.classList.remove('player-fullscreen','player-fullscreen-fallback');\n  document.body?.style.removeProperty('overflow');"),
    'fullscreen CSS and body scroll locks must be cleared before the player is replaced');
  assert.match(app, /return Boolean\(document\.fullscreenElement\|\|document\.documentElement\.classList\.contains\('player-fullscreen'\)/,
    'exit must still run when the fullscreen element has already been detached');
});

test('startup does not wait on HLS or web fonts before painting its dark loading surface', async () => {
  const html = await source('../index.html');
  assert.match(html, /id="app"><div class="boot-surface"/);
  assert.match(html, /<script defer src="https:\/\/cdn\.jsdelivr\.net\/npm\/hls\.js/);
  assert.match(html, /fonts\.googleapis\.com[^>]*media="print"/);
});

test('cached home snapshots receive the same rail repair as live API data', async () => {
  const app = await source('../app.js');
  assert.match(app, /const cachedHomeState = readHomeSnapshotIncludingStale\(window\.localStorage\);[\s\S]*?const cachedHome = cachedHomeState\?\.home \|\| readHomeSnapshot\(window\.localStorage\)/,
    'a stale but bounded Home cache should render immediately while fresh data is fetched');
  assert.match(app, /if\(state\.home\)state\.home=ensureHomeRails\(state\.home\);[\s\S]{0,80}render\(\);/);
  assert.match(app, /catch\(error\)\{\s*if\(!hadSnapshot\)homeHasLiveFeed=false;\s*state\.home=ensureHomeRails\(state\.home\|\|/);
});
