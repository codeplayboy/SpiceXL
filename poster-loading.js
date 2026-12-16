export function posterImageAttributes() {
  return Object.freeze({
    loading: 'lazy',
    decoding: 'async',
    fetchpriority: 'low'
  });
}

// The Electron/local preview server has a durable `/image` proxy. Capacitor's
// WebView does not: a relative route there resolves to its bundled assets and
// turns every remote TMDB poster into a 404. Keep the native app on HTTPS.
export function resolvePosterUrl(value, { useLocalProxy = false } = {}) {
  const image = String(value || '').trim();
  if (!/^https:\/\/image\.tmdb\.org\//i.test(image) || !useLocalProxy) return image;
  return `/image?url=${encodeURIComponent(image)}`;
}
