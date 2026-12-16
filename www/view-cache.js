export class BoundedViewCache {
  #entries = new Map();

  constructor(limit = 6) {
    this.limit = Math.max(1, Number(limit) || 1);
  }

  get size() {
    return this.#entries.size;
  }

  clear() {
    this.#entries.clear();
  }

  delete(key) {
    return this.#entries.delete(key);
  }

  signature(key) {
    return this.#entries.get(key)?.signature ?? null;
  }

  get(key, signature, { allowStale = false } = {}) {
    const entry = this.#entries.get(key);
    if (!entry || (entry.signature !== signature && !allowStale)) {
      if (entry) this.#entries.delete(key);
      return null;
    }
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.view;
  }

  set(key, signature, view) {
    if (!key || !view) return;
    this.#entries.delete(key);
    this.#entries.set(key, { signature, view });
    while (this.#entries.size > this.limit) this.#entries.delete(this.#entries.keys().next().value);
  }
}
