import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Windows shell permits the responsive layout below desktop width', async () => {
  const source = await readFile(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const match = source.match(/minWidth:\s*(\d+)/);

  assert.ok(match, 'BrowserWindow must declare a minimum width');
  assert.ok(Number(match[1]) <= 375, `Expected a responsive minimum width of 375px or less, received ${match[1]}px`);
});
