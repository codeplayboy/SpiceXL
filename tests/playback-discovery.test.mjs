import test from 'node:test';
import assert from 'node:assert/strict';
import { assessSubtitleCueCoverage, beginSourceRecovery, chooseAudioTrackIndex, hlsProbeIsDefinitivelyInvalid, inspectHlsMedia, mergeSubtitleTracks, orderPlaybackProviders, rankSourcesByOriginalLanguage, resolvePlaybackProviders, selectAudioSource, selectLanguageCompatibleFallback, selectPreferredPlaybackSource, shiftSubtitleCueRange, sourceLanguageHints, sourceRouteCatalog, sourceSupportsLanguage, subtitlePayloadToVtt, SUPPORTED_AUDIO_LANGUAGES } from '../playback-discovery.js';

test('keeps every discovered provider available while preserving preferred priority', () => {
  const ordered = orderPlaybackProviders(
    ['late-provider', 'preferred-b', 'preferred-a', 'extra-provider', 'preferred-a', 'current-provider'],
    'current-provider',
    ['preferred-a', 'preferred-b']
  );
  assert.deepEqual(ordered, ['preferred-a', 'preferred-b', 'late-provider', 'extra-provider']);
});

test('preserves a selected logical server across episodes even when its URL rotates', () => {
  const selected = selectPreferredPlaybackSource([
    { provider: 'alternate', server: 'Alternate', url: 'https://media.example/episode-5.m3u8' },
    { provider: 'preferred', server: 'Preferred', url: 'https://media.example/episode-5-new-token.m3u8' }
  ], 'preferred', source => String(source.provider));
  assert.equal(selected?.provider, 'preferred');
});

test('resolves every provider in order without exceeding the concurrency limit', async () => {
  let active = 0;
  let peak = 0;
  const results = await resolvePlaybackProviders(['a', 'b', 'c', 'd', 'e'], async provider => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, provider === 'c' ? 2 : 1));
    active -= 1;
    if (provider === 'd') throw new Error('provider unavailable');
    return provider.toUpperCase();
  }, 2);
  assert.equal(peak, 2);
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'fulfilled', 'fulfilled', 'rejected', 'fulfilled']);
  assert.deepEqual(results.filter(result => result.status === 'fulfilled').map(result => result.value), ['A', 'B', 'C', 'E']);
});

test('transport-uncertain HLS probes remain eligible for player connection', () => {
  assert.equal(hlsProbeIsDefinitivelyInvalid({ status: 'invalid', reason: 'playlist-http-403' }), false);
  assert.equal(hlsProbeIsDefinitivelyInvalid({ status: 'invalid', reason: 'segment-http-503' }), false);
  assert.equal(hlsProbeIsDefinitivelyInvalid({ status: 'unknown', reason: 'media-probe-unavailable' }), false);
  assert.equal(hlsProbeIsDefinitivelyInvalid({ status: 'invalid', reason: 'playlist-is-not-media' }), false);
  assert.equal(hlsProbeIsDefinitivelyInvalid({ status: 'invalid', reason: 'image-only-segments' }), false);
  assert.equal(hlsProbeIsDefinitivelyInvalid({ status: 'invalid', reason: 'invalid-hls-manifest' }), false);
});
import { readPlayerPreferences, subtitleDelayFor, subtitleSourceIdentity, subtitleTimingKey, updateSubtitleDelay, writePlayerPreferences } from '../player-preferences.js';

test('keeps every supported discovered route visible even when health is poor', () => {
  const routes = sourceRouteCatalog([
    { status: 'verified', source: { server: 'Alpha', url: 'https://media.example/a.m3u8' }, health: { healthy: true } },
    { status: 'unverified', source: { server: 'Beta', url: 'https://media.example/b.mp4' }, health: { healthy: false } },
    { status: 'rejected', reason: 'title-mismatch', source: { server: 'Wrong title', url: 'https://media.example/wrong.mp4' } },
    { status: 'unverified', source: { server: 'Embed only', url: 'https://media.example/watch?id=3' } }
  ], source => /\.m3u8$/.test(source.url) ? 'hls' : /\.mp4$/.test(source.url) ? 'file' : '');

  assert.equal(routes.length, 4, 'every provider result stays in the route catalogue');
  assert.deepEqual(routes.map(route => route.selectable), [true, true, false, false]);
  assert.equal(routes[1].health.healthy, false, 'health is status, not a filter');
});

