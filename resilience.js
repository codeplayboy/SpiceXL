export class ApiError extends Error {
  constructor(message, { cause, attempts = [] } = {}) {
    super(message);
    this.name = 'ApiError';
    this.cause = cause;
    this.attempts = attempts;
  }
  get userMessage() { return this.attempts.some(attempt => attempt.status === 429) ? 'The catalogue is busy. Please try again shortly.' : 'The service is temporarily unavailable. Please try again.'; }
}

export class EndpointHealthRegistry {
  constructor({ cooldownMs = 30000, now = () => Date.now() } = {}) { this.cooldownMs = cooldownMs; this.now = now; this.entries = new Map(); }
  recordSuccess(endpoint, latency) { this.entries.set(endpoint, { failures: 0, latency: Number(latency) || 0, unavailableUntil: 0, updatedAt: this.now() }); }
  recordFailure(endpoint, error) { const previous = this.entries.get(endpoint) || { failures: 0, latency: 0 }; const failures = previous.failures + 1; this.entries.set(endpoint, { ...previous, failures, unavailableUntil: this.now() + Math.min(this.cooldownMs * failures, this.cooldownMs * 4), error: String(error?.message || error || 'request failed'), updatedAt: this.now() }); }
  ordered(endpoints) { const now = this.now(); return [...endpoints].sort((a, b) => { const left = this.entries.get(a) || {}; const right = this.entries.get(b) || {}; const leftDown = Number(left.unavailableUntil || 0) > now; const rightDown = Number(right.unavailableUntil || 0) > now; if (leftDown !== rightDown) return Number(leftDown) - Number(rightDown); return (left.failures || 0) - (right.failures || 0) || (left.latency || 0) - (right.latency || 0); }); }
  snapshot() { return Object.fromEntries(this.entries); }
}

/** Keep Capacitor's native HTTP bridge scoped to catalogue API calls.
 * Globally enabling CapacitorHttp also replaces XMLHttpRequest, which media
 * engines such as HLS.js rely on for binary fragment responses. */
export function createScopedApiFetcher({ nativePlatform = 'web', apiBases = [], nativeRequest, fetchImpl = globalThis.fetch } = {}) {
  const apiOrigins = new Set(apiBases.flatMap(base => {
    try { return [new URL(base).origin]; } catch { return []; }
  }));

  return async (input, init = {}) => {
    let url;
    try { url = new URL(typeof input === 'string' ? input : input.url); }
    catch { return fetchImpl.call(globalThis, input, init); }
    const method = String(init.method || input?.method || 'GET').toUpperCase();
    const isApiRead = nativePlatform === 'android' && typeof nativeRequest === 'function'
      && apiOrigins.has(url.origin) && url.pathname.startsWith('/api/')
      && ['GET', 'HEAD'].includes(method);
    if (!isApiRead) return fetchImpl.call(globalThis, input, init);

    const signal = init.signal;
    if (signal?.aborted) throw signal.reason || new Error('Request aborted');
    const headers = Object.fromEntries(new Headers(input?.headers).entries());
    new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
    const isStreamResolution = /\/(?:anime\/)?api\/stream(?:[/?]|$)/i.test(url.pathname + url.search);
    const request = nativeRequest({
      url: url.toString(), method, headers, responseType: 'json',
      connectTimeout: isStreamResolution ? 20000 : 12000,
      readTimeout: isStreamResolution ? 45000 : 12000
    });
    let abort;
    try {
      const response = signal ? await Promise.race([
        request,
        new Promise((_, reject) => {
          abort = () => reject(signal.reason || new Error('Request aborted'));
          signal.addEventListener('abort', abort, { once: true });
        })
      ]) : await request;
      const status = Number(response?.status);
      if (!Number.isInteger(status) || status < 200 || status > 599) throw new Error('Native API request returned an invalid HTTP status');
      const responseHeaders = new Headers();
      for (const [key, value] of Object.entries(response.headers || {})) {
        if (!['content-length', 'content-encoding', 'transfer-encoding'].includes(key.toLowerCase())) responseHeaders.set(key, String(value));
      }
      const body = status === 204 || method === 'HEAD' ? null
        : typeof response.data === 'string' ? response.data
          : response.data == null ? null : JSON.stringify(response.data);
      return new Response(body, { status, headers: responseHeaders });
    } finally {
      if (abort) signal.removeEventListener('abort', abort);
    }
  };
}

export class ResilientApiClient {
  constructor({ endpoints, fetcher = fetch, timeoutMs = 12000, totalTimeoutMs = Math.round(timeoutMs * 1.5), health = new EndpointHealthRegistry(), now = () => performance.now(), maxConcurrentRequests = 3 } = {}) {
    this.endpoints = endpoints || [];
    this.fetcher = fetcher;
    this.timeoutMs = timeoutMs;
    this.totalTimeoutMs = Math.max(timeoutMs, Number(totalTimeoutMs) || timeoutMs);
    this.health = health;
    this.now = now;
    this.maxConcurrentRequests = Math.max(1, Math.floor(Number(maxConcurrentRequests) || 3));
    this.activeRequests = 0;
    this.waitingRequests = [];
    this.inFlightReads = new Map();
  }

