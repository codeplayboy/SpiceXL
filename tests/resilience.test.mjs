import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { EndpointHealthRegistry, ResilientApiClient, createScopedApiFetcher } from '../resilience.js';
import { StreamHealthMonitor } from '../content-identity.js';
import { resolveRuntimeConfig } from '../config.js';

test('uses the local desktop proxy even when an injected config supplies remote endpoints', () => {
  const config = resolveRuntimeConfig({
    location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost:4178' },
    supplied: { apiBases: ['https://stale.example'] }
  });
  assert.equal(config.apiBases[0], 'http://localhost:4178');
});

test('does not route Android Capacitor localhost API requests to the app-shell origin', () => {
  const config = resolveRuntimeConfig({
    location: { protocol: 'https:', hostname: 'localhost', origin: 'https://localhost' },
    supplied: { nativePlatform: 'android', apiBases: ['https://api.example.test'] }
  });
  assert.deepEqual(config.apiBases, ['https://api.example.test']);
});

test('Android keeps Capacitor HTTP interception disabled globally to preserve media XHR', async () => {
  const config = await readFile(new URL('../capacitor.config.ts', import.meta.url), 'utf8');
  assert.match(config, /CapacitorHttp:\s*\{\s*enabled:\s*false\s*\}/,
    'HLS.js media requests must not be globally rewritten to the Capacitor HTTP XHR shim');
});

test('uses native HTTP only for configured Android API endpoints and preserves normal media XHR transport', async () => {
  const nativeCalls = [];
  const webCalls = [];
  const fetcher = createScopedApiFetcher({
    nativePlatform: 'android',
    apiBases: ['https://api.example.test'],
    nativeRequest: async options => {
      nativeCalls.push(options);
      return { status: 200, headers: { 'Content-Type': 'application/json' }, data: { success: true, sources: [] } };
    },
    fetchImpl: async (url, options) => {
      webCalls.push({ url: String(url), options });
      return new Response('binary-media-response', { status: 200 });
    }
  });

  const apiResponse = await fetcher('https://api.example.test/api/stream?type=movie&id=1', { signal: new AbortController().signal });
  assert.deepEqual(await apiResponse.json(), { success: true, sources: [] });
  assert.equal(nativeCalls.length, 1);
  assert.equal(nativeCalls[0].responseType, 'json');
  assert.equal(nativeCalls[0].readTimeout, 45000,
    'Android stream resolution must not be aborted by the old 12-second native timeout');
  assert.equal(nativeCalls[0].connectTimeout, 20000);

  const mediaResponse = await fetcher('https://media.example.test/movie/index.m3u8');
  assert.equal(await mediaResponse.text(), 'binary-media-response');
  assert.equal(nativeCalls.length, 1, 'media requests must not pass through CapacitorHttp');
  assert.equal(webCalls.length, 1);
});

test('scoped Android API fetch honors an already-aborted signal without starting native work', async () => {
  let nativeCalls = 0;
  const fetcher = createScopedApiFetcher({
    nativePlatform: 'android',
    apiBases: ['https://api.example.test'],
    nativeRequest: async () => { nativeCalls += 1; return { status: 200, data: {} }; },
    fetchImpl: fetch
  });
  const controller = new AbortController();
  controller.abort(new Error('cancelled'));
  await assert.rejects(fetcher('https://api.example.test/api/stream', { signal: controller.signal }), /cancelled/);
  assert.equal(nativeCalls, 0);
});

test('invokes the fetch implementation with the global receiver', async () => {
  const client = new ResilientApiClient({
    endpoints: ['https://catalogue.example'],
    fetcher: function () {
      assert.equal(this, globalThis);
      return { ok: true, json: async () => ({ ok: true }) };
    }
  });
  await client.request('/api/home');
});

test('falls back to the next endpoint after a failed request', async () => {
  const calls = [];
  const client = new ResilientApiClient({
    endpoints: ['https://first.example', 'https://second.example'],
    timeoutMs: 30,
    fetcher: async url => { calls.push(url); if (url.includes('first')) throw new Error('offline'); return { ok: true, json: async () => ({ ok: true }) }; },
    now: () => 100
  });
  const response = await client.request('/health');
  assert.equal(response.ok, true);
  assert.deepEqual(calls, ['https://first.example/health', 'https://second.example/health']);
});