test('merges stream and subtitle-service tracks without discarding alternate versions', () => {
  const tracks = mergeSubtitleTracks(
    [{ lang: 'en', label: 'English', format: 'vtt', url: 'https://captions.example/en.vtt' }],
    [
      { language: 'en', label: 'English (alternate)', format: 'vtt', url: 'https://captions.example/en-alt.vtt' },
      { lang: 'es', label: 'Spanish', format: 'srt', url: 'https://captions.example/es.srt' },
      { lang: 'en', label: 'Duplicate', format: 'vtt', url: 'https://captions.example/en.vtt' },
      { lang: 'fr', label: 'Missing URL', format: 'vtt' }
    ]
  );

  assert.equal(tracks.length, 3, 'distinct real tracks remain selectable; duplicate URLs and URL-less entries do not');
  assert.deepEqual(tracks.map(track => track.code), ['en', 'en', 'es']);
  assert.equal(new Set(tracks.map(track => track.id)).size, tracks.length);
});

test('normalizes anime provider language codes and routes protected subtitle hosts through the worker', () => {
  const tracks = mergeSubtitleTracks([{
    url: 'https://ow13u.mysubsplay.com/anime/example/subtitles/english.vtt',
    label: 'English',
    language: 'en'
  }, {
    url: 'https://ow13u.mysubsplay.com/anime/example/subtitles/ger-6.vtt',
    label: 'German',
    language: 'ge'
  }, {
    url: 'https://ow13u.mysubsplay.com/anime/example/subtitles/por-3.vtt',
    label: 'Portuguese (Brazil)',
    language: 'po'
  }, {
    url: 'https://ow13u.mysubsplay.com/anime/example/subtitles/spa-5.vtt',
    label: 'Spanish',
    language: 'sp'
  }]);
  assert.deepEqual(tracks.map(track => track.code), ['en', 'de', 'pt', 'es']);
  assert.ok(tracks.every(track => track.url.startsWith('https://anirappe.hybrows.workers.dev/?url=')));
});

test('converts SRT bytes to WebVTT even when the subtitle API labels the track as VTT', () => {
  const result = subtitlePayloadToVtt('1\r\n00:00:01,250 --> 00:00:02,500\r\nHello\r\n', {
    format: 'vtt', contentType: 'application/x-subrip; charset=utf-8', url: 'https://captions.example/track'
  });
  assert.match(result, /^WEBVTT\n\n00:00:01\.250 --> 00:00:02\.500/m);
  assert.match(result, /Hello/);
});

test('preserves WebVTT MPEG timestamp-map metadata unchanged', () => {
  const source = 'WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:900000\n\n00:00:01.000 --> 00:00:02.000\nCue';
  assert.equal(subtitlePayloadToVtt(source, { format: 'vtt' }), source);
});

test('rejects subtitle API rate-limit HTML rather than wrapping it as a valid caption file', () => {
  assert.throws(() => subtitlePayloadToVtt('<html>rate limited</html>', { format: 'vtt', contentType: 'text/html' }), /not a subtitle payload/i);
});

test('subtitle synchronization applies positive delay, negative advance, and clamps cues at zero', () => {
  assert.deepEqual(shiftSubtitleCueRange(10, 12, 750), { start: 10.75, end: 12.75 });
  assert.deepEqual(shiftSubtitleCueRange(10, 12, -1250), { start: 8.75, end: 10.75 });
  assert.deepEqual(shiftSubtitleCueRange(0.5, 1, -1000), { start: 0, end: 0 });
});

