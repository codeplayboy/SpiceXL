import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startCatalogueServer } from '../scripts/catalogue-server.mjs';

test('desktop catalogue server proxies API requests and serves the app shell', async () => {
  const { server, url } = await startCatalogueServer({
    fetcher: async () => new Response(JSON.stringify({ hero: { title: 'Live title' } }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })
  });
  try {
    const apiResponse = await fetch(`${url}/api/home`);
    assert.equal(apiResponse.status, 200);
    assert.equal((await apiResponse.json()).hero.title, 'Live title');
    const pageResponse = await fetch(url);
    assert.equal(pageResponse.status, 200);
    assert.match(await pageResponse.text(), /SpiceXL/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('serves a cached API response immediately and refreshes it in the background', async () => {
  const cacheDirectory = await mkdtemp(join(tmpdir(), 'spicexl-cache-'));
  const upstream = 'https://catalogue.example';
  const route = '/api/home';
  const key = createHash('sha256').update(`${upstream}${route}`).digest('hex');
  await writeFile(join(cacheDirectory, `api-${key}.bin`), JSON.stringify({ hero: { title: 'Cached title' } }));
  await writeFile(join(cacheDirectory, `api-${key}.json`), JSON.stringify({ type: 'application/json' }));
  let refreshed;
  const refreshedPromise = new Promise(resolve => { refreshed = resolve; });
  const { server, url } = await startCatalogueServer({
    upstream,
    cacheDirectory,
    fetcher: async () => {
      refreshed();
      return new Response(JSON.stringify({ hero: { title: 'Fresh title' } }), { headers: { 'content-type': 'application/json' } });
    }
  });
  try {
    const response = await fetch(`${url}${route}`);
    assert.equal((await response.json()).hero.title, 'Cached title');
    await refreshedPromise;
    let body = '';
    for (let attempt = 0; attempt < 100; attempt += 1) {
      body = await readFile(join(cacheDirectory, `api-${key}.bin`), 'utf8');
      try { if (JSON.parse(body).hero.title === 'Fresh title') break; } catch { /* Wait for the atomic cache replacement. */ }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(JSON.parse(body).hero.title, 'Fresh title');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(cacheDirectory, { recursive: true, force: true });
  }
});

test('retries and coalesces transient poster proxy failures so eager cards do not become permanent blanks', async () => {
  let imageFetches = 0;
  const { server, url } = await startCatalogueServer({
    fetcher: async requestUrl => {
      if (!String(requestUrl).includes('image.tmdb.org')) return new Response('{}');
      imageFetches += 1;
      if (imageFetches === 1) return new Response('temporary upstream failure', { status: 502 });
      await new Promise(resolve => setTimeout(resolve, 10));
      return new Response(Buffer.from('poster'), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }
  });
  try {
    const image = `${url}/image?url=${encodeURIComponent('https://image.tmdb.org/t/p/w500/poster.jpg')}`;
    const responses = await Promise.all(Array.from({ length: 8 }, () => fetch(image)));
    assert.ok(responses.every(response => response.status === 200), 'every eager consumer should receive the recovered poster');
    assert.equal(imageFetches, 2, 'one shared retry sequence should serve all simultaneous consumers');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
