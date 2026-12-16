const defaults = Object.freeze({
  apiBases: ['https://api.framextv.xyz', 'https://api.framextv.tech', 'https://api.framextv.cc'],
  requestTimeoutMs: 12000,
  healthCooldownMs: 30000
});

// This file is intentionally limited to public runtime values. Secrets belong on
// the API service, never in a browser bundle or Android APK.
export function resolveRuntimeConfig({ location, supplied = {} } = {}) {
  const isNativePlatform = Boolean(supplied.nativePlatform)
    && String(supplied.nativePlatform).toLowerCase() !== 'web';
  const isLocalDesktop = !isNativePlatform && Boolean(location)
    && /^https?:$/i.test(location.protocol)
    && /^localhost$|^127\.0\.0\.1$/i.test(location.hostname);
  const configuredBases = Array.isArray(supplied.apiBases)
    ? supplied.apiBases.filter(value => /^https:\/\//i.test(String(value)))
    : [];

  return Object.freeze({
    // The local desktop server owns `/api/*`; it must win over preview-shell
    // configuration so a browser preview always uses its running proxy.
    apiBases: isLocalDesktop
      ? [location.origin, ...defaults.apiBases]
      : configuredBases.length ? configuredBases : defaults.apiBases,
    requestTimeoutMs: Number(supplied.requestTimeoutMs) || defaults.requestTimeoutMs,
    healthCooldownMs: Number(supplied.healthCooldownMs) || defaults.healthCooldownMs
  });
}

const supplied = typeof window === 'undefined' ? {} : {
  ...(window.SPICEXL_CONFIG || {}),
  nativePlatform: window.Capacitor?.getPlatform?.() || 'web'
};
export const runtimeConfig = resolveRuntimeConfig({
  location: typeof window === 'undefined' ? undefined : window.location,
  supplied
});