test('selected route language outranks a stale saved audio preference and never falls back to a conflicting rendition', () => {
  const tracks = [{ lang: 'hi', name: 'Hindi' }, { lang: 'en', name: 'English' }];
  assert.equal(chooseAudioTrackIndex(tracks, ['English'], 'hi'), 1,
    'choosing an English route must select its English rendition, not the previously saved Hindi track');
  assert.equal(chooseAudioTrackIndex([tracks[0]], ['English'], 'hi'), -1,
    'an English-labelled route with only Hindi metadata must be reported as a mismatch, not silently play Hindi');
  assert.equal(chooseAudioTrackIndex(tracks, [], 'hi'), 0,
    'the saved preference remains useful on a route without a language hint');
});

test('automatic source selection prefers advertised original-language routes over Hindi and unlabelled routes', () => {
  const routes = [
    { id: 'unverified-mp4', languages: [] },
    { id: 'hindi-hls', languages: ['Hindi'] },
    { id: 'english-hls', languages: ['English'] }
  ];
  assert.deepEqual(rankSourcesByOriginalLanguage(routes, 'en', source => source.languages).map(source => source.id),
    ['english-hls', 'unverified-mp4', 'hindi-hls']);
  assert.deepEqual(rankSourcesByOriginalLanguage(routes, 'hi', source => source.languages).map(source => source.id),
    ['hindi-hls', 'unverified-mp4', 'english-hls']);
  assert.deepEqual(rankSourcesByOriginalLanguage(routes, '', source => source.languages), routes,
    'missing original-language metadata must preserve provider order');
});

test('automatic playback ignores stale dubs while an explicit language choice wins', () => {
  const original = { id: 'unlabelled-source' };
  const english = { id: 'english-dub', server: 'Provider (English)' };
  const hindi = { id: 'hindi-dub', server: 'Provider (Hindi)' };
  assert.equal(selectAudioSource([english, hindi, original], {
    preferredLanguage: '', originalLanguage: 'zh', languageOfSource: sourceLanguageHints
  }), original, 'automatic playback uses an unlabelled route rather than a known dub');
  assert.equal(selectAudioSource([english, hindi, original], {
    preferredLanguage: 'English', originalLanguage: 'zh', languageOfSource: sourceLanguageHints
  }), english, 'an explicit language choice is allowed to override the title default');
  assert.equal(selectAudioSource([english, hindi], {
    preferredLanguage: 'English', originalLanguage: 'zh', languageOfSource: sourceLanguageHints
  }), english, 'an explicitly requested language remains usable if no original or unlabelled route exists');
  assert.equal(selectAudioSource([hindi], {
    preferredLanguage: 'English', originalLanguage: 'zh', languageOfSource: sourceLanguageHints
  }), null, 'never claim a known conflicting-language route is original-language playback');
});

test('failed English playback can recover through an unlabelled route without accepting a known Hindi route', () => {
  const englishFailed = { server: 'Giant (English)', quality: '1080p / Auto', url: 'https://media.example/english.m3u8' };
  const unlabelled = { server: 'Executioner VPS', quality: 'Auto', url: 'https://media.example/unknown.m3u8' };
  const hindi = { server: 'Bowler XVIII', quality: '720p | Hindi', url: 'https://media.example/hindi.m3u8' };
  const englishBackup = { server: 'Giant (English)', quality: '480p | English', url: 'https://media.example/english-backup.m3u8' };
  const sources = [englishFailed, unlabelled, hindi, englishBackup];

  assert.equal(selectLanguageCompatibleFallback(sources, {
    failedSource: englishFailed,
    failedKeys: new Set([englishFailed.url]),
    requestedLanguage: 'en',
    keyOf: source => source.url
  }), englishBackup, 'recovery may use another source advertising the requested language');
  assert.equal(selectLanguageCompatibleFallback([englishFailed, unlabelled, hindi], {
    failedSource: englishFailed,
    failedKeys: new Set([englishFailed.url]),
    requestedLanguage: 'English',
    keyOf: source => source.url
  }), unlabelled, 'an unlabelled route remains a transport fallback; a known Hindi route remains excluded');
});

