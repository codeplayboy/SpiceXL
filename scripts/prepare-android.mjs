import { cp, mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const output = resolve(root, 'www');
await rm(output, { recursive: true, force: true });
await mkdir(resolve(output, 'vendor'), { recursive: true });
for (const file of ['index.html', 'app.js', 'styles.css', 'featured-releases.js', 'dynamic-features.js', 'search-discovery.js', 'personalized-recommendations.js', 'provider-availability.js', 'content-identity.js', 'playback-discovery.js', 'catalogue-classification.js', 'catalogue-pagination.js', 'config.js', 'resilience.js', 'poster-loading.js', 'view-cache.js', 'content-cache.js', 'player-overlay.js', 'player-preferences.js', 'playback-load-guard.js', 'watch-progress.js', 'episode-browser.js']) {
  await cp(resolve(root, file), resolve(output, file));
}
await cp(resolve(root, 'node_modules/three/build/three.module.js'), resolve(output, 'vendor/three.module.js'));
await cp(resolve(root, 'node_modules/gsap/dist/gsap.min.js'), resolve(output, 'vendor/gsap.min.js'));
await cp(resolve(root, 'assets'), resolve(output, 'assets'), { recursive: true });
