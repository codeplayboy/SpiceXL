import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

test('player loading states preserve the old frame during source handoff and expose recovery actions', () => {
  const mount = app.match(/function mountStream\(\)\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(mount, /preservePlayerFrame\(video\)/,
    'source changes must snapshot the last frame before clearing the media element');
  assert.match(app, /data-player-cancel/,
    'the in-player failure state must offer a way back to the title');
  assert.match(app, /Switching server|Reconnecting|Preparing playback/,
    'loading copy must describe what the player is doing');
  assert.match(app, /listen\('loadstart',\(\)=>setPlaybackState\(state\.pendingSource\?'switching':'connecting'/);
  assert.match(app, /playbackRestorePending\)setPlaybackState\('loading','Restoring playback position…'\)/,
    'resume seeks must remain covered until the saved position is restored');
});

test('buffering remains visible even when playback controls are auto-hidden', () => {
  const hiddenRule = css.match(/\.video-shell:not\(\.controls-visible\)[^{]*\{[^}]*\}/g) || [];
  assert.ok(!hiddenRule.some(rule => rule.includes('.player-buffering')),
    'the controls visibility rule must not hide the independent loading state');
  assert.match(css, /\.video-shell\.is-buffering\[data-playback-state="buffering"\] \.player-buffering[\s\S]*?display:grid/);
  assert.match(app, /setTimeout\(\(\)=>\{if\(playbackLoadGuard\.isCurrent\(token\)&&!video\.paused&&state\.playbackStatus==='buffering'\)\{preservePlayerFrame\(video\);setPlaybackState\('buffering','Loading video…'\);\}\},260\)/,
    'brief waits are debounced before the busy veil appears');
});

test('all transport and timeline controls are removed from hit testing during every busy state', () => {
  assert.match(css, /\.video-shell\.is-loading \.player-center,[\s\S]*?\.video-shell\.is-buffering \.player-overlay-bottom\s*\{\s*display:none !important;[\s\S]*?pointer-events:none !important;/,
    'initial connection and buffering must hide the center transport and entire bottom control row');
  assert.match(css, /\.video-shell\.is-loading \.player-buffering,[\s\S]*?\.video-shell\.is-buffering \.player-buffering \{ display:grid; z-index:7; pointer-events:auto; \}/,
    'the independent status spinner must sit above the video and absorb player taps while busy');
  assert.match(css, /\.video-shell\.is-loading \.player-overlay-top \[data-back-modal\],[\s\S]*?pointer-events:auto;/,
    'Close remains accessible while controls are hidden');
});

test('failed frame capture never covers the live video with the poster during buffering', () => {
  const preserve = app.match(/function preservePlayerFrame\(video\)\{([\s\S]*?)\nfunction /)?.[1] || '';
  assert.ok(preserve.includes("shell.querySelector('.player-preserved-frame')?.remove()"),
    'when canvas capture is blocked, discard the still overlay instead of showing fallback poster art');
  assert.match(preserve, /catch\{[^}]*leave the live video surface exposed/i);
  assert.match(css, /\.video-shell\.is-buffering\[data-playback-state="buffering"\] \{ background-image:none; \}/,
    'the buffering shell must not reveal the poster beneath the video');
});

test('retry reuses the mounted video instead of rebuilding the player view', () => {
  const retry = app.match(/function retryPlaybackSource\(\)\{([\s\S]*?)\nfunction /)?.[1] || '';
  assert.match(retry, /if\(video\)\{[\s\S]*?mountStream\(\);\}else render\(\)/,
    'retry reuses the existing video element whenever one is mounted');
  assert.match(retry, /for\(const source of state\.sources\)streamHealthMonitor\.clear\(source\)/,
    'explicit retry releases this title’s failed-source cooldown so rescans can actually try refreshed routes');
  assert.match(app, /source\?\.playbackUrl\|\|video\.dataset\.streamUrl/,
    'Hls.js receives the same provider URL validated by the media preflight');
});

test('a failed stream retains its media element and renders usable recovery actions', () => {
  const view = app.match(/function correctedWatchView\(\)\{([\s\S]*?)\n\}/)?.[1] || '';
  const recoveryView = app.match(/correctedWatchView=function\(\)\{([\s\S]*?)\n\};/)?.[1] || '';
  assert.match(view, /current\.url&&!state\.playbackError\?`<video/);
  assert.match(recoveryView, /replace\('current\.url&&!state\.playbackError\?`<video','current\.url\?`<video'\)/,
    'a playback error must not replace the video element and discard its media position');
  assert.match(recoveryView, /state\.playbackError[\s\S]*?player-error-overlay[\s\S]*?data-player-retry[\s\S]*?data-player-cancel/,
    'Retry and Cancel must be rendered with the player state so a later render cannot remove them');
  assert.match(app, /function mountStream\(\)\{\s*if\(state\.page!=='watch'\|\|state\.playbackError\)return;/,
    'rendering the failed state again must not silently clear the error and restart playback');
});