test('every supported audio label and language code normalizes consistently from provider fields', () => {
  assert.ok(SUPPORTED_AUDIO_LANGUAGES.length >= 40,
    'language routing must cover major provider audio labels, not only English and Hindi');
  for (const { label, codes } of SUPPORTED_AUDIO_LANGUAGES) {
    assert.deepEqual(sourceLanguageHints({ provider: `Stream (${label})` }), [label],
      `${label} should be discovered in a provider route name`);
    for (const code of codes) {
      assert.deepEqual(sourceLanguageHints({ audio_languages: [code] }), [label],
        `${code} should normalize to ${label}`);
    }
  }
});

test('conflicting route language labels cannot rank or recover as a match for just one of them', () => {
  const failed = { provider: 'Giant (English)', quality: '720p | Hindi', url: 'https://media.example/conflicted.m3u8' };
  const hindiOnly = { provider: 'Bowler (Hindi)', quality: '720p | Hindi', url: 'https://media.example/hi.m3u8' };
  const englishOnly = { provider: 'Giant (English)', quality: '480p | English', url: 'https://media.example/en.m3u8' };
  assert.deepEqual(rankSourcesByOriginalLanguage([failed, hindiOnly, englishOnly], 'English', sourceLanguageHints),
    [englishOnly, failed, hindiOnly], 'a source carrying contradictory English/Hindi labels is never ranked as English');
  assert.equal(selectLanguageCompatibleFallback([failed, hindiOnly], {
    failedSource: { provider: 'Other English', url: 'https://media.example/failed.m3u8' },
    requestedLanguage: 'English',
    languageOfSource: sourceLanguageHints
  }), null, 'conflicting provider/rendition metadata must not be trusted for language-safe recovery');
  assert.equal(chooseAudioTrackIndex([{ lang: 'en' }, { lang: 'hi' }], ['English', 'Hindi'], 'hi'), 1,
    'when a genuine multi-track stream exposes both choices, the explicit user preference wins');
});

test('provider language in rendition quality is used to select English instead of a higher-resolution Hindi route', () => {
  const routes = [
    { id: 'bowler-hindi-720', server: 'Bowler XVIII (Citadel)', quality: '720p | Hindi' },
    { id: 'bowler-english-480', server: 'Bowler XVIII (Citadel)', quality: '480p | English' }
  ];
  assert.deepEqual(sourceLanguageHints(routes[0]), ['Hindi']);
  assert.deepEqual(sourceLanguageHints(routes[1]), ['English']);
  assert.deepEqual(rankSourcesByOriginalLanguage(routes, 'en', sourceLanguageHints).map(source => source.id),
    ['bowler-english-480', 'bowler-hindi-720'],
    'the explicitly requested language must outrank resolution when the provider exposes language per rendition');
});

test('saved audio preferences only accept explicitly compatible routes across all supported languages', () => {
  for (const { label, codes } of SUPPORTED_AUDIO_LANGUAGES) {
    const compatible = { server: `Provider (${label})`, url: `https://media.example/${codes[0]}.m3u8` };
    const conflict = { server: `Provider (${label})`, quality: '720p | Hindi', url: 'https://media.example/conflict.m3u8' };
    assert.equal(sourceSupportsLanguage(compatible, codes[0], sourceLanguageHints), true, `${label} route must match its saved preference`);
    if (label !== 'Hindi') assert.equal(sourceSupportsLanguage(conflict, label, sourceLanguageHints), false, `${label} must not accept a route also labelled Hindi`);
  }
  assert.equal(sourceSupportsLanguage({ server: 'Unlabelled provider' }, 'English', sourceLanguageHints), false,
    'unknown route metadata is not proof of compatibility with a saved preference');
});

