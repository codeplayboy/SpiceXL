export class PlaybackLoadGuard {
  constructor() {
    this.sequence = 0;
    this.active = 0;
    this.timer = null;
  }

  begin(timeoutMs, onExpire) {
    this.cancel();
    this.active = ++this.sequence;
    this.schedule(this.active, timeoutMs, onExpire);
    return this.active;
  }

  schedule(token, timeoutMs, onExpire) {
    this.timer = setTimeout(() => {
      if (token !== this.active) return;
      this.timer = null;
      onExpire?.(token);
    }, timeoutMs);
  }

  waiting(token, timeoutMs, onExpire) {
    if (!this.isCurrent(token)) return false;
    if (this.timer !== null) return true;
    clearTimeout(this.timer);
    this.schedule(token, timeoutMs, onExpire);
    return true;
  }

  progress(token) {
    if (!this.isCurrent(token)) return false;
    clearTimeout(this.timer);
    this.timer = null;
    return true;
  }

  isCurrent(token) { return Boolean(token) && token === this.active; }

  cancel() {
    clearTimeout(this.timer);
    this.timer = null;
    this.active = 0;
    this.sequence += 1;
  }
}
