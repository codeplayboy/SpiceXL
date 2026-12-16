import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

test('Android-width player clears the header, keeps info full-width, and keeps only Close reachable while buffering', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 393, height: 873 }, isMobile: true, deviceScaleFactor: 2 });
    await page.setContent(`<!doctype html><html class="is-android"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body>
      <header class="topbar" style="height:58px"></header>
      <div class="app-shell"><main class="watch"><div class="watch-frame"><div class="video-shell controls-visible is-buffering" data-playback-state="buffering">
        <div class="player-buffering"><span class="spinner"></span><b>Loading video…</b></div><div class="player-overlay player-overlay-top"><div class="player-now-playing"><strong>Film title</strong><small>720p • Test source</small></div><button data-back-modal aria-label="Close">Close</button></div><div class="player-center"><button>Rewind</button><button>Play</button><button>Forward</button></div>
        <div class="player-overlay player-overlay-bottom"><div class="player-timeline">0:00 <input type="range"> 90:00</div>
          <div class="player-control-row"><button class="player-icon-button" data-player-toggle>Play</button><button class="player-icon-button" data-player-mute>Mute</button>
            <div class="player-popover player-settings"><button class="player-tool-button">Settings</button><div class="player-menu open"><div class="player-menu-head"><span>Playback settings</span><button>Done</button></div>Server options</div></div>
            <div class="player-popover player-subtitles"><button class="player-tool-button">CC</button><div class="player-menu open">Subtitle options</div></div>
            <button class="player-icon-button player-fullscreen-control" data-player-fullscreen>Fullscreen</button>
          </div></div></div></div><section class="movie-info">About the film</section></main></div></body></html>`);
    const layout = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const header = rect('.topbar');
      const player = rect('.watch-frame');
      const info = rect('.movie-info');
      const fullscreen = rect('[data-player-fullscreen]');
      return {
        gap: player.top - header.bottom,
        player: { x: player.x, width: player.width },
        info: { x: info.x, width: info.width },
        bufferingPointerEvents: getComputedStyle(document.querySelector('.player-buffering')).pointerEvents,
        centerDisplay: getComputedStyle(document.querySelector('.player-center')).display,
        bottomDisplay: getComputedStyle(document.querySelector('.player-overlay-bottom')).display,
        bufferingDisplay: getComputedStyle(document.querySelector('.player-buffering')).display,
        centerTapBlocked: document.elementFromPoint(player.x + player.width / 2, player.y + player.height / 2)?.closest('.player-buffering') !== null,
        closeHit: document.elementFromPoint(...(() => { const r=document.querySelector('[data-back-modal]').getBoundingClientRect(); return [r.x+r.width/2,r.y+r.height/2]; })())?.closest('[data-back-modal]') !== null,
        fullscreenHit: document.elementFromPoint(fullscreen.x + fullscreen.width / 2, fullscreen.y + fullscreen.height / 2)?.getAttribute('data-player-fullscreen'),
        settingsDisplay: getComputedStyle(document.querySelector('.player-menu')).display,
        controlsRight: rect('.player-control-row').right,
        viewportWidth: innerWidth
      };
    });
    assert.ok(layout.gap >= 17, `player gap should remain visible below the header: ${layout.gap}px`);
    assert.ok(Math.abs(layout.info.x - layout.player.x) < 1, 'film info and player should share the same left edge');
    assert.ok(Math.abs(layout.info.width - layout.player.width) < 1, 'film info should match player width');
    assert.equal(layout.bufferingPointerEvents, 'auto', JSON.stringify(layout));
    assert.equal(layout.centerDisplay, 'none', JSON.stringify(layout));
    assert.equal(layout.bottomDisplay, 'none', JSON.stringify(layout));
    assert.equal(layout.bufferingDisplay, 'grid', JSON.stringify(layout));
    assert.equal(layout.closeHit, true, 'Close must remain reachable during buffering');
    assert.equal(layout.centerTapBlocked, true, 'taps on the player must not reveal transport controls while buffering');
    assert.equal(layout.fullscreenHit, null);
    assert.equal(layout.settingsDisplay, 'grid');
    assert.ok(layout.controlsRight <= layout.viewportWidth, 'player controls must not overflow the phone viewport');
  } finally {
    await browser.close();
  }
});

