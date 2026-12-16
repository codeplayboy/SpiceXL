import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const styles = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

test('search loading indicator styles reset the status message without affecting spinner motion', () => {
  const messageRule = styles.match(/\.search-loading span:not\(\.search-loading-mark\)\s*\{([^}]*)\}/);
  assert.ok(messageRule, 'The status message needs a reset from the shared spinner span rule');
  assert.match(messageRule[1], /width:\s*auto/);
  assert.match(messageRule[1], /animation:\s*none/);
  assert.match(styles, /\.search-loading-mark\s*\{[^}]*animation:\s*catalogue-spin/);
});
