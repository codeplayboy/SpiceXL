# SpiceXL competitive upgrade audit

## Executive summary

SpiceXL is a vanilla JavaScript ES-module application packaged for Android with Capacitor, with a Node catalogue/API service and a separate Electron desktop target. Its core catalogue, cached route views, metadata caching, poster prefetch, server/subtitle player, local watchlist/history, playback progress, and basic episode navigation were already present. This pass improved direct play, episode resume/next-episode handling, and search pagination/persistence; the advanced search filter panel was subsequently removed at the user’s request, while live search, recent searches, results, and pagination remain.

This is a targeted implementation and code/device audit, not a claim that every external stream works or that production performance was fully measured. The updated debug APK was installed on a TECNO KI7 (1080×2460, 480 dpi), launched, and checked through Home and live Search. Browser-based mobile viewport checks and Android APK builds also completed.

## Architecture and capability comparison

| Capability | SpiceXL state | Assessment |
|---|---|---|
| Catalogue navigation and retained views | Existing bounded six-view cache; cached content and refresh paths | Implemented; do not rebuild |
| Poster loading | Lazy loading, prefetch, stable card sizes and cache-aware rendering | Implemented; some remote image failures remain provider/network-dependent; fallback improved in search |
| Search | Debounced live search and API pagination existed | Recent searches, clear-search, empty states, and incremental results remain; advanced filter panel removed on request |
| Movie details | Metadata, cast/recommendations/trailer affordances existed; primary action required “Check playback options” | Incomplete; now starts source discovery/playback directly and exposes Share where platform support exists |
| TV episodes | Season/episode selection and next episode existed; resume context was partial and autoplay preference absent | Incomplete; added persisted episode context, resume path, per-episode completion, and opt-in 8-second autoplay |
| Watchlist/history/progress | Local shelf and progress were present | Implemented; fixed a bug that treated any ended TV episode as a fully watched series |
| Playback sources/subtitles/fullscreen | Existing provider resolver and player controls | Implemented but provider-specific playback is not handset-verified in this run |
| Startup and lifecycle | Native intro, WebView gate/recovery, cache fallback, portrait/landscape hooks | Implemented; cold/warm/lifecycle behavior needs physical-device verification |
| Provider availability filter / reliable “recently added” sort | Search payload has no trustworthy per-title playable-provider or added-at metadata | Unsupported by current search data; deliberately not fabricated |

Public FrameXTV pages describe trending/popular/Top 10 discovery, genre browsing, trailers, watchlist, and an account-free browse experience. SpiceXL already has several comparable capabilities; this pass adds a more direct watch workflow without copying FrameXTV’s visual treatment. References: [FrameXTV home](https://framextv.org/) and [FrameXTV FAQ](https://framextv.org/faq/).

## Findings and changes

| Priority | Finding | Evidence / resolution |
|---|---|---|
| High | Search “Load more” never initiated the next page: the click handler set the busy flag before calling a loader that returned whenever busy was true. | Fixed in `app.js:746` and the search-more delegated handler near `app.js:873`; mobile viewport check appends 19 → 30 results. |
| High | A second per-video `timeupdate` handler wrote the entire shelf to localStorage on every media event, bypassing the 12-second persistence throttle and duplicating the delegated handler. | Removed the per-element `timeupdate` and `ended` handlers from `bind()`; central delegated handlers use throttled persistence and one completion path (`app.js:29`, `app.js:867-869`). |
| High | Ending a single TV episode could mark the entire series as watched. | `completePending` now excludes TV; TV completion stores episode-specific completion and invokes next-episode flow (`app.js:34`, `app.js:869`). |
| Medium | Search results needed recent-query handling and functional pagination. | Added bounded recent queries, clear-search, and incremental result loading; advanced filters were later removed on request to simplify Search (`search-discovery.js`, `app.js:467`, `app.js:873`). |
| Medium | The detail CTA added an unnecessary “check options” step despite source resolution being available. | Direct Watch/Resume action now begins playback discovery, preserving manual server choice (`app.js:133-134`, delegated detail action near `app.js:866`). |
| Medium | TV continuation did not persist episode context or provide an opt-in next episode timer. | Added episode context/resume, completed-episode state, and user-controlled autoplay-next behavior (`app.js:133`, `app.js:397-424`, `app.js:853`, `app.js:904`). |
| Medium | Failed poster requests in search left empty poster boxes. | Failed search artwork is replaced with a dimension-stable branded fallback (`app.js:467`, `styles.css:628-629`). |
| Open | Provider availability cannot be truthfully filtered in search because the metadata response does not prove that a title currently resolves to a playable source. | Not fabricated; users retain manual source resolution in playback. |
| Open | Playback success depends on each provider’s current URL, redirects, headers, codec, and availability. | The handset was connected for Home/Search checks, but no real stream was played during this verification; no universal playback claim made. |
| Open | Release build is not signed with a project-owned release key; no signing credentials/configuration were found. | Release APK is generated unsigned. A project-owned signing key is required for a distributable signed release. |

## Top five priorities

1. Obtain the project’s release signing configuration, then sign and install the release artifact.
2. Run cold/warm launch, Recents/background restoration, fullscreen/orientation, and broader touch QA against the final APK on the available Android handset.
3. Capture real provider request/response and media-event traces for representative working and failing titles; use provider-supported sources only.
4. Add repeatable Android frame/jank and memory profiling on the target device; no 60–90 FPS target can be claimed from browser tests or a build.
5. Consider splitting the 900+ line `app.js` only as a separately tested maintenance project; it is presently a risk to change wholesale, not a justification for a rewrite in this task.

## Quick wins completed

- Fixed search pagination initiation and verified appending a later page at a 390×844 viewport.
- Installed and opened the final debug build on TECNO KI7; confirmed the cold-launch intro transitions into populated Home and live Search returns results.
- Corrected the mobile search header overflow discovered during handset testing; hid its duplicate search icon while retaining watchlist/history actions.
- Removed the advanced search filter panel and explanatory copy on request; retained live results, recent queries, clear-search, and pagination.
- Removed redundant per-frame storage writes; playback persistence is throttled and shared.
- Preserved series-level watch state when only one episode ends.
- Added search filters, sorting, recent queries, pagination, and missing-art fallback.
- Changed details to initiate playback directly and added episode resume/autoplay preference.

## Looks suspicious but is currently intentional

- The six-entry view cache is bounded to avoid unbounded WebView DOM/memory growth while preserving recently visited screens.
- Search language/country filters appear only when the returned metadata actually contains multiple values; a provider-availability filter is omitted because the search API cannot substantiate it.
- The intro gate delays secondary Home request batches until the native intro completes, to protect video decode smoothness on mobile.

## Open questions

- Which provider/source limitations are acceptable when a server returns an embed page instead of direct MP4/HLS? These require actual provider-specific responses to classify.
- Is a project-owned Android release signing key available? Without it, the release artifact remains unsigned.
- Which Android device/build should be the performance baseline? The TECNO KI7 is available for subsequent profiling, but no frame or memory profile was captured in this pass.
