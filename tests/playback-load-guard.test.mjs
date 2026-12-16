import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaybackLoadGuard } from '../playback-load-guard.js';

test('playback load guard times out once and ignores stale attempts', async () => {
  const expired = [];
  const guard = new PlaybackLoadGuard();
  const first = guard.begin(15, token => expired.push(token));
  const second = guard.begin(15, token => expired.push(`stale:${token}`));
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.deepEqual(expired, [`stale:${second}`]);
  assert.notEqual(first, second);
});

test('playback progress cancels its deadline and waiting starts a bounded stall deadline', async () => {
  const expired = [];
  const guard = new PlaybackLoadGuard();
  const token = guard.begin(30, () => expired.push('startup'));
  guard.progress(token);
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.deepEqual(expired, []);
  guard.waiting(token, 15, () => expired.push('stall'));
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.deepEqual(expired, ['stall']);
});

test('repeated waiting events cannot keep a stalled stream loading indefinitely', async () => {
  const expired = [];
  const guard = new PlaybackLoadGuard();
  const token = guard.begin(200, () => expired.push('startup'));
  guard.progress(token);
  guard.waiting(token, 50, () => expired.push('stall'));
  await new Promise(resolve => setTimeout(resolve, 35));
  guard.waiting(token, 50, () => expired.push('stall'));
  await new Promise(resolve => setTimeout(resolve, 35));

  assert.deepEqual(expired, ['stall'], 'repeated waiting/stalled media events must not move the failure deadline forward');
});