test('landscape fullscreen modes hide app chrome, fill the viewport, and layer controls above video', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 873, height: 393 }, isMobile: true });
    await page.setContent(`<!doctype html><html class="is-android player-fullscreen-fallback"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body>
      <header class="topbar">Header</header><nav class="mobile-bottom-nav">Navigation</nav>
      <main class="watch"><div class="watch-frame"><div class="video-shell"><video></video>
        <div class="player-overlay player-overlay-top"><div class="player-now-playing"><strong>Film title</strong><small>720p • Test source</small></div></div>
        <div class="player-overlay player-overlay-bottom"><div class="player-control-row"><button class="player-tool-button"><svg></svg><span>Settings</span></button><button class="player-tool-button"><span>CC</span></button></div>
          <div class="player-menu"><div class="player-menu-head"><span>Playback settings</span><button>Done</button></div></div></div>
      </div></div><section class="movie-info">Details</section></main>
    </body></html>`);
    const measure = () => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const player = box('.watch-frame');
      const shell = box('.video-shell');
      return {
        headerVisibility: getComputedStyle(document.querySelector('.topbar')).visibility,
        navVisibility: getComputedStyle(document.querySelector('.mobile-bottom-nav')).visibility,
        detailsVisibility: getComputedStyle(document.querySelector('.movie-info')).visibility,
        overlayZ: Number(getComputedStyle(document.querySelector('.player-overlay-bottom')).zIndex),
        toolColors: [...document.querySelectorAll('.player-tool-button')].map(button => getComputedStyle(button).color),
        toolBoxes: [...document.querySelectorAll('.player-tool-button')].map(button => {
          const box = button.getBoundingClientRect();
          return [box.width, box.height];
        }),
        menuDoneColor: getComputedStyle(document.querySelector('.player-menu-head button')).color,
        titleLayout: getComputedStyle(document.querySelector('.player-now-playing')).flexDirection,
        player: [player.x, player.y, player.width, player.height],
        shell: [shell.width, shell.height],
        video: [box('video').width, box('video').height],
        viewport: [innerWidth, innerHeight]
      };
    };
    for (const mode of ['player-fullscreen-fallback', 'player-fullscreen']) {
      await page.evaluate(mode => { document.documentElement.className = `is-android ${mode}`; }, mode);
      const result = await page.evaluate(measure);
      assert.equal(result.headerVisibility, 'hidden', `${mode}: ${JSON.stringify(result)}`);
      assert.equal(result.navVisibility, 'hidden', `${mode}: ${JSON.stringify(result)}`);
      assert.equal(result.detailsVisibility, 'hidden', `${mode}: ${JSON.stringify(result)}`);
      assert.ok(result.overlayZ >= 2147483001, `${mode}: ${JSON.stringify(result)}`);
      assert.ok(result.toolColors.every(color => color !== 'rgb(0, 0, 0)'), `${mode}: fullscreen tools must remain legible: ${JSON.stringify(result)}`);
      assert.ok(result.toolBoxes.every(([width, height]) => width >= 42 && height >= 42), `${mode}: fullscreen tools must remain tappable: ${JSON.stringify(result)}`);
      assert.equal(result.menuDoneColor, 'rgb(92, 218, 240)', `${mode}: menu actions must use the app styling`);
      assert.equal(result.titleLayout, 'column', `${mode}: title and source metadata must not run together`);
      assert.deepEqual(result.player, [0, 0, 873, 393]);
      assert.deepEqual(result.shell, [873, 393]);
      assert.deepEqual(result.video, [873, 393]);
    }
  } finally {
    await browser.close();
  }
});