test('bounds total wait across sequential API endpoint fallbacks', async () => {
  const calls = [];
  const client = new ResilientApiClient({
    endpoints: ['https://one.example', 'https://two.example', 'https://three.example'],
    timeoutMs: 35,
    totalTimeoutMs: 55,
    fetcher: (url, { signal }) => {
      calls.push(url);
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
    }
  });
  const started = Date.now();
  await assert.rejects(client.request('/health'), /All API endpoints failed/);
  assert.ok(Date.now() - started < 180, 'all endpoint retries should stay within the total request budget');
  assert.equal(calls.length, 2, 'the last endpoint is skipped when the total budget expires');
});

test('puts a failing endpoint behind healthy endpoints during cooldown', () => {
  let now = 100;
  const health = new EndpointHealthRegistry({ cooldownMs: 50, now: () => now });
  health.recordFailure('https://first.example', new Error('offline'));
  assert.deepEqual(health.ordered(['https://first.example', 'https://second.example']), ['https://second.example', 'https://first.example']);
  now = 200;
  assert.equal(health.ordered(['https://first.example'])[0], 'https://first.example');
});

test('marks failed playback providers unavailable until cooldown expires', () => {
  let now = 0;
  const health = new StreamHealthMonitor({ cooldownMs: 100, now: () => now });
  const source = { provider: 'north', url: 'https://stream.example/video.m3u8' };
  health.reportFailure(source, new Error('media error'));
  assert.equal(health.assess(source, 40).healthy, false);
  now = 101;
  assert.equal(health.assess(source, 40).healthy, true);
});

test('tracks alternate stream URLs from the same provider independently', () => {
  const health = new StreamHealthMonitor({ cooldownMs: 100 });
  const broken = { provider: 'north', url: 'https://stream.example/broken.m3u8' };
  const alternate = { provider: 'north', url: 'https://stream.example/alternate.m3u8' };
  health.reportFailure(broken, new Error('decode failed'));
  assert.equal(health.isAvailable(broken), false);
  assert.equal(health.isAvailable(alternate), true);
});

test('cancels an in-flight API request when its caller changes title or leaves playback', async () => {
  const controller = new AbortController();
  const client = new ResilientApiClient({
    endpoints: ['https://one.example', 'https://two.example'],
    timeoutMs: 5000,
    fetcher: (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
  });
  const request = client.request('/api/stream', { signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  const started = Date.now();
  await assert.rejects(request, /abort/i);
  assert.ok(Date.now() - started < 500, 'caller cancellation should not wait for endpoint timeout or fall through to another API host');
});

test('caps concurrent catalogue requests instead of saturating the WebView during hydration', async () => {
  let active = 0;
  let peak = 0;
  const client = new ResilientApiClient({
    endpoints: ['https://catalogue.example'],
    maxConcurrentRequests: 3,
    timeoutMs: 500,
    fetcher: async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 15));
      active -= 1;
      return { ok: true, json: async () => ({ ok: true }) };
    }
  });
  await Promise.all(Array.from({ length: 12 }, (_, index) => client.request(`/api/discover?page=${index + 1}`)));
  assert.equal(peak, 3, 'no more than three API fetches should run at once');
});

test('foreground catalogue requests jump queued low-priority Home prefetches', async () => {
  const started=[];let releaseActive;
  const activeGate=new Promise(resolve=>{releaseActive=resolve;});
  const client=new ResilientApiClient({
    endpoints:['https://catalogue.example'],maxConcurrentRequests:3,timeoutMs:500,
    fetcher:async url=>{const path=new URL(url).pathname;started.push(path);if(path.startsWith('/hold'))await activeGate;return {ok:true,json:async()=>({ok:true})};}
  });
  const active=Array.from({length:3},(_,index)=>client.request(`/hold-${index}`));
  await new Promise(resolve=>setImmediate(resolve));
  const background=[client.request('/home-prefetch-1',{priority:10}),client.request('/home-prefetch-2',{priority:10})];
  const foreground=client.request('/visible-catalogue');
  releaseActive();
  await Promise.all([...active,...background,foreground]);
  assert.deepEqual(started.slice(3),['/visible-catalogue','/home-prefetch-1','/home-prefetch-2']);
});

test('deduplicates identical in-flight GETs without sharing caller-cancelled requests', async () => {
  let calls = 0;
  const resolveFetch = [];
  const client = new ResilientApiClient({
    endpoints: ['https://catalogue.example'],
    fetcher: async () => {
      calls += 1;
      await new Promise(resolve => { resolveFetch.push(resolve); });
      return { ok: true, json: async () => ({ ok: true }) };
    }
  });
  const first = client.request('/api/details?id=1');
  const second = client.request('/api/details?id=1');
  await new Promise(resolve => setTimeout(resolve, 0));
  resolveFetch.forEach(resolve => resolve());
  await Promise.all([first, second]);
  assert.equal(calls, 1, 'matching reads should share the same in-flight network request');
});
