import { createReadStream, promises as fs } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultUpstream = 'https://api.framextv.xyz';
const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2'
};
const imageCache = new Map();
const imageInflight = new Map();
const imageQueue = [];
let activeImageFetches = 0;
const maxConcurrentImageFetches = 24;
const imageHosts = new Set(['image.tmdb.org']);
const catalogueCacheTtlMs = 10 * 60 * 1000;

const cacheKey = value => createHash('sha256').update(value).digest('hex');
const cachePaths = (cacheDirectory, kind, key) => ({
  body: path.join(cacheDirectory, `${kind}-${key}.bin`),
  meta: path.join(cacheDirectory, `${kind}-${key}.json`)
});
async function readPersistentCache(cacheDirectory, kind, key, { maxAgeMs = Infinity } = {}) {
  if (!cacheDirectory) return null;
  try {
    const files = cachePaths(cacheDirectory, kind, key);
    const [stat, metadata, body] = await Promise.all([
      fs.stat(files.body),
      fs.readFile(files.meta, 'utf8').then(JSON.parse),
      fs.readFile(files.body)
    ]);
    if (Date.now() - stat.mtimeMs > maxAgeMs) return null;
    return { body, type: metadata.type || 'application/octet-stream' };
  } catch { return null; }
}
async function writePersistentCache(cacheDirectory, kind, key, body, type) {
  if (!cacheDirectory) return;
  try {
    await fs.mkdir(cacheDirectory, { recursive: true });
    const files = cachePaths(cacheDirectory, kind, key);
    const suffix = `.tmp-${process.pid}-${randomUUID()}`;
    const bodyTemp = `${files.body}${suffix}`;
    const metaTemp = `${files.meta}${suffix}`;
    await Promise.all([
      fs.writeFile(bodyTemp, body),
      fs.writeFile(metaTemp, JSON.stringify({ type }))
    ]);
    await Promise.all([
      fs.rename(bodyTemp, files.body),
      fs.rename(metaTemp, files.meta)
    ]);
  } catch { /* A full or unavailable cache must never delay playback. */ }
}
async function refreshApiCache(fetcher, url, cacheDirectory, key) {
  try {
    const response = await fetcher(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) return;
    const body = Buffer.from(await response.arrayBuffer());
    await writePersistentCache(cacheDirectory, 'api', key, body, response.headers.get('content-type') || 'application/json');
  } catch { /* A stale response is preferable to blocking or clearing visible content. */ }
}

const send = (response, status, body, headers = {}) => {
  response.writeHead(status, { 'Cache-Control': 'no-store', ...headers });
  response.end(body);
};
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
function drainImageQueue() {
  while (activeImageFetches < maxConcurrentImageFetches && imageQueue.length) {
    const next = imageQueue.shift();
    activeImageFetches += 1;
    Promise.resolve(next.task()).then(next.resolve, next.reject).finally(() => {
      activeImageFetches -= 1;
      drainImageQueue();
    });
  }
}
function queueImageFetch(task) {
  return new Promise((resolve, reject) => {
    imageQueue.push({ task, resolve, reject });
    drainImageQueue();
  });
}
async function fetchPoster(fetcher, imageUrl) {
  return queueImageFetch(async () => {
    let status = 502;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const upstreamResponse = await fetcher(imageUrl, { signal: AbortSignal.timeout(15000) });
        status = upstreamResponse.status;
        if (upstreamResponse.ok) return { ok: true, body: Buffer.from(await upstreamResponse.arrayBuffer()), type: upstreamResponse.headers.get('content-type') || 'image/jpeg' };
        if (status < 500 && status !== 429) return { ok: false, status };
      } catch { status = 502; }
      if (attempt < 2) await wait(100 * (attempt + 1));
    }
    return { ok: false, status };
  });
}