test('source language hints combine provider route names and rendition labels without treating them as verified audio', () => {
  assert.deepEqual(sourceLanguageHints({ server: 'Giant (English)', quality: '1080p / Auto' }), ['English']);
  assert.deepEqual(sourceLanguageHints({ quality: 'Auto', audio_languages: ['en', 'hi'] }), ['English', 'Hindi']);
});

test('subtitle timing is isolated by title, playback source, and subtitle track', () => {
  const prefs = readPlayerPreferences({
    getItem: () => JSON.stringify({ subtitleDelayMs: -2500, subtitleDelays: { 'subsrc-old': 4000 } }),
    setItem: () => {}
  });
  const giantEnglish = subtitleTimingKey('1400940', { server: 'Giant (English)' }, 'subtitle-en-main');
  const giantHindi = subtitleTimingKey('1400940', { server: 'Giant (Hindi)' }, 'subtitle-en-main');
  const anotherTrack = subtitleTimingKey('1400940', { server: 'Giant (English)' }, 'subtitle-en-alt');
  assert.notEqual(giantEnglish, giantHindi);
  assert.notEqual(giantEnglish, anotherTrack);
  assert.equal(subtitleDelayFor(prefs, giantEnglish), 0,
    'a timing adjustment must remain scoped to the selected title/source/track');
  const next = updateSubtitleDelay(prefs, giantEnglish, 750);
  assert.equal(subtitleDelayFor(next, giantEnglish), 750);
  assert.equal(subtitleDelayFor(next, giantHindi), 0);
  assert.equal(subtitleDelayFor(next, anotherTrack), 0);
  const storage = { value: '', getItem() { return this.value; }, setItem(key, value) { this.value = value; } };
  writePlayerPreferences(storage, next);
  assert.equal(subtitleDelayFor(readPlayerPreferences(storage), giantEnglish), 750,
    'the scoped adjustment must survive app restart without leaking to another source');
});

test('subtitle timing is independently scoped to episode, source URL, and exact track', () => {
  const source = { server: 'Giant', url: 'https://media.example/edition-a/master.m3u8?token=secret' };
  const sameSourceNewToken = { ...source, url: 'https://media.example/edition-a/master.m3u8?token=rotated' };
  const anotherEdition = { ...source, url: 'https://media.example/edition-b/master.m3u8' };
  const episodeOneEnglish = subtitleTimingKey('tv-7:s1:e1', source, 'subtitle-en-a');
  const episodeOneSpanish = subtitleTimingKey('tv-7:s1:e1', source, 'subtitle-es-a');
  const episodeTwoEnglish = subtitleTimingKey('tv-7:s1:e2', source, 'subtitle-en-a');
  const anotherSourceEnglish = subtitleTimingKey('tv-7:s1:e1', anotherEdition, 'subtitle-en-a');
  assert.equal(episodeOneEnglish, subtitleTimingKey('tv-7:s1:e1', sameSourceNewToken, 'subtitle-en-a'),
    'rotating authorization query strings must not lose the adjustment');
  assert.equal(subtitleSourceIdentity(source), subtitleSourceIdentity(sameSourceNewToken));
  assert.notEqual(episodeOneEnglish, episodeOneSpanish);
  assert.notEqual(episodeOneEnglish, episodeTwoEnglish);
  assert.notEqual(episodeOneEnglish, anotherSourceEnglish);
  const preferences = updateSubtitleDelay(readPlayerPreferences({ getItem: () => '{}', setItem() {} }), episodeOneEnglish, 500);
  assert.equal(subtitleDelayFor(preferences, episodeOneEnglish), 500);
  assert.equal(subtitleDelayFor(preferences, episodeOneSpanish), 0);
  assert.equal(subtitleDelayFor(preferences, episodeTwoEnglish), 0);
  assert.equal(subtitleDelayFor(preferences, anotherSourceEnglish), 0);
});

test('subtitle cue timestamps have no implicit title- or host-specific correction', () => {
  assert.deepEqual(shiftSubtitleCueRange(316.43, 320.15, 0), { start: 316.43, end: 320.15 });
});