test('portrait and landscape keep transport centered and timeline/settings in a separate bottom region', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 393, height: 873 }, isMobile: true });
    await page.setContent(`<!doctype html><html class="is-android"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body>
      <main class="watch"><div class="watch-frame"><div class="video-shell controls-visible is-playing">
        <video></video><div class="player-buffering"><span class="spinner"></span><b>Loading video…</b></div><div class="player-overlay player-overlay-top"><button class="player-server-control">Server</button><div class="player-now-playing"><strong>Title</strong></div><button data-back-modal>Close</button></div>
        <div class="player-center"><button class="player-skip-button" data-rewind>−10</button><button class="player-play-main" data-play>Play</button><button class="player-skip-button" data-forward>+10</button></div>
        <div class="player-overlay player-overlay-bottom"><div class="player-timeline"><span>0:00</span><input data-seek type="range" min="0" max="1000" value="500"><span>1:42:01</span></div>
          <div class="player-control-row"><button class="player-icon-button" data-volume>Volume</button><div class="player-popover player-settings"><button class="player-tool-button" data-settings>Settings</button></div><div class="player-popover player-subtitles"><button class="player-tool-button" data-subtitles>CC</button></div><button class="player-icon-button player-fullscreen-control" data-fullscreen>Fullscreen</button></div>
        </div></div></div></main></body></html>`);
    await page.evaluate(() => {
      for (const selector of ['[data-rewind]', '[data-play]', '[data-forward]', '[data-volume]', '[data-settings]', '[data-subtitles]', '[data-fullscreen]']) {
        document.querySelector(selector).addEventListener('click', () => document.querySelector(selector).dataset.tapped = 'yes');
      }
    });

    const busyState = async (className, playbackState) => page.evaluate(({ className, playbackState }) => {
      const shell = document.querySelector('.video-shell');
      shell.classList.remove('is-playing', 'is-loading', 'is-buffering');
      shell.classList.add(className);
      shell.dataset.playbackState = playbackState;
      const center = document.querySelector('.player-center');
      const bottom = document.querySelector('.player-overlay-bottom');
      const spinner = document.querySelector('.player-buffering');
      const close = document.querySelector('[data-back-modal]');
      const closeBox = close.getBoundingClientRect();
      return {
        center: getComputedStyle(center).display,
        bottom: getComputedStyle(bottom).display,
        spinner: getComputedStyle(spinner).display,
        closeHit: document.elementFromPoint(closeBox.x + closeBox.width / 2, closeBox.y + closeBox.height / 2)?.closest('[data-back-modal]') === close,
      };
    }, { className, playbackState });
    for (const [className, playbackState] of [['is-loading', 'connecting'], ['is-buffering', 'buffering']]) {
      const busy = await busyState(className, playbackState);
      assert.equal(busy.center, 'none', `${className}: center transport is hidden`);
      assert.equal(busy.bottom, 'none', `${className}: timeline and bottom actions are hidden`);
      assert.equal(busy.spinner, 'grid', `${className}: the independent spinner is visible`);
      assert.equal(busy.closeHit, true, `${className}: Close remains accessible`);
    }
    await page.evaluate(() => { const shell=document.querySelector('.video-shell'); shell.classList.remove('is-loading','is-buffering'); shell.classList.add('is-playing'); delete shell.dataset.playbackState; });

    const inspect = () => page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const shell = rect('.video-shell');
      const center = rect('.player-play-main');
      const timeline = rect('[data-seek]');
      const bottom = rect('.player-overlay-bottom');
      const controls = rect('.player-control-row');
      return {
        shell: { x:shell.x,y:shell.y,width:shell.width,height:shell.height },
        center: { x:center.x,y:center.y,width:center.width,height:center.height },
        transport:[...document.querySelectorAll('.player-center > button')].map(button=>{const r=button.getBoundingClientRect();return{selector:button.matches('[data-play]')?'[data-play]':button.matches('[data-rewind]')?'[data-rewind]':'[data-forward]',x:r.x,y:r.y,width:r.width,height:r.height}}),
        timeline: { x:timeline.x,y:timeline.y,width:timeline.width,height:timeline.height },
        bottom: { top:bottom.top,bottom:bottom.bottom,height:bottom.height },
        controls: { top:controls.top,bottom:controls.bottom },
        controlHits:[...document.querySelectorAll('[data-volume],[data-settings],[data-subtitles],[data-fullscreen]')].map(button=>{const r=button.getBoundingClientRect();return{selector:button.matches('[data-volume]')?'[data-volume]':button.matches('[data-settings]')?'[data-settings]':button.matches('[data-subtitles]')?'[data-subtitles]':'[data-fullscreen]',hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===button}}),
        centerHit:document.elementFromPoint(center.x+center.width/2,center.y+center.height/2)?.classList.contains('player-play-main'),
        timelineHit:document.elementFromPoint(timeline.x+timeline.width/2,timeline.y+timeline.height/2)?.matches('[data-seek]'),
        bufferingDisplay:getComputedStyle(document.querySelector('.player-buffering')).display,
        viewport:{width:innerWidth,height:innerHeight}
      };
    });
    const verifyLayout = async (label) => {
      const result = await inspect();
      const centerY = result.center.y + result.center.height / 2;
      const shellCenterY = result.shell.y + result.shell.height / 2;
      assert.ok(Math.abs(centerY-shellCenterY) <= 2, `${label}: Play/Pause must be centered in the player: ${JSON.stringify(result)}`);
      for(const button of result.transport){
        const separated=result.timeline.y>=button.y+button.height+4||result.timeline.y+result.timeline.height+4<=button.y;
        assert.ok(separated, `${label}: timeline must not overlap ${button.selector}: ${JSON.stringify(result)}`);
      }
      assert.ok(result.bottom.bottom <= result.shell.y + result.shell.height + 1, `${label}: bottom controls must stay inside player: ${JSON.stringify(result)}`);
      assert.ok(result.controls.bottom <= result.shell.y + result.shell.height + 1, `${label}: settings row must stay inside player: ${JSON.stringify(result)}`);
      assert.equal(result.centerHit, true, `${label}: Play/Pause touch target must be reachable: ${JSON.stringify(result)}`);
      assert.equal(result.timelineHit, true, `${label}: seek touch target must be reachable: ${JSON.stringify(result)}`);
      assert.ok(result.controlHits.every(control=>control.hit), `${label}: every bottom action must have an unobstructed hit area: ${JSON.stringify(result)}`);
      assert.equal(result.bufferingDisplay,'none',`${label}: a ready player must not leak the loading indicator into the controls: ${JSON.stringify(result)}`);
      assert.ok(result.timeline.width > result.shell.width * .45, `${label}: timeline should use available width: ${JSON.stringify(result)}`);
      return result;
    };

    const portrait = await verifyLayout('portrait');
    assert.ok(Math.abs(portrait.shell.width/portrait.shell.height - 16/9) < .02, `embedded player aspect ratio should remain 16:9: ${JSON.stringify(portrait)}`);
    for (const selector of ['[data-rewind]', '[data-play]', '[data-forward]', '[data-volume]', '[data-settings]', '[data-subtitles]', '[data-fullscreen]']) {
      await page.locator(selector).click();
      assert.equal(await page.locator(selector).getAttribute('data-tapped'), 'yes', `${selector} should receive a portrait click`);
    }
    await page.setViewportSize({ width:873, height:393 });
    await page.evaluate(() => document.documentElement.classList.add('player-fullscreen-fallback'));
    const landscape = await verifyLayout('landscape');
    assert.ok(Math.abs(landscape.center.x+landscape.center.width/2-landscape.viewport.width/2) <= 2, `landscape controls should be horizontally centered: ${JSON.stringify(landscape)}`);
    assert.ok(landscape.timeline.y > landscape.viewport.height*.72, `landscape timeline should be anchored near the bottom: ${JSON.stringify(landscape)}`);
  } finally {
    await browser.close();
  }
});