export function createCatalogueServer({ root = projectRoot, upstream = defaultUpstream, fetcher = fetch, cacheDirectory } = {}) {
  return createServer(async (request, response) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      const key = cacheKey(`${upstream}${url.pathname}${url.search}`);
      const cached = await readPersistentCache(cacheDirectory, 'api', key, { maxAgeMs: catalogueCacheTtlMs });
      if (cached) {
        void refreshApiCache(fetcher, `${upstream}${url.pathname}${url.search}`, cacheDirectory, key);
        return send(response, 200, cached.body, {
          'Content-Type': cached.type,
          'Cache-Control': 'private, max-age=60, stale-while-revalidate=600'
        });
      }
      try {
        const upstreamResponse = await fetcher(`${upstream}${url.pathname}${url.search}`, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(15000)
        });
        const body = await upstreamResponse.arrayBuffer();
        const type = upstreamResponse.headers.get('content-type') || 'application/json';
        const payload = Buffer.from(body);
        if (upstreamResponse.ok) void writePersistentCache(cacheDirectory, 'api', key, payload, type);
        send(response, upstreamResponse.status, payload, {
          'Content-Type': type
        });
      } catch {
        send(response, 502, JSON.stringify({ error: 'Catalogue provider unavailable' }), {
          'Content-Type': 'application/json'
        });
      }
      return;
    }
    if (url.pathname === '/image') {
      const source = url.searchParams.get('url') || '';
      let imageUrl;
      try { imageUrl = new URL(source); } catch { return send(response, 400, 'Invalid image URL'); }
      if (imageUrl.protocol !== 'https:' || !imageHosts.has(imageUrl.hostname)) return send(response, 403, 'Image host is not allowed');
      const cached = imageCache.get(imageUrl.href);
      if (cached) return send(response, 200, cached.body, { 'Content-Type': cached.type, 'Cache-Control': 'public, max-age=604800, immutable' });
      const key = cacheKey(imageUrl.href);
      const diskCached = await readPersistentCache(cacheDirectory, 'image', key);
      if (diskCached) {
        imageCache.set(imageUrl.href, diskCached);
        return send(response, 200, diskCached.body, { 'Content-Type': diskCached.type, 'Cache-Control': 'public, max-age=604800, immutable' });
      }
      let pending = imageInflight.get(imageUrl.href);
      if (!pending) {
        pending = fetchPoster(fetcher, imageUrl.href);
        imageInflight.set(imageUrl.href, pending);
        void pending.finally(() => imageInflight.delete(imageUrl.href));
      }
      const upstream = await pending;
      if (!upstream.ok) return send(response, upstream.status, 'Image unavailable');
      imageCache.set(imageUrl.href, upstream);
      void writePersistentCache(cacheDirectory, 'image', key, upstream.body, upstream.type);
      return send(response, 200, upstream.body, { 'Content-Type': upstream.type, 'Cache-Control': 'public, max-age=604800, immutable' });
    }

    const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname).replace(/^[/\\]+/, '');
    let file = path.resolve(root, relative);
    // The desktop shell serves the root project, while the packaged Android
    // assets keep shared browser vendors under www/vendor. Reuse that exact
    // GSAP asset for desktop instead of silently dropping the loading text
    // animation when the root vendor path is absent. Android does not use this
    // Electron catalogue server.
    if(relative === 'vendor/gsap.min.js' && !(await fs.stat(file).then(()=>true).catch(()=>false))){
      file = path.resolve(root,'www','vendor','gsap.min.js');
    }
    if (!file.startsWith(`${root}${path.sep}`)) return send(response, 403, 'Forbidden');
    try {
      const info = await fs.stat(file);
      if (!info.isFile()) return send(response, 404, 'Not found');
      response.writeHead(200, {
        'Content-Type': contentTypes[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      createReadStream(file).pipe(response);
    } catch {
      send(response, 404, 'Not found');
    }
  });
}

export async function startCatalogueServer(options = {}) {
  const server = createCatalogueServer(options);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, options.host ?? '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Catalogue server did not expose a TCP address.');
  return { server, url: `http://${address.address.includes(':') ? `[${address.address}]` : address.address}:${address.port}` };
}
