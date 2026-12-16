import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const activity = await readFile(new URL('../android/app/src/main/java/com/spicexl/app/MainActivity.java', import.meta.url), 'utf8');
const plugin = await readFile(new URL('../android/app/src/main/java/com/spicexl/app/SpiceXLStartupPlugin.java', import.meta.url), 'utf8');
const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');

test('Android Back uses the AndroidX dispatcher so predictive gestures reach the app', () => {
  assert.match(activity, /new OnBackPressedCallback\(true\)/,
    'the Android 16 predictive-back path must be handled by the backward-compatible dispatcher');
  assert.match(activity, /getOnBackPressedDispatcher\(\)\.addCallback\(this,/);
  assert.match(activity, /window\.dispatchEvent\(new Event\('spicexlback'\)\)/,
    'the callback must preserve the existing WebView Back-navigation contract');
  assert.doesNotMatch(activity, /public void onBackPressed\(\)/,
    'the legacy Activity hook is not invoked for predictive-back gestures');
});

test('Android intro recovery completes the clip without fabricating WebView readiness', () => {
  assert.match(activity, /VIDEO_SCALING_MODE_SCALE_TO_FIT/);
  assert.match(activity, /startupHandler\.postDelayed\(startupRecovery, 12_000\)/);
  assert.match(activity, /player\.setLooping\(false\)/,
    'the branded intro must play once and never loop while Home is still preparing');
  assert.ok(!/startupAppReady = true;\s*startupVideoDone = true;/.test(activity),
    'a timeout may finish a stuck intro, but must never claim the WebView home is ready');
  assert.match(activity, /notifyStartupVideoCompleted\(\)/);
  assert.match(plugin, /waitForIntroComplete/);
  assert.match(plugin, /onStartupVideoCompleted/);
});

test('12-second WebView recovery never pauses a progressing intro; a position watchdog handles real stalls', () => {
  const recovery = activity.match(/private final Runnable startupRecovery = \(\) -> \{([\s\S]*?)\n    \};/);
  assert.ok(recovery, 'the WebView recovery deadline remains independently bounded');
  assert.doesNotMatch(recovery[1], /startupPlayer\.pause|markStartupVideoDone/,
    'a healthy intro must play to its natural end instead of being frozen by a fixed timer');
  assert.match(activity, /startupVideoWatchdog/,
    'video recovery must be tied to observed decoder progress rather than a wall-clock cutoff');
  assert.match(activity, /getCurrentPosition\(\)/,
    'the watchdog distinguishes a frozen decoder from a clip that is still advancing');
  assert.match(activity, /STARTUP_VIDEO_STALL_TIMEOUT_MS/);
});

test('native startup video fills the available surface without cropping the intro frame', () => {
  assert.match(activity, /new SurfaceView\(this\)/,
    'the player must use a dedicated native surface spanning the startup overlay');
  assert.match(activity, /ViewGroup\.LayoutParams\.MATCH_PARENT, ViewGroup\.LayoutParams\.MATCH_PARENT/,
    'the startup video surface must fill all available space between system bars');
  assert.match(activity, /VIDEO_SCALING_MODE_SCALE_TO_FIT/,
    'MediaPlayer must scale the complete frame to the larger surface');
  assert.doesNotMatch(activity, /TextureView|StartupTextureView/,
    'startup video should not depend on WebView-composited texture frames');
});

test('cold-start Home rendering and poster warming wait until native intro ends', () => {
  assert.match(app, /startupIntroPending\s*=\s*isAndroid\s*&&\s*Boolean\(nativeStartup\?\.waitForIntroComplete\)/);
  assert.match(app, /function render\(\)\s*\{\s*if\(startupIntroPending&&state\.page==='home'\)/,
    'avoid expensive hidden Home DOM construction during intro playback');
  assert.match(app, /if\(!startupIntroPending\)void preloadPosters\(unique\(\[state\.home\.hero/,
    'do not decode poster images concurrently with the startup clip');
  assert.match(app, /function finishStartupRenderGate\(\)[\s\S]*?startupIntroPending=false[\s\S]*?render\(\)/,
    'release the deferred render exactly when the intro ends or recovery opens Home');
});

test('Android startup recovery acknowledges a rendered WebView home and stops the endless spinner', () => {
  assert.match(activity, /void verifyWebViewHomeReady\(boolean showRecoveryIfNotReady\)/,
    'the native overlay needs an independent readiness handshake when the JS plugin callback is missed');
  assert.match(activity, /querySelector\('\.home-reference'\)[\s\S]*?!root\.querySelector\('\.loading-page'\)/,
    'recovery may dismiss only after actual Home DOM exists, never on a timer alone');
  assert.match(activity, /startupReadinessRecovery[\s\S]*?verifyWebViewHomeReady\(false\)/,
    'the readiness poll must keep recoverable slow preparation alive instead of showing a false fatal retry screen');
  assert.match(activity, /notifyStartupVideoCompleted\(\);\s*if \(!startupAppReady\) verifyWebViewHomeReady\(false\)/,
    'the native intro completion must immediately reconcile readiness rather than wait for a later timeout');
  assert.match(activity, /startupWait\.setVisibility\(View\.GONE\)/,
    'once recovery UI is shown, the progress spinner must not keep loading forever');
});

test('native startup overlay waits for the WebView visual state before revealing Home', () => {
  assert.match(activity, /postVisualStateCallback\(SystemClock\.uptimeMillis\(\)/,
    'DOM readiness alone is not enough to remove the native cover before the first Home frame is painted');
  assert.match(activity, /startupVisualStatePending/,
    'duplicate startup callbacks must not schedule overlapping visual-state gates');
  assert.match(activity, /startupAppReady = true;[\s\S]*?finishStartupWhenReady\(\)/,
    'the startup overlay is dismissed only after the WebView confirms a visual state');
});

test('web startup resolves the native gate after the cached or fallback home has rendered', () => {
  assert.match(app, /setTimeout\(\(\)=>controller\.abort\(new Error\('Home catalogue request timed out'\)\),8500\)/);
  assert.match(app, /api\('\/api\/home',\{signal:controller\.signal,timeoutMs:8500,totalTimeoutMs:8500\}\)/);
  assert.match(app, /revealPreparedHome\(\)/,
    'the web startup gate must reveal Home through the prepared-DOM handoff');
  assert.match(app, /nativeStartup\.appReady\(\)/);
});

test('Android keeps the local snapshot available while the warm-up gate prepares Home', () => {
  assert.match(app, /const offlineFallbackHome\s*=\s*\{/,
    'Android must have local non-network Home data even on first launch or expired cache');
  assert.match(app, /const initialHome\s*=\s*cachedHome\s*\|\|\s*\(isAndroid\s*\?\s*offlineFallbackHome\s*:\s*null\)/);
  assert.match(app, /home:initialHome/);
  assert.match(app, /home:initialHome/,
    'the last valid snapshot or local fallback remains available to the warm-up coordinator');
  assert.match(app, /loading:true/,
    'Home must remain behind the centralized warm-up gate until catalogue hydration is complete');
  assert.match(app, /const hadSnapshot=Boolean\(cachedHome\)/,
    'local demo fallback must not be mistaken for a fresh cached catalogue');
});

test('startup readiness does not depend on animation frames from a WebView hidden under the native intro', () => {
  assert.match(app, /Capacitor\?\.Plugins\?\.SpiceXLStartup\|\|window\.Capacitor\?\.registerPlugin/,
    'prefer the already registered native plugin bridge and retain the Capacitor proxy fallback');
  const readiness = app.match(/function notifyNativeStartupReady\(\)\{([\s\S]*?)\nnew MutationObserver/);
  assert.ok(readiness, 'the Home render observer must own the native readiness acknowledgement');
  assert.doesNotMatch(readiness[1], /requestAnimationFrame|document\.fonts|waitForImage/,
    'the intro overlay can occlude/throttle the WebView; DOM readiness must not wait on paint or offscreen images');
  assert.match(readiness[1], /startupReadyNotificationPending/,
    'multiple DOM mutations must not issue overlapping native readiness calls');
});

test('Android waits for native intro completion before starting secondary Home API batches', () => {
  assert.ok(/await nativeStartup\.waitForIntroComplete\(\)/.test(app),
    'secondary catalogue hydration must not compete with startup video decoding');
  assert.ok(!/defer\(\(\)=>\{void loadRegionalDramaCollections\(\);void loadAnimeBest\(\{renderLifecycle:false\}\);void loadHomeRailPages\(\);void loadAdditionalHomeRails\(\);void loadCurrentAiringAnime\(\);\},\{timeout:4000\}\)/.test(app),
    'a 4-second idle timeout can start the heavy batches while the 10-second intro is still playing');
});

test('intro handoff keeps a painted bridge instead of exposing an unpainted WebView frame', () => {
  const completion = activity.match(/private void markStartupVideoDone\(\)\s*\{([\s\S]*?)\n    \}/);
  assert.ok(completion, 'the intro completion path must remain explicit');
  assert.match(completion[1], /startupOverlay\.setBackgroundColor\(Color\.rgb\(9, 9, 9\)\)/,
    'the native cover must stay on a stable retro-black surface during the WebView handoff');
  assert.match(completion[1], /startupOverlay\.animate\(\)\.alpha\(0f\)\.setDuration\(220\)/,
    'the cover must fade away rather than disappear synchronously');
  assert.doesNotMatch(completion[1], /startupOverlay\.setBackgroundColor\(Color\.TRANSPARENT\)/,
    'video completion must not expose a transparent gap before the WebView paints');
});

test('retro loading progress updates do not remount the animated loading root', () => {
  assert.match(app, /if\(state\.loading&&state\.page==='home'&&app\.querySelector\('\.arcade-loading'\)\)\{[\s\S]*?updateArcadeLoadingView\(\);[\s\S]*?return;/,
    'warm-up updates should mutate the existing loader in place');
  assert.match(app, /function updateArcadeLoadingView\(\)\{[\s\S]*?status\.textContent=message[\s\S]*?count\.textContent=/,
    'the live status, progress labels and task counter should update without replacing the root');
  const completion = app.match(/function finishArcadeLoadingTransition\(\)\{([\s\S]*?)\nfunction hydrateHomeDomForReveal/);
  assert.ok(completion, 'the loader completion handoff must remain explicit');
  assert.doesNotMatch(completion[1], /autoAlpha:0/,
    'completion must not hide the loader before the prepared Home snapshot is mounted');
  assert.match(app, /function syncArcadeLoadingMotionV2\(\)[\s\S]*?arcadeScheduleGlitchBurst/,
    'glitches should be finite event-driven bursts rather than one fixed repeating loop');
});
