import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.spicexl.app',
  appName: 'SpiceXL',
  webDir: 'www',
  backgroundColor: '#080D16',
  android: { allowMixedContent: false, webContentsDebuggingEnabled: false },
  plugins: {
    // Keep global fetch/XHR untouched so HLS.js receives binary media fragments.
    // The app routes only its own API reads through CapacitorHttp explicitly.
    CapacitorHttp: { enabled: false }
  }
};

export default config;