  request(path, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    const callerSignal = options.signal;
    const priority = Number(options.priority) || 0;
    if (method !== 'GET' || callerSignal) return this.performRequest(path, options);
    const key = `${method}:${priority}:${path}`;
    const existing = this.inFlightReads.get(key);
    if (existing) return existing;
    const pending = this.performRequest(path, options);
    this.inFlightReads.set(key, pending);
    const clear = () => { if (this.inFlightReads.get(key) === pending) this.inFlightReads.delete(key); };
    pending.then(clear, clear);
    return pending;
  }

  acquireSlot(signal, priority = 0) {
    if (signal.aborted) return Promise.reject(signal.reason || new Error('Request aborted'));
    if (this.activeRequests < this.maxConcurrentRequests) {
      this.activeRequests += 1;
      return Promise.resolve(() => this.releaseSlot());
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        signal,
        priority,
        grant: () => {
          signal.removeEventListener('abort', abort);
          this.activeRequests += 1;
          resolve(() => this.releaseSlot());
        },
        cancel: error => {
          signal.removeEventListener('abort', abort);
          reject(error || new Error('Request aborted'));
        }
      };
      const abort = () => {
        const index = this.waitingRequests.indexOf(waiter);
        if (index >= 0) this.waitingRequests.splice(index, 1);
        waiter.cancel(signal.reason);
      };
      const insertionIndex=this.waitingRequests.findIndex(queued=>queued.priority>priority);
      if(insertionIndex<0)this.waitingRequests.push(waiter);
      else this.waitingRequests.splice(insertionIndex,0,waiter);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    });
  }

  releaseSlot() {
    this.activeRequests = Math.max(0, this.activeRequests - 1);
    while (this.waitingRequests.length) {
      const waiter = this.waitingRequests.shift();
      if (waiter.signal.aborted) {
        waiter.cancel(waiter.signal.reason);
        continue;
      }
      waiter.grant();
      break;
    }
  }

  async performRequest(path, options = {}) {
    const { signal: callerSignal, timeoutMs: requestTimeout, totalTimeoutMs: requestBudget, priority, ...fetchOptions } = options;
    const timeoutMs = Math.max(1, Number(requestTimeout) || this.timeoutMs);
    const totalTimeoutMs = Math.max(timeoutMs, Number(requestBudget) || this.totalTimeoutMs);
    const attempts = [];
    const deadline = this.now() + totalTimeoutMs;
    for (const endpoint of this.health.ordered(this.endpoints)) {
      if (callerSignal?.aborted) throw callerSignal.reason || new Error('Request aborted');
      const remaining = deadline - this.now();
      // Timers are not exact (especially on Android when the WebView is busy).
      // Don't start a near-zero final attempt that cannot reasonably finish.
      if (remaining < 5) break;
      const queueController = new AbortController();
      const queueTimer = setTimeout(() => queueController.abort(new Error('Timed out waiting for an API request slot')), remaining);
      const queueSignal = callerSignal ? AbortSignal.any([queueController.signal, callerSignal]) : queueController.signal;
      let releaseSlot;
      try {
        releaseSlot = await this.acquireSlot(queueSignal,Number(priority)||0);
      } catch (error) {
        if (callerSignal?.aborted) throw callerSignal.reason || error;
        attempts.push({ endpoint, status: 0, error: String(error?.message || error) });
        if (this.now() >= deadline) break;
        continue;
      } finally {
        clearTimeout(queueTimer);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error('API request timed out')), Math.min(timeoutMs, Math.max(1, deadline - this.now())));
      const started = this.now();
      try {
        const signal = callerSignal ? AbortSignal.any([controller.signal, callerSignal]) : controller.signal;
        const response = await this.fetcher.call(globalThis, `${endpoint}${path}`, { cache: 'no-store', ...fetchOptions, signal });
        if (!response.ok) { const error = new Error(`HTTP ${response.status}`); error.status = response.status; throw error; }
        const data = await response.json();
        const latency = Math.round(this.now() - started);
        this.health.recordSuccess(endpoint, latency);
        return { ...data, __latency: latency, __base: endpoint };
      } catch (error) {
        if (callerSignal?.aborted) throw callerSignal.reason || error;
        attempts.push({ endpoint, status: error?.status || 0, error: String(error?.message || error) });
        this.health.recordFailure(endpoint, error);
      } finally {
        clearTimeout(timer);
        releaseSlot();
      }
    }
    throw new ApiError('All API endpoints failed', { attempts });
  }
}