test('cue-span compatibility flags suspicious cut/runtime mismatch without applying an offset', () => {
  const clayface = assessSubtitleCueCoverage([{ startTime: 6060, endTime: 6063.51 }], 6121);
  assert.equal(clayface.status, 'plausible');
  assert.equal(clayface.lastCueEnd, 6063.51);
  assert.ok(clayface.coverage > 0.99);

  const spiderMan = assessSubtitleCueCoverage([{ startTime: 8152, endTime: 8154.64 }], 145 * 60);
  assert.equal(spiderMan.status, 'review', 'a roughly 9.5 minute uncovered tail should be surfaced as a potential version mismatch');
  assert.ok(spiderMan.gapSeconds > 500);
  assert.deepEqual(assessSubtitleCueCoverage([], 6121), { status: 'unknown', lastCueEnd: null, coverage: null, gapSeconds: null });
});

test('source resolution recovery is bounded per title and episode but can be explicitly retried', () => {
  const attempts = new Set();
  assert.equal(beginSourceRecovery(attempts, 'tv:210757:s1:e1'), true,
    'exhausting current sources may trigger one fresh provider lookup');
  assert.equal(beginSourceRecovery(attempts, 'tv:210757:s1:e1'), false,
    'an automatic refresh must not loop forever if the refreshed sources fail too');
  assert.equal(beginSourceRecovery(attempts, 'tv:210757:s1:e2'), true,
    'a different episode gets its own recovery budget');
  attempts.delete('tv:210757:s1:e1');
  assert.equal(beginSourceRecovery(attempts, 'tv:210757:s1:e1'), true,
    'an explicit user retry may start a new bounded recovery attempt');
});

test('HLS preflight rejects successful manifests whose segments are only images', async () => {
  const body = value => ({ ok: true, status: 200, headers: { get: key => key === 'content-type' ? 'application/vnd.apple.mpegurl' : null }, text: async () => value });
  const image = { ok: true, status: 206, headers: { get: key => key === 'content-type' ? 'image/jpeg' : null }, body: null, arrayBuffer: async () => Uint8Array.from([0xff, 0xd8, 0xff, 0]).buffer };
  const result = await inspectHlsMedia('https://cdn.example/index_preview_266.m3u8', { fetchImpl: async url => String(url).endsWith('.m3u8') ? body('#EXTM3U\n#EXTINF:6,\n0.jpg\n#EXT-X-ENDLIST') : image });
  assert.deepEqual(result, { status: 'invalid', reason: 'image-only-segments' },
    'an HTTP 200 .m3u8 containing JPEG slides must never be treated as movie playback');
});

test('HLS preflight follows nested proxy manifests and preserves the actual provider URL', async () => {
  const calls = [];
  const response = (status, type, text = '', bytes = []) => ({ ok: status >= 200 && status < 300, status, headers: { get: key => key === 'content-type' ? type : null }, text: async () => text, body: null, arrayBuffer: async () => Uint8Array.from(bytes).buffer });
  const result = await inspectHlsMedia('https://worker.example/?url=https%3A%2F%2Fcdn.example%2Fmaster.m3u8', {
    fetchImpl: async url => {
      const target = String(url); calls.push(target);
      if (target.includes('master.m3u8')) return response(200, 'application/vnd.apple.mpegurl', '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nvariant.m3u8');
      if (target.includes('variant.m3u8')) return response(200, 'application/vnd.apple.mpegurl', '#EXTM3U\n#EXTINF:4,\nsegment.ts\n#EXT-X-ENDLIST');
      return response(206, 'video/mp2t', '', [0x47, 0x40, 0x11]);
    }
  });
  assert.equal(result.status, 'valid');
  assert.equal(result.playbackUrl, 'https://worker.example/?url=https%3A%2F%2Fcdn.example%2Fmaster.m3u8',
    'the player must use the same provider transport that was verified');
  assert.equal(calls.length, 3, 'probe follows the master and variant before checking one media segment');
});

test('FrameX API proxy manifests and nested segments are checked through the proxy, not the forbidden origin', async () => {
  const calls = [];
  const response = (status, type, text = '', bytes = []) => ({ ok: status >= 200 && status < 300, status, headers: { get: key => key === 'content-type' ? type : null }, text: async () => text, body: null, arrayBuffer: async () => Uint8Array.from(bytes).buffer });
  const manifest = 'https://api.framextv.tech/api/proxy?url=https%3A%2F%2Fcdn.example%2Fmaster.m3u8';
  const segment = 'https://api.framextv.tech/api/proxy?url=https%3A%2F%2Fcdn.example%2Fsegment.ts';
  const result = await inspectHlsMedia(manifest, {
    fetchImpl: async url => {
      const target = String(url); calls.push(target);
      assert.ok(target.startsWith('https://api.framextv.tech/api/proxy'), 'all probes must keep using the API proxy');
      if (target === manifest) return response(200, 'application/vnd.apple.mpegurl', `#EXTM3U\n#EXTINF:4,\n${segment}\n#EXT-X-ENDLIST`);
      return response(206, 'video/mp2t', '', [0x47, 0x40, 0x11]);
    }
  });
  assert.equal(result.status, 'valid');
  assert.equal(result.playbackUrl, manifest);
  assert.deepEqual(calls, [manifest, segment]);
});

test('HLS preflight preserves provider proxy URLs when the route is marked skipProxy', async () => {
  const calls = [];
  const response = (status, type, text = '', bytes = []) => ({ ok: status >= 200 && status < 300, status, headers: { get: key => key === 'content-type' ? type : null }, text: async () => text, body: null, arrayBuffer: async () => Uint8Array.from(bytes).buffer });
  const wrapped = 'https://worker.example/?url=https%3A%2F%2Fcdn.example%2Fmaster.m3u8';
  const result = await inspectHlsMedia(wrapped, {
    preserveProxy: true,
    fetchImpl: async url => {
      const target = String(url); calls.push(target);
      assert.ok(target.startsWith('https://worker.example/'), 'all requests must use the provider proxy rather than bypassing it');
      if (target === wrapped) return response(200, 'application/vnd.apple.mpegurl', '#EXTM3U\n#EXTINF:4,\nhttps://worker.example/?url=https%3A%2F%2Fcdn.example%2Fsegment.ts');
      return response(206, 'video/mp2t', '', [0x47, 0x40, 0x11]);
    }
  });
  assert.equal(result.status, 'valid');
  assert.equal(calls.length, 2);
});

test('HLS preflight treats network/CORS failures as unknown rather than rejecting good streams', async () => {
  const result = await inspectHlsMedia('https://cdn.example/master.m3u8', { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  assert.equal(result.status, 'unknown');
});

test('a deliberate zero subtitle timing override survives preferences persistence', () => {
  const key = 'sub-test123';
  const prefs = readPlayerPreferences({ getItem: () => '{}', setItem() {} });
  const next = updateSubtitleDelay(prefs, key, 0);
  assert.equal(Object.hasOwn(next.subtitleDelays, key), true,
    'zero must remain explicit so users can reset the selected track adjustment');
  const storage = { value: '', getItem() { return this.value; }, setItem(key, value) { this.value = value; } };
  writePlayerPreferences(storage, next);
  assert.equal(Object.hasOwn(readPlayerPreferences(storage).subtitleDelays, key), true);
});

test('subtitle track merge preserves whether a track is source-specific or only title-wide', () => {
  const [routeTrack, titleTrack] = mergeSubtitleTracks(
    [{ lang: 'en', label: 'English', url: 'https://captions.example/route.vtt', matchScope: 'source' }],
    [{ lang: 'en', label: 'English', url: 'https://captions.example/movie.vtt', matchScope: 'title' }]
  );
  assert.equal(routeTrack.matchScope, 'source');
  assert.equal(titleTrack.matchScope, 'title');
});
