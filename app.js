import { ContentIdentityResolver, EpisodeIdentityResolver, MetadataNormalizationService, PlaybackDiagnostics, PlaybackSourceValidator, SourceFallbackManager, SourceProviderRegistry, StreamHealthMonitor } from './content-identity.js';
import { runtimeConfig } from './config.js?v=20261106-capacitor-api-routing';
import { ApiError, createScopedApiFetcher, EndpointHealthRegistry, ResilientApiClient } from './resilience.js?v=20261107-media-xhr-scope';
import { posterImageAttributes, resolvePosterUrl } from './poster-loading.js';
import { BoundedViewCache } from './view-cache.js';
import { PersistentContentCache, readHomeSnapshot, readHomeSnapshotIncludingStale, writeHomeSnapshot } from './content-cache.js';
import { PlayerMenuPortal } from './player-overlay.js';
import { preferredServerForSeries, readPlayerPreferences, rememberServerForSeries, subtitleDelayFor, subtitleSourceIdentity, subtitleTimingKey, updateSubtitleDelay, writePlayerPreferences } from './player-preferences.js';
import { PlaybackLoadGuard } from './playback-load-guard.js';
import { assessSubtitleCueCoverage, beginSourceRecovery, chooseAudioTrackIndex, hlsProbeIsDefinitivelyInvalid, inspectHlsMedia, mergeSubtitleTracks, orderPlaybackProviders, rankSourcesByOriginalLanguage, resolvePlaybackProviders, selectAudioSource, selectLanguageCompatibleFallback, selectPreferredPlaybackSource, shiftSubtitleCueRange, sourceAudioLanguageHints, sourceLanguageHints, sourceRouteCatalog, sourceSupportsLanguage, subtitlePayloadToVtt, subtitleRequestUrls } from './playback-discovery.js';
import { classifyCatalogueItem, hasCatalogueMetadata, isVerifiedLiveActionMovie, playbackApiType } from './catalogue-classification.js';
import { catalogueAppendCandidates, catalogueBatchRange, orderLiveCatalogue, sortContent } from './catalogue-pagination.js?v=20261106-visible-exclusion';
import { readRecentSearches, rememberSearch, removeRecentSearch } from './search-discovery.js';
import { classifyProviderScan, readProviderAvailability, writeProviderAvailability } from './provider-availability.js';
import { FAVORITE_GENRES, buildRecommendations, normalizeGenre, readFavoriteGenres, writeFavoriteGenres } from './personalized-recommendations.js';
import { isCompletedPlayback, latestUnfinishedPlayback, normalizeWatchShelf, saveWatchProgress, watchPositionKey } from './watch-progress.js';
import { featuredIndicatorIndices, featuredPreloadUrl, releaseDay, selectFeaturedReleases } from './featured-releases.js';
import { adjacentEpisode, episodeMatchesQuery, episodeNumber, episodeSeriesFacts, findSeasonEpisode, seasonEpisodes } from './episode-browser.js';
import { createDynamicFeatureController } from './dynamic-features.js';

const PROVIDER_META = { miner:['Miner XIX','4K multi-city','high'], headhunter:['Headhunter XXXI','VidLink relay','high'], valkyrie:['Valkyrie VI','4K multi-server','high'], hog_rider:['Hog Rider XI','4K direct','medium'], lavahound:['Lava Hound XII','fast HLS','high'], super_barbarian:['Super Barbarian XVI','direct HLS','high'] };
// Registered before the settings click handler so a manual route choice is
// captured even when the settings handler stops propagation.
document.addEventListener('click',event=>{if(event.target.closest('[data-server-select],[data-quality-source]'))manualSourceSelection=true;},true);
const fallback = [{id:'1400940',title:'Clayface',type:'movie',rating:'7.5',year:'2026',poster:'https://image.tmdb.org/t/p/w500/5jCpQnWPikggmQZoDp1eAi6BI6w.jpg',backdrop:'https://image.tmdb.org/t/p/w1280/uL4cIrNi2uaUnWIOQQ28EVnkETG.jpg',overview:'A fractured man returns from the edge of death with a new face, a new power, and a dangerous hunger for revenge.'},{id:'969681',title:'Spider-Man: Brand New Day',type:'movie',rating:'8.5',year:'2026',poster:'https://image.tmdb.org/t/p/w500/bjiS5ipwxb9JFy3XRRN4OAilSeX.jpg',backdrop:'https://image.tmdb.org/t/p/w1280/r08LxMJCbf1SiJIWeyH9aJmdqwC.jpg',overview:'A new chapter begins when Peter Parker faces a threat nobody can see.'},{id:'687163',title:'Project Hail Mary',type:'movie',rating:'8.6',year:'2026',poster:'https://image.tmdb.org/t/p/w500/iOb2fjXLbpJgyQXe46n1WtGCnaa.jpg',backdrop:'https://image.tmdb.org/t/p/w1280/8Tfys3mDZVp4tNoH2ktm06a0Tau.jpg',overview:'One astronaut. One impossible mission. One chance to save Earth.'}];
const KIDS_FALLBACK=[
  {id:'1241982',title:'Moana 2',type:'movie',rating:'7.0',year:'2024',poster:'https://image.tmdb.org/t/p/w500/aLVkiINlIeCkcZIzb7XHzPYgO6L.jpg'},
  {id:'920',title:'Cars',type:'movie',rating:'7.0',year:'2006',poster:'https://image.tmdb.org/t/p/w500/2Touk3m5gzsqr1VsvxypdyHY5ci.jpg'},
  {id:'49013',title:'Cars 2',type:'movie',rating:'6.0',year:'2011',poster:'https://image.tmdb.org/t/p/w500/okIz1HyxeVOMzYwwHUjH2pHi74I.jpg'},
  {id:'862',title:'Toy Story',type:'movie',rating:'8.0',year:'1995',poster:'https://image.tmdb.org/t/p/w500/uXDfjJbdP4ijW5hWSBrPrlKpxab.jpg'},
  {id:'10191',title:'How to Train Your Dragon',type:'movie',rating:'8.0',year:'2010',poster:'https://image.tmdb.org/t/p/w500/ygGmAO60t8GyqUo9xYeYxSZAR3b.jpg'}
];

const SHELF_KEY='spicexl:shelf';
const readShelf=()=>{try{return normalizeWatchShelf(JSON.parse(localStorage.getItem(SHELF_KEY))||{})}catch{return normalizeWatchShelf()}};
const writeShelf=()=>{try{localStorage.setItem(SHELF_KEY,JSON.stringify(state.shelf))}catch{};if(state.page==='home')injectResumeShelf();else if(state.page==='library')render();};
function playbackPositionKey(item=state.modal){const episode=activeEpisodeDetails();return watchPositionKey(item?.id,episode);}
function persistPlaybackPosition(video=document.querySelector('.watch-frame video'),force=false){if(!video||!state.modal?.id||!Number.isFinite(video.currentTime)||video.currentTime<=0)return;const now=Date.now();const key=playbackPositionKey();if(!force&&state.lastPositionSavedKey===key&&now-(state.lastPositionSavedAt||0)<12000)return;state.lastPositionSavedAt=now;state.lastPositionSavedKey=key;const episode=activeEpisodeDetails();const source=state.pendingSource||state.currentSource;state.shelf=saveWatchProgress(state.shelf,{titleId:state.modal.id,item:shelfItem(state.modal),episode,time:video.currentTime,duration:Number(video.duration)||0,updatedAt:now,server:sourcePreferenceKey(source),preferences:{playbackRate:video.playbackRate,qualityHeight:playbackPreferences.qualityHeight,subtitleLanguage:playbackPreferences.subtitleLanguage,audioLanguage:playbackPreferences.audioLanguage,aspectRatio:playbackPreferences.aspectRatio}});writeShelf();}
function seriesPreferenceKey(item=state.modal){return item?.id?`${String(item.type||'movie').toLowerCase()}:${String(item.id)}`:'';}
function rememberSourcePreference(source,{manual=false}={}){if(!state.modal?.id||!source)return;const key=playbackPositionKey();const value=sourcePreferenceKey(source);if(!key||!value)return;state.shelf.sourcePreferences={...(state.shelf.sourcePreferences||{}),[key]:value};if(manual){const next=rememberServerForSeries(playbackPreferences,seriesPreferenceKey(),value);Object.assign(playbackPreferences,next);writePlayerPreferences(window.localStorage,next);}writeShelf();}
function restoreStoredPlaybackPosition(item=state.modal){return state.shelf.playbackPosition?.[playbackPositionKey(item)]||null;}
const shelfHas=(bucket,id)=>state.shelf[bucket]?.some(x=>String(x.id)===String(id));
const shelfItem=(item)=>({id:item.id,type:item.type||'movie',title:item.title,poster:item.poster,backdrop:item.backdrop,year:item.year,rating:item.rating,overview:item.overview,genres:item.genres,category:item.category});
const addPending=(item)=>{if(!item?.id||shelfHas('pending',item.id)||shelfHas('watched',item.id))return;state.shelf.pending=[...(state.shelf.pending||[]),shelfItem(item)];writeShelf();};
const completePending=(item)=>{if(!item?.id||item.type==='tv')return;state.shelf.pending=(state.shelf.pending||[]).filter(x=>String(x.id)!==String(item.id));if(!shelfHas('watched',item.id))state.shelf.watched=[...(state.shelf.watched||[]),shelfItem(item)];state.shelf.progress={...(state.shelf.progress||{}),[item.id]:100};writeShelf();};
const removeShelfItem=(bucket,id)=>{if(!['pending','watched'].includes(bucket)||!id)return;state.shelf[bucket]=(state.shelf[bucket]||[]).filter(item=>String(item.id)!==String(id));const progress={...(state.shelf.progress||{})};const context={...(state.shelf.playbackContext||{})};delete progress[id];delete context[id];state.shelf.progress=progress;state.shelf.playbackContext=context;writeShelf();render();};
const KIDS_QUERIES=['Moana','Moana 2','Cars','Cars 2','Cars 3','Cars on the Road','Toy Story','Toy Story 2','Toy Story 3','Toy Story 4','Toy Story 5','Toy Story That Time Forgot','How to Train Your Dragon','How to Train Your Dragon 2','How to Train Your Dragon: The Hidden World','How to Train Your Dragon: Homecoming','Ben 10','Jackie Chan Adventures','Dragon Booster','Kung Fu Panda','Kung Fu Panda 2','Kung Fu Panda 3','Kung Fu Panda 4','The Incredibles','The Incredibles 2','Finding Nemo','Finding Dory','Lilo and Stitch','Zootopia','The Bad Guys','Elio','Dog Man','Wolfwalkers','The Red Turtle','Frozen','Frozen II','Encanto','Raya and the Last Dragon','Wish','Turning Red','Luca','Soul','Onward','Coco','Inside Out','Inside Out 2','Elemental','Lightyear','WALL-E','Up','Ratatouille','Monsters, Inc.','Monsters University','The Good Dinosaur','Brave','Big Hero 6','Wreck-It Ralph','Ralph Breaks the Internet','Tangled','The Princess and the Frog','Bolt','Meet the Robinsons','Chicken Little','The Emperor’s New Groove','Atlantis: The Lost Empire','Treasure Planet','Brother Bear','Shrek','Shrek 2','Shrek the Third','Shrek Forever After','Puss in Boots','Puss in Boots: The Last Wish','Madagascar','Madagascar: Escape 2 Africa','Madagascar 3: Europe’s Most Wanted','The Penguins of Madagascar','Despicable Me','Despicable Me 2','Despicable Me 3','Despicable Me 4','Minions','Minions: The Rise of Gru','Sing','Sing 2','The Secret Life of Pets','The Secret Life of Pets 2','Trolls','Trolls World Tour','Trolls Band Together','The Croods','The Croods: A New Age','Hotel Transylvania','Hotel Transylvania 2','Hotel Transylvania 3: Summer Vacation','Hotel Transylvania: Transformania'];
const KIDS_INITIAL_COUNT=50;
const KIDS_IDS=new Set(['277834','1241982','920','49013','260514','862','863','10193','301528','10191','82702','166428','638507','4686','46922','31109','6040','240','2826','9502','1011985','39898','49444','129959','140300','9806','260513','12','127380','2355','11544','269149','1084242','629542','302540','1175942','1022787','774370','508883','441130','337703']);
const WORLD_DRAMA_QUERIES=['Weak Hero Class 1','When Life Gives You Tangerines','The Glory','Moving','My Name','Hidden Love','The Untamed','Love Between Fairy and Devil','The Long Ballad','Kabhi Main Kabhi Tum','Parizaad','Humsafar','Ishq Murshid','Panchayat','Mirzapur','Kota Factory','Made in Heaven','The Tailor','The Protector','Another Self','Money Heist','Elite','First Love','Alice in Borderland','Girl from Nowhere','Who Killed Sara?'];
const KDRAMA_QUERIES=['Between Steps','Doctor X: Mafia in White','Take Charge of My Heart','100 Days of Deception','Make Me Tremble','Love in Disguise','Final Table','Weak Hero Class 1','When Life Gives You Tangerines','The Glory','Moving','My Name','Lovely Runner','Queen of Tears','A Shop for Killers','Marry My Husband','Alchemy of Souls','Crash Landing on You','Business Proposal','All of Us Are Dead','Squid Game','The Trauma Code: Heroes on Call','Reply 1988','Hospital Playlist','Extraordinary Attorney Woo','Signal','Kingdom','My Mister','Goblin','Guardian: The Lonely and Great God','Descendants of the Sun','Itaewon Class','Vincenzo','Hometown Cha-Cha-Cha','Mr. Sunshine','Sky Castle','Prison Playbook','The Good Bad Mother','Twenty-Five Twenty-One','Under the Queen’s Umbrella','Mr. Queen','Flower of Evil','Beyond Evil','D.P.','Sweet Home','The Silent Sea','My Liberation Notes','The Penthouse','Weightlifting Fairy Kim Bok-joo','True Beauty','Start-Up','Healer','Pinocchio','It’s Okay to Not Be Okay','Hotel Del Luna','Tale of the Nine Tailed','The Uncanny Counter','Our Beloved Summer','The Red Sleeve','The King’s Affection','Daily Dose of Sunshine','Gyeongseong Creature','Bloodhounds','The Worst of Evil','A Killer Paradox','Little Women','The Judge from Hell','The 8 Show','The Sound of Magic','Navillera','The Crowned Clown','Misaeng','Racket Boys','Because This Is My First Life','Fight for My Way','Strong Woman Do Bong-soon','W','While You Were Sleeping','Dr. Romantic','The K2','The World of the Married','Penthouse','The Tale of Nokdu','My Dearest','Lovely Runner','The Atypical Family','A Time Called You','The Trunk','When the Phone Rings','Study Group','Love Scout','Bon Appétit, Your Majesty','No Gain No Love','Twinkling Watermelon','The Devil Judge','Taxi Driver','The Fiery Priest','Bad and Crazy','The Uncanny Counter 2','Arthdal Chronicles','Pachinko','The Interest of Love','The Matchmakers','The Forbidden Marriage','The Secret Romantic Guesthouse','The Story of Park’s Marriage Contract','Flex X Cop','Doctor Slump','Welcome to Samdal-ri','Castaway Diva','Celebrity','Mask Girl','Little Women','The Bequeathed'];
const CDRAMA_QUERIES=['The Vanishing Beauty','Rising Justice','The Old Story of Yu Hong','Hidden Love','The Untamed','The Long Ballad','Love Between Fairy and Devil','When I Fly Towards You','Amidst a Snowstorm of Love','The Double','Blossoms in Adversity','The Prisoner of Beauty','Story of Kunning Palace','Love Like the Galaxy','The Story of Ming Lan','Joy of Life','Reset','The Knockout','Meet Yourself','The Legend of Shen Li','Nirvana in Fire','Eternal Love','The Story of Yanxi Palace','The Longest Promise','Love O2O','The Rise of Phoenixes','Go Ahead','The Romance of Tiger and Rose','Love and Redemption','Till the End of the Moon','Who Rules the World','Ashes of Love','The King’s Avatar','A Love So Beautiful','The Day of Becoming You','You Are My Glory','The Rational Life','Lost You Forever','The Princess Weiyoung','The Legend of Mi Yue','The Sword and the Brocade','The Rebel Princess','The Wolf','The Imperial Coroner','The Sleuth of Ming Dynasty','The Longest Day in Chang’an','Under the Skin','A Journey to Love','My Journey to You','Blossoms Shanghai','Love Me If You Dare','The Eternal Love','The Flame’s Daughter','The Legend of Fuyao','The Story of Xiaohua','The Bond','Nothing But You','Road Home','The Oath of Love','The Best of You in My Mind','Falling Into Your Smile','Put Your Head on My Shoulder','Go Go Squid!','The Love You Give Me','The Forbidden Flower','The Starry Love','Destined','The Blue Whisper','The Autumn Ballad','The Sword and the Brocade','The Legend of Anle','The Princess Royal','The Double','The Tale of Rose','As Beautiful as You','The White Olive Tree','The First Frost','Amidst a Snowstorm of Love','The Blossoming Love','The Legend of Zang Hai','The Prisoner of Beauty','The Story of Pearl Girl','The Princess and the Werewolf','Love You Seven Times','The Last Immortal','The Longest Promise','The Journey of Chong Zi','The Ingenious One','The Blood of Youth','The Young Blood','The Sleuth of the Ming Dynasty','The Bad Kids','The Long Night','The Victims’ Game','The Silent Truth','The Light in the Night','The Heart of Genius','The Knockout','The Hope','The Ideal City','The Glory of Youth','The Rebel','The Wind Blows From Longxi','The Advisors Alliance','The Qin Empire','The Story of Minglan','The Legend of Haolan','The Legend of Dugu','The King’s Woman','The Princess Weiyoung','The Legend of White Snake','The Legend of the Condor Heroes','Heavenly Sword and Dragon Slaying Saber','Handsome Siblings','The Romance of the Condor Heroes','The Return of the Condor Heroes','The Deer and the Cauldron','The Demi-Gods and Semi-Devils','The Smiling, Proud Wanderer','The Untamed','Word of Honor','Guardian','S.C.I. Mystery','The Sleuth of the Ming Dynasty','The Imperial Doctress','The Story of Xing Fu','Nothing Gold Can Stay','The Rebel Princess','The Longest Day in Chang’an','The Long Ballad','The Princess Agents','The Story of Yanxi Palace','Empresses in the Palace','Ruyi’s Royal Love in the Palace','The Story of Kunning Palace','The Legend of Shen Li','The Double','Blossoms in Adversity','The Prisoner of Beauty'];
const GLOBAL_COLLECTIONS={live:['Parasite','RRR','The Raid','Amélie','The Invisible Guest','The Handmaiden','Oldboy','Train to Busan','Decision to Leave','The Wailing','Drishyam','Andhadhun','Jawan','Kill','The Lunchbox','Incendies','City of God','Pan’s Labyrinth','The Lives of Others','A Separation']};
// The Home Anime shelf is a stable editorial selection. Recent Anime is a
// separate rail (`airing_anime`) and must never be replaced by this list.
const ANIME_BEST_QUERIES=[
  'One Piece','Naruto','Naruto Shippuden','Bleach','Dragon Ball Z','Attack on Titan','Demon Slayer','Jujutsu Kaisen','My Hero Academia','Hunter x Hunter','Fullmetal Alchemist: Brotherhood','JoJo\'s Bizarre Adventure','Black Clover','Gintama','Vinland Saga','Solo Leveling','Chainsaw Man','Tokyo Revengers','One Punch Man','Mob Psycho 100',
  'Death Note','Monster','Steins;Gate','Code Geass','Erased','The Promised Neverland','Parasyte','Odd Taxi','Classroom of the Elite','Psycho-Pass','Perfect Blue',
  'Frieren','Made in Abyss','Re:ZERO','Mushoku Tensei','Fate/Zero','Neon Genesis Evangelion','Cowboy Bebop','Pluto','86','Cyberpunk: Edgerunners','Land of the Lustrous','Delicious in Dungeon',
  'A Silent Voice','Your Name','Weathering with You','Spirited Away','Howl\'s Moving Castle','Princess Mononoke','Violet Evergarden','Your Lie in April','Horimiya','Kaguya-sama: Love Is War','The Apothecary Diaries','Rascal Does Not Dream of Bunny Girl Senpai',
  'Haikyu!!','Kuroko\'s Basketball','Slam Dunk','Initial D','Hajime no Ippo','Bocchi the Rock!','Samurai Champloo','Rurouni Kenshin','Dr. Stone','Spy x Family','Mashle','Ping Pong the Animation'
];
const ANIME_EDITORIAL_CACHE_KEY='spicexl:home-anime-editorial:v1';
const ANIME_EDITORIAL_REFRESH_MS=3*24*60*60*1000;
let animeEditorialRefreshTimer=0;
function readAnimeEditorialCache(){try{const value=JSON.parse(window.localStorage.getItem(ANIME_EDITORIAL_CACHE_KEY)||'null');if(!value||Date.now()-Number(value.updatedAt||0)>=ANIME_EDITORIAL_REFRESH_MS)return [];return Array.isArray(value.items)?value.items:[]}catch{return []}}
function writeAnimeEditorialCache(items){try{window.localStorage.setItem(ANIME_EDITORIAL_CACHE_KEY,JSON.stringify({updatedAt:Date.now(),items}))}catch{}}
function seededAnimeShuffle(items,seed){const result=[...items];let value=Number(seed)||1;for(let index=result.length-1;index>0;index--){value=(value*1664525+1013904223)>>>0;const swap=value%(index+1);[result[index],result[swap]]=[result[swap],result[index]]}return result}
const DISCOVERY_SEEDS={live:['action','thriller','crime','mystery','romance','adventure','horror','comedy','war','drama'],series:['series','drama','love','family','history','crime','mystery','school','medical','fantasy'],anime:['Naruto','Dragon Ball','Demon Slayer','One Piece','Attack on Titan','Jujutsu Kaisen','Bleach','Fate','Gundam','Pokémon'],kids:KIDS_QUERIES};
const nativePlatform=window.Capacitor?.getPlatform?.()||'web';
const nativeOrientationPlugin=window.Capacitor?.Plugins?.SpiceXLOrientation||window.Capacitor?.registerPlugin?.('SpiceXLOrientation');
const nativeOrientation=nativeOrientationPlugin||{setOrientation:async()=>{}};
const hasNativeOrientationBridge=Boolean(nativeOrientationPlugin)||nativePlatform==='android'||(/Android/i.test(navigator.userAgent)&&/wv|Version\/4\.0/i.test(navigator.userAgent));
const nativeStartup=window.Capacitor?.Plugins?.SpiceXLStartup||window.Capacitor?.registerPlugin?.('SpiceXLStartup');
// Startup preparation is intentionally foreground-owned. Persistent artwork,
// metadata, catalogue and user-state caches remain available for reuse, but no
// native worker or completion notification is part of the readiness path.
// Capacitor exposes its platform in native shells. The user-agent fallback
// keeps Android WebViews on the same touch-first layout if that bridge is late.
const isAndroid=nativePlatform==='android'||(/Android/i.test(navigator.userAgent)&&/wv|Version\/4\.0/i.test(navigator.userAgent));
const contentCache = new PersistentContentCache(window.localStorage);
const providerAvailability = readProviderAvailability(window.localStorage);
const providerCacheKey=item=>`${String(item?.type||'movie').toLowerCase()==='movie'?'movie':'tv'}:${String(item?.id||'')}`;
// Availability cache is for playback diagnostics only; it must never hide
// catalogue cards or prevent a 50-title rail from being filled.
const cachedTitleUnavailable=()=>false;
const withoutCachedUnavailable=items=>(Array.isArray(items)?items:[]).filter(item=>!cachedTitleUnavailable(item));
const providerChecksPending = new Set();
const providerChecksSeen = new Set();
const providerChecksQueue = [];
let providerChecksActive = 0;
const cachedHomeState = readHomeSnapshotIncludingStale(window.localStorage);
const cachedHome = cachedHomeState?.home || readHomeSnapshot(window.localStorage);
if(cachedHome){cachedHome.hero=cachedTitleUnavailable(cachedHome.hero)?fallback[0]:cachedHome.hero;cachedHome.rails=Object.fromEntries(Object.entries(cachedHome.rails||{}).map(([key,rail])=>[key,{...rail,results:withoutCachedUnavailable(rail.results)}]));if(cachedHomeState?.home)writeHomeSnapshot(window.localStorage,cachedHome);}
const offlineFallbackHome={hero:fallback[0],rails:{trending_movies:{results:fallback},popular_movies:{results:fallback},popular_tv:{results:[]},new_releases:{results:[]}}};
const initialHome=cachedHome||(isAndroid?offlineFallbackHome:null);
// Older persisted Home snapshots predate catalogue-arrival provenance. When
// such a snapshot is still fresh, treat its saved snapshot time as the first
// verified SpiceXL observation so New in the catalogue is not permanently
// empty after an upgrade. Live responses still replace this with their own
// first-observed timestamps.
if(initialHome?.rails?.new_releases?.results?.length&&cachedHomeState?.savedAt){
 const snapshotArrival=new Date(Number(cachedHomeState.savedAt)).toISOString();
 initialHome.rails.new_releases.results=initialHome.rails.new_releases.results.map(item=>catalogueAddedScore(item)?item:{...item,catalogue_added_at:snapshotArrival});
 if(cachedHomeState?.home)writeHomeSnapshot(window.localStorage,initialHome);
}
const HOME_CATEGORY_CACHE_KEY='spicexl:home-category-rails:v1';
function readHomeCategoryCache(){try{const value=JSON.parse(window.localStorage.getItem(HOME_CATEGORY_CACHE_KEY)||'null');if(!value||Date.now()-Number(value.savedAt)>7*24*60*60*1000)return null;return value.rails||null}catch{return null}}
function writeHomeCategoryCache(rails){const fields=['id','title','type','rating','year','release_date','first_air_date','last_air_date','added_at','poster','image','backdrop','overview','genres','original_language','original_title','origin_country','production_countries','number_of_seasons','number_of_episodes'];const compact=Object.fromEntries(['airing_anime','kdramas','cdramas'].map(key=>[key,(rails[key]?.results||[]).slice(0,homeRailLimit).map(item=>Object.fromEntries(fields.filter(field=>item[field]!==undefined).map(field=>[field,item[field]])))]));try{window.localStorage.setItem(HOME_CATEGORY_CACHE_KEY,JSON.stringify({savedAt:Date.now(),rails:compact}))}catch{}}
const cachedHomeCategories=readHomeCategoryCache();
let regionalDramaLastSync=0;
try{regionalDramaLastSync=Number(window.localStorage.getItem('spicexl:regional-drama-sync-at'))||0}catch{}
if(initialHome&&cachedHomeCategories)initialHome.rails={...initialHome.rails,...Object.fromEntries(Object.entries(cachedHomeCategories).map(([key,results])=>[key,{...(initialHome.rails?.[key]||{}),results:withoutCachedUnavailable(results)}]))};
const FEATURED_RELEASE_CACHE_KEY='spicexl:verified-featured-releases:v1';
const FEATURED_RELEASE_METADATA_KEY='spicexl:featured-release-metadata:v1';
const FEATURED_RELEASE_REFRESH_MS=10*60*1000;
function readFeaturedReleaseCache(){try{const cache=JSON.parse(window.localStorage.getItem(FEATURED_RELEASE_CACHE_KEY)||'null');return Array.isArray(cache?.items)?selectFeaturedReleases(cache.items,cache.items):[]}catch{return [];}}
function readFeaturedReleaseCacheTimestamp(){try{return Number(JSON.parse(window.localStorage.getItem(FEATURED_RELEASE_CACHE_KEY)||'null')?.updatedAt)||0}catch{return 0}}
const cachedCatalogueEntries = Object.fromEntries(['live','series','anime','kids'].map(mode=>[mode,contentCache.read(`catalogue:${mode}`)]));
// The `catalogue:kids` cache is written only from the dedicated animation+family
// feed. Older cache versions stripped this provenance field, so restore it at the
// cache boundary; otherwise valid persisted Kids posters are filtered out on cold
// launch and the app needlessly fetches a second page-window before showing 50.
const cachedCatalogues = Object.fromEntries(Object.entries(cachedCatalogueEntries).map(([mode,entry])=>[mode,mode==='kids'&&Array.isArray(entry?.value?.items)?{...entry.value,items:entry.value.items.map(item=>({...item,__familyFeedVerified:true}))}:entry?.value||null]));
for(const catalogue of Object.values(cachedCatalogues))if(catalogue)catalogue.items=withoutCachedUnavailable(catalogue.items);
const hasCachedCatalogue = mode=>Array.isArray(cachedCatalogues[mode]?.items)&&cachedCatalogues[mode].items.length>0;
const hasCompleteCachedCatalogue = mode=>hasCachedCatalogue(mode)&&(mode==='live'?cachedCatalogues.live.items.filter(isVerifiedLiveActionMovie).length>=KIDS_INITIAL_COUNT:cachedCatalogues[mode].items.length>=KIDS_INITIAL_COUNT||mode!=='kids'&&cachedCatalogues[mode].hasMore===false);
const state = { page:'home', home:initialHome, results:[], loading:true, query:'', searching:false, searchError:null, searchRequest:0, catalogue:'live', catalogueVisible:50, catalogueAppending:false, catalogueHydrating:false, catalogueInitialized:Object.fromEntries(['live','series','anime','kids'].map(mode=>[mode,hasCompleteCachedCatalogue(mode)])), cataloguePinned:Object.fromEntries(['live','series','anime','kids'].map(mode=>[mode,cachedCatalogues[mode]?.items||[]])), kids:cachedCatalogues.kids?.items||[], kidsDiscoveryPage:cachedCatalogues.kids?.discoveryPage||1, kidsTotalPages:cachedCatalogues.kids?.totalPages||Infinity, kidsFeedTotalPages:cachedCatalogues.kids?.kidsFeedTotalPages||{movie:Infinity,tv:Infinity}, kidsLoading:false, dramas:cachedCatalogues.series?.items||[], dramasLoading:false, kdramas:initialHome?.rails?.kdramas?.results||[], cdramas:initialHome?.rails?.cdramas?.results||[], regionalDramasLoading:false, animeBest:readAnimeEditorialCache(), animeBestLoading:false, extras:{live:[]}, extrasLoading:{live:false}, discovery:{live:[],series:[],anime:[],kids:[]}, discoveryLoading:{live:false,series:false,anime:false,kids:false}, discoveryPage:{live:1,series:1,anime:1,kids:1}, catalogueFeedPage:{live:cachedCatalogues.live?.feedPage||1,series:cachedCatalogues.series?.feedPage||1,anime:cachedCatalogues.anime?.feedPage||1,kids:cachedCatalogues.kids?.feedPage||1}, catalogueFeedTotalPages:{live:cachedCatalogues.live?.catalogueFeedTotalPages||Infinity,series:cachedCatalogues.series?.catalogueFeedTotalPages||Infinity,anime:cachedCatalogues.anime?.catalogueFeedTotalPages||Infinity,kids:cachedCatalogues.kids?.catalogueFeedTotalPages||Infinity}, discoveryHasMore:{live:cachedCatalogues.live?.hasMore??true,series:cachedCatalogues.series?.hasMore??true,anime:cachedCatalogues.anime?.hasMore??true,kids:cachedCatalogues.kids?.hasMore??true}, modal:null, detailLoading:false, detailOrigin:null, detailStack:[], detailOriginControl:null, detailCloseAt:0, providers:[], sources:[], sourceDiagnostics:[], sourceFailures:new Set(), sourceRecoveryAttempts:new Set(), subtitles:[], providerSubtitles:[], sourceBusy:false, currentSource:null, preferredEpisodeSourceKey:'', pendingSource:null, playbackStatus:'idle', playbackError:null, selectedLanguage:'off', selectedSeason:1, selectedEpisode:1, episodeLoading:false, pendingPlayback:null, handoffPlaybackSnapshot:null, handoffPlaybackKey:null, requestedQualityLevel:-1, appliedQualityLevel:-1, toast:null, shelf:readShelf(), libraryMode:'list', libraryTab:'watchlist', scrollPositions:{} };

state.searchPage=1;state.searchTotalPages=1;state.searchVisible=24;state.searchLoadingMore=false;state.recentSearches=readRecentSearches(window.localStorage);state.lastPositionSavedAt=0;try{state.autoplayNext=window.localStorage.getItem('spicexl:autoplay-next-v1')==='true'}catch{state.autoplayNext=false}
state.featuredReleases=readFeaturedReleaseCache();state.featuredReleaseIndex=0;state.featuredReleasesUpdatedAt=readFeaturedReleaseCacheTimestamp();
state.favoriteGenres=readFavoriteGenres(window.localStorage);
// Dynamic product features share the same immutable catalogue, playback and
// shelf state as the core application. They never publish a partial catalogue
// into the active view and deliberately leave the existing Next Episode path
// untouched.
const dynamicFeatures=createDynamicFeatureController({
 getState:()=>state,
 getHome:()=>state.home,
 getShelf:()=>state.shelf,
 getPlayerPreferences:()=>({...playbackPreferences,subtitle:{...playbackPreferences.subtitle},serverBySeries:{...playbackPreferences.serverBySeries}}),
 applyPlayerPreferences:next=>{const saved=writePlayerPreferences(window.localStorage,next||{});Object.assign(playbackPreferences,saved);},
 saveShelf:next=>{state.shelf=next;writeShelf();},
 refreshReleases:async options=>{await refreshFeaturedReleases(options);return {items:[...(state.featuredReleases||[]),...allHomeItems(state.home)]};},
 recoverPlayback:async({reason,preserveTime=0}={})=>{
  if(state.page!=='watch'||state.sourceBusy||state.sources.length<2)return false;
  const currentIndex=state.sources.indexOf(state.currentSource);
  const next=state.sources.findIndex((source,index)=>index!==currentIndex&&!state.sourceFailures.has(sourceKey(source)));
  if(next<0)return false;
  const video=document.querySelector('.watch-frame video');
  if(video)state.handoffPlaybackSnapshot={time:preserveTime,paused:false,muted:video.muted,volume:video.volume,rate:video.playbackRate};
  selectPlaybackSource(next);
  return true;
 },
 onSyncImport:async payload=>{
  const incoming=payload?.shelf;
  if(!incoming||typeof incoming!=='object')return;
  state.shelf={...state.shelf,...incoming,watchlist:Array.isArray(incoming.watchlist)?incoming.watchlist:state.shelf.watchlist,favorites:Array.isArray(incoming.favorites)?incoming.favorites:state.shelf.favorites,pending:Array.isArray(incoming.pending)?incoming.pending:state.shelf.pending,watched:Array.isArray(incoming.watched)?incoming.watched:state.shelf.watched};
  if(payload.scrollPositions&&typeof payload.scrollPositions==='object')state.scrollPositions={...state.scrollPositions,...payload.scrollPositions};
  if(payload.playerPreferences&&typeof payload.playerPreferences==='object'){
   const saved=writePlayerPreferences(window.localStorage,payload.playerPreferences);
   Object.assign(playbackPreferences,saved);
  }
  writeShelf();
  if(state.page!=='watch')render();
 }
});
const providerTitleKey=providerCacheKey;
// Playback health is not catalogue membership. Keep unavailable titles
// visible with their metadata and let the player expose recovery actions.
function isProviderless(){return false;}
function removeProviderlessTitle(key){
 const matches=item=>providerTitleKey(item)!==key;
 if(state.home){const rails=Object.fromEntries(Object.entries(state.home.rails||{}).map(([name,rail])=>[name,{...rail,results:(rail.results||[]).filter(matches)}]));const nextHero=matches(state.home.hero)?state.home.hero:[...Object.values(rails).flatMap(rail=>rail.results)].find(item=>item.type==='movie')||fallback.find(matches)||fallback[0];state.home={...state.home,hero:nextHero,rails};writeHomeSnapshot(window.localStorage,state.home);}
 state.results=state.results.filter(matches);state.kids=state.kids.filter(matches);state.dramas=state.dramas.filter(matches);state.kdramas=state.kdramas.filter(matches);state.cdramas=state.cdramas.filter(matches);state.animeBest=state.animeBest.filter(matches);state.extras.live=state.extras.live.filter(matches);
 const titleId=key.slice(key.indexOf(':')+1);for(const bucket of ['watchlist','favorites','pending','watched'])state.shelf[bucket]=(state.shelf[bucket]||[]).filter(matches);for(const field of ['progress','playbackContext']){if(state.shelf[field]?.[titleId]!==undefined){const next={...state.shelf[field]};delete next[titleId];state.shelf[field]=next;}}if(state.shelf.playbackPosition){state.shelf.playbackPosition=Object.fromEntries(Object.entries(state.shelf.playbackPosition).filter(([positionKey])=>positionKey!==titleId&&!positionKey.startsWith(`${titleId}:s`)));}writeShelf();
 for(const mode of ['live','series','anime','kids']){state.discovery[mode]=state.discovery[mode].filter(matches);state.cataloguePinned[mode]=state.cataloguePinned[mode].filter(matches);persistCatalogueSnapshot(mode);}
 if(state.modal&&providerTitleKey(state.modal)===key&&state.page==='detail'){state.page=state.returnPage||'home';state.modal=null;state.sources=[];}
 // A provider verdict invalidates one title, not the prepared navigation
 // architecture. Clearing every retained DOM view here discarded Home after
 // the user moved through Movies/TV and forced a cold reconstruction on return.
 // Keep the stable snapshots and let the active view reconcile the affected
 // record on the next render.
 if(activeViewKey)state.scrollPositions[activeViewKey]=window.scrollY;
 if(state.page!=='watch')requestAnimationFrame(()=>render());
}
async function resolveProviderAvailability(item){
 const key=providerTitleKey(item);if(!item?.id||providerAvailability.has(key))return;
 let primary;try{const params=new URLSearchParams({type:key.split(':')[0],id:String(item.id)});if(key.startsWith('tv:')){params.set('season','1');params.set('episode','1');}primary=await apiClient.request(`/api/stream?${params}`,{priority:-20,timeoutMs:6500,totalTimeoutMs:9000});}catch{return;}
 const alternates=[...new Set((Array.isArray(primary?.alternates)?primary.alternates:[]).filter(provider=>typeof provider==='string'&&/^[a-z0-9_-]{1,48}$/i.test(provider)))].slice(0,8);
 const results=await Promise.allSettled(alternates.map(async provider=>{const params=new URLSearchParams({type:key.split(':')[0],id:String(item.id),provider});if(key.startsWith('tv:')){params.set('season','1');params.set('episode','1');}return apiClient.request(`/api/stream?${params}`,{priority:-20,timeoutMs:6500,totalTimeoutMs:9000});}));
 const verdict=classifyProviderScan(primary,results.map(result=>result.status==='fulfilled'?result.value:{failed:true}));if(verdict==='unknown')return;
 writeProviderAvailability(window.localStorage,providerAvailability,key,verdict);
 if(verdict==='unavailable')removeProviderlessTitle(key);
}
function queueProviderAvailability(item){const key=providerTitleKey(item);if(!item?.id||providerAvailability.has(key)||providerChecksPending.has(key)||providerChecksSeen.has(key))return;providerChecksSeen.add(key);providerChecksPending.add(key);providerChecksQueue.push(item);void drainProviderAvailabilityQueue();}
async function drainProviderAvailabilityQueue(){if(providerChecksActive>=1)return;const item=providerChecksQueue.shift();if(!item)return;providerChecksActive+=1;try{await resolveProviderAvailability(item);}catch{/* An incomplete scan is unknown; keep the item visible and let a later session retry. */}finally{providerChecksPending.delete(providerTitleKey(item));providerChecksActive-=1;if(providerChecksQueue.length)queueMicrotask(drainProviderAvailabilityQueue);}}
// A previous app version could persist a partial Kids page as exhausted. Never
// trust that flag to suppress the required first-50 hydration on a later launch.
if((cachedCatalogues.kids?.items?.length||0)<KIDS_INITIAL_COUNT){state.catalogueInitialized.kids=false;if(cachedCatalogues.kids?.hasMore===false){state.discoveryHasMore.kids=true;state.kidsDiscoveryPage=1;state.kidsTotalPages=Infinity;state.kidsFeedTotalPages={movie:Infinity,tv:Infinity};}}
// Older snapshots can contain 50 raw movie rows but fewer than 50 verified live-action titles.
// Re-open discovery when their stale exhausted flag would otherwise suppress backfill.
if((cachedCatalogues.live?.items||[]).filter(isVerifiedLiveActionMovie).length<KIDS_INITIAL_COUNT){state.catalogueInitialized.live=false;if(cachedCatalogues.live?.hasMore===false){state.discoveryHasMore.live=true;state.catalogueFeedPage.live=1;state.catalogueFeedTotalPages.live=Infinity;}}
state.catalogueAppendingMode=null;
state.catalogueVisibleByMode={live:50,series:50,anime:50,kids:50};
let searchTimer;
let searchController=null;
let renderedSearchContentKey='';
function pauseSearch(){clearTimeout(searchTimer);searchTimer=0;searchController?.abort();searchController=null;if(state.page==='search'&&state.searching)state.searchRequest+=1;}
let homeLastLoadedAt=0;
let homeLoadPending=false;
let homeRefreshPending=false;
let featuredRefreshPromise=null;
let featuredRefreshPending=false;
const featuredImagePreloads=new Map();
let homeRailsLoading=false;
let airingAnimeLoading=false;
let homeHasLiveFeed=Boolean(cachedHome);
let homeWarmupReady=false;
let homeWarmupPromise=null;
let activeHomeSnapshotLocked=false;
let arcadeLoadingRoot=null;
let arcadeLoadingTimeline=null;
let arcadeProgressTween=null;
let arcadeLoadingContext=null;
let arcadeLoadingHasEntered=false;
let arcadeGlitchTimelines=[];
const startupWarmup={required:new Set(),status:new Map(),diagnostics:new Map(),startedAt:0,stage:'startup',stageCompleted:0,stageExpected:0,maxProgress:0};
const networkHealth={samples:[],slow:false,shownAt:0,lastHealthyAt:0,hideTimer:0,visibleUntil:0,cooldownUntil:0};
let networkWarningTimeline=null;
function networkIsConstrained(){const connection=typeof navigator!=='undefined'?(navigator.connection||navigator.mozConnection||navigator.webkitConnection):null;const type=String(connection?.effectiveType||'').toLowerCase();return type==='slow-2g'||type==='2g'||Number(connection?.rtt)>700||Number(connection?.downlink)>0&&Number(connection.downlink)<1.2;}
function syncSlowNetworkIndicator(){const root=document.querySelector('.arcade-loading');if(!root)return;let indicator=root.querySelector('[data-network-warning]');if(networkHealth.slow){if(indicator)return;root.insertAdjacentHTML('beforeend','<aside class="arcade-network-warning" data-network-warning role="status" aria-live="polite"><span class="arcade-network-bolt" aria-hidden="true">ϟ</span><span class="arcade-electric-arcs" aria-hidden="true"><i></i><i></i><i></i></span><span><b>SLOW CONNECTION DETECTED</b><small>Preparing your experience. Some discoveries may take longer.</small></span></aside>');indicator=root.querySelector('[data-network-warning]');const gsap=window.gsap;const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;if(gsap&&!reduced&&indicator){networkWarningTimeline?.kill();networkWarningTimeline=gsap.timeline({repeat:-1,repeatDelay:.9});networkWarningTimeline.fromTo(indicator.querySelectorAll('.arcade-electric-arcs i'),{autoAlpha:.18,scaleX:.45,transformOrigin:'left center'},{autoAlpha:1,scaleX:1,duration:.08,stagger:.045,ease:'steps(2)',yoyo:true,repeat:1}).to(indicator.querySelector('.arcade-network-bolt'),{x:2,filter:'drop-shadow(3px 0 #ff3554) drop-shadow(-3px 0 #55ddff)',duration:.045,ease:'steps(2)',yoyo:true,repeat:3},0).to(indicator.querySelector('.arcade-network-bolt'),{x:0,filter:'none',duration:.12,ease:'power2.out'}); }return;}if(!indicator)return;networkWarningTimeline?.kill();networkWarningTimeline=null;indicator.classList.add('is-dismissing');window.setTimeout(()=>indicator.isConnected&&indicator.remove(),260);}
function setSlowNetworkWarning(slow){if(slow){const now=Date.now();if(networkHealth.slow||now<networkHealth.cooldownUntil)return;networkHealth.slow=true;networkHealth.shownAt=now;networkHealth.visibleUntil=now+6000;clearTimeout(networkHealth.hideTimer);syncSlowNetworkIndicator();networkHealth.hideTimer=window.setTimeout(()=>{networkHealth.cooldownUntil=Date.now()+10000;setSlowNetworkWarning(false);},6000);return;}if(!networkHealth.slow)return;networkHealth.slow=false;networkHealth.lastHealthyAt=Date.now();syncSlowNetworkIndicator();}
function noteNetworkSample(duration,ok=true){const sample={duration:Number(duration)||0,ok,at:Date.now()};networkHealth.samples=[...networkHealth.samples.filter(item=>sample.at-item.at<12000),sample];const slowSamples=networkHealth.samples.filter(item=>!item.ok||item.duration>1200);if(slowSamples.length>=2||networkIsConstrained())setSlowNetworkWarning(true);}
window.addEventListener('offline',()=>setSlowNetworkWarning(true));
window.addEventListener('online',()=>{networkHealth.lastHealthyAt=Date.now();});
let lastForegroundInputAt=Date.now();
let startupPreparationActive=false;
function noteForegroundInput(){lastForegroundInputAt=Date.now();}
function scheduleIdleWork(callback){const schedule=()=>{const run=deadline=>{if(Date.now()-lastForegroundInputAt<700){setTimeout(schedule,250);return;}callback(deadline);};if(typeof window.requestIdleCallback==='function')window.requestIdleCallback(run);else setTimeout(()=>run({timeRemaining:()=>8}),200);};schedule();}
async function waitForHomeIdle(){while((!startupPreparationActive&&(document.visibilityState!=='visible'||state.page!=='home'))||Date.now()-lastForegroundInputAt<700)await new Promise(resolve=>setTimeout(resolve,200));}
async function waitForForegroundIdle(){while(document.visibilityState!=='visible'||Date.now()-lastForegroundInputAt<700)await new Promise(resolve=>setTimeout(resolve,200));}
function resetSearch(){clearTimeout(searchTimer);searchController?.abort();searchController=null;state.searchRequest+=1;state.query='';state.results=[];state.searchResultsQuery='';state.searching=false;}
const metadataNormalizer = new MetadataNormalizationService();
const identityResolver = new ContentIdentityResolver(metadataNormalizer);
const episodeResolver = new EpisodeIdentityResolver();
const playbackSourceValidator = new PlaybackSourceValidator(identityResolver, episodeResolver);
const sourceProviderRegistry = new SourceProviderRegistry();
const streamHealthMonitor = new StreamHealthMonitor();
const sourceFallbackManager = new SourceFallbackManager();
const playbackDiagnostics = new PlaybackDiagnostics();
const apiHealth = new EndpointHealthRegistry({cooldownMs:runtimeConfig.healthCooldownMs});
const apiFetch=createScopedApiFetcher({nativePlatform,apiBases:runtimeConfig.apiBases,nativeRequest:typeof window.Capacitor?.nativePromise==='function'?options=>window.Capacitor.nativePromise('CapacitorHttp','request',options):null});
// Keep foreground navigation responsive on Android. Home enrichment is deliberately
// opportunistic; allowing it to occupy the same large request pool as a catalogue
// tap makes WebView navigation wait behind dozens of metadata requests.
const apiClient = new ResilientApiClient({endpoints:runtimeConfig.apiBases,timeoutMs:runtimeConfig.requestTimeoutMs,health:apiHealth,maxConcurrentRequests:isAndroid?8:24,fetcher:apiFetch});
const posterAttributes = posterImageAttributes();
let startupIntroPending=isAndroid&&Boolean(nativeStartup?.waitForIntroComplete);
let startupRenderDeferred=false;
function finishStartupRenderGate(){
 if(!startupIntroPending)return;
 startupIntroPending=false;
 if(startupRenderDeferred||state.page==='home'){
  startupRenderDeferred=false;
  // A fresh process must still show the real WebView loading surface after
  // the intro, even when native data readiness is already satisfied. The
  // verification below is asynchronous and does not redownload valid data.
  render();
  if(state.home)void preloadPosters(unique([state.home.hero,...allHomeItems(state.home)]).filter(hasArtwork),12,3);
 }
}
const useLocalImageProxy=nativePlatform==='web'&&/^https?:$/i.test(location.protocol)&&/^(localhost|127\.0\.0\.1)$/i.test(location.hostname);
let hlsInstance=null;
let dashInstance=null;
let transportStreamSession=null;
let audioTrackManuallySelected=false;
const app = document.querySelector('#app');
const playerMenuPortal = new PlayerMenuPortal(document);
const playbackLoadGuard = new PlaybackLoadGuard();
let playbackMediaEvents = null;
let playbackAttemptId = 0;
let playerUserSeekUntil = 0;
let playbackRestorePending = false;
let playbackFailureHandled = 0;
let sourceScanController = null;
let sourceScanSequence = 0;
let manualSourceSelection = false;
let manualSourceSelectionPending = false;
// Keep all five primary sections plus search/library transitions warm.  The
// cache stores detached DOM trees, not active render loops, so the larger
// bound preserves prepared views without keeping background work alive.
const viewCache = new BoundedViewCache(8);
// Home is the published catalogue surface, not a disposable route template.
// Keep one detached DOM snapshot outside the bounded route cache so a trip
// through Movies/TV/Anime/Kids cannot evict or reconstruct the prepared rails.
let preparedHomeView=null;
let preparedHomeSignature='home:v1';
let startupArtworkUnderlay=false;
const catalogueMetadataCache = new Map();
const catalogueMetadataInflight = new Map();
let activeViewKey='';
let detailOpenedFromPage=null;
let suppressPostDetailClickUntil=0;
// Register before navigation handlers. Android WebView can dispatch the
// synthetic click after the X has already replaced the details DOM; consuming
// it here prevents the same coordinate from activating History or another
// underlying control.
document.addEventListener('click',event=>{
  if(performance.now()>=suppressPostDetailClickUntil)return;
  suppressPostDetailClickUntil=0;
  event.preventDefault();
  event.stopImmediatePropagation();
},true);
let detailOpenedFromCatalogue=null;
let scrollPositionFrame=0;
let catalogueScrollIdleTimer;
let catalogueRenderPending=false;
let detailRequest=0;
const trackedPosterImages=new WeakSet();
document.documentElement.classList.toggle('is-android',isAndroid);
function settlePosterFrames(){document.querySelectorAll('.poster:not(.is-ready):not(.is-fallback) img').forEach(image=>{const poster=image.closest('.poster');if(!poster)return;if(image.complete){if(image.naturalWidth)poster.classList.add('is-ready');return;}if(trackedPosterImages.has(image))return;trackedPosterImages.add(image);image.addEventListener('load',()=>poster.classList.add('is-ready'),{once:true});});queueMicrotask(prefetchPosterHorizon);}
let posterPrefetchObserver;
const warmedPosterUrls=new Set();
const decodedPosterUrls=new Set();
const failedPosterUrls=new Set();
const posterWarmStats={expected:0,completed:0,succeeded:0,failed:0,decoded:0,requests:0};
const posterWarmInflight=new Map();
const posterWarmQueue=new Map();
let posterWarmWorkers=0;
let posterScrollFrame=0;
let posterScrollLastY=0;
let posterScrollLastAt=0;
let posterScrollVelocity=0;
let posterScrollDirection=1;
let posterScrollLastPrefetchAt=0;
let posterRailGeometrySnapshot=null;
let posterRailGeometryKey='';
let posterRailGeometryObserver=null;
const posterPrefetchRailSelector='.catalogue-grid,.rail,.detail-related-rail';
function invalidatePosterRailGeometry(){posterRailGeometrySnapshot=null;posterRailGeometryKey='';}
function observePosterRailGeometry(rails){
 if(typeof ResizeObserver!=='function')return;
 posterRailGeometryObserver ||= new ResizeObserver(invalidatePosterRailGeometry);
 rails.forEach(rail=>{if(rail.dataset.posterGeometryObserved==='true')return;rail.dataset.posterGeometryObserved='true';posterRailGeometryObserver.observe(rail);});
}
function posterRailGeometry(){
 const rails=[...document.querySelectorAll(posterPrefetchRailSelector)];
 observePosterRailGeometry(rails);
 const key=`${innerWidth}x${innerHeight}:${rails.length}:${rails.map(rail=>{const cards=rail.children;return `${cards.length}:${cards[0]?.dataset?.open||''}:${cards[cards.length-1]?.dataset?.open||''}`;}).join('|')}`;
 if(posterRailGeometrySnapshot&&posterRailGeometryKey===key)return posterRailGeometrySnapshot;
 const pageX=window.scrollX,pageY=window.scrollY;
 const entries=rails.map(rail=>{
  const railRect=rail.getBoundingClientRect();
  const cards=[...rail.querySelectorAll(':scope > .card')].map(card=>{
   const rect=card.getBoundingClientRect();
   return {card,left:rect.left+pageX,right:rect.right+pageX,top:rect.top+pageY,bottom:rect.bottom+pageY};
  });
    return {rail,top:railRect.top+pageY,bottom:railRect.bottom+pageY,scrollLeft:rail.scrollLeft,cards,cardNodes:cards.map(candidate=>candidate.card)};
 });
 posterRailGeometryKey=key;posterRailGeometrySnapshot=entries;return entries;
}
window.addEventListener('resize',invalidatePosterRailGeometry,{passive:true});
const posterWarmConcurrency=()=>isAndroid?3:6;
function warmPosterUrl(url,{decode=true}={}){const source=String(url||'').trim();if(!source)return Promise.resolve(false);if(warmedPosterUrls.has(source)&&(!decode||decodedPosterUrls.has(source)))return posterWarmInflight.get(source)||Promise.resolve(true);const existing=posterWarmInflight.get(source);if(existing)return existing;const image=new Image();const started=performance.now();let settled=false;const sample=ok=>{if(settled)return;settled=true;noteNetworkSample(performance.now()-started,ok);};posterWarmStats.requests+=1;const loaded=new Promise(resolve=>{image.onload=()=>{sample(true);resolve(true);};image.onerror=()=>{sample(false);resolve(false);};});image.decoding='async';image.fetchPriority='low';image.src=source;const pending=(decode&&typeof image.decode==='function'?Promise.resolve(image.decode()).then(()=>true,()=>loaded):loaded).then(ok=>{const valid=Boolean(ok);if(valid){warmedPosterUrls.add(source);failedPosterUrls.delete(source);posterWarmStats.succeeded+=1;if(decode){decodedPosterUrls.add(source);posterWarmStats.decoded+=1;}}else{failedPosterUrls.add(source);posterWarmStats.failed+=1;}posterWarmStats.completed+=1;sample(valid);return valid;}).catch(()=>{failedPosterUrls.add(source);posterWarmStats.failed+=1;posterWarmStats.completed+=1;return false;}).finally(()=>{posterWarmInflight.delete(source);});posterWarmInflight.set(source,pending);return pending;}
function queuePosterWarm(url,{priority=0,decode=false}={}){const source=String(url||'').trim();if(!source)return Promise.resolve();if(warmedPosterUrls.has(source)&&(!decode||decodedPosterUrls.has(source)))return Promise.resolve();const existing=posterWarmQueue.get(source);if(existing){existing.priority=Math.max(existing.priority,priority);existing.decode=existing.decode||decode;return existing.promise;}let resolveEntry;const promise=new Promise(resolve=>{resolveEntry=resolve;});posterWarmQueue.set(source,{source,priority,decode,resolve:resolveEntry,promise,sequence:performance.now()});pumpPosterWarmQueue();return promise;}
function pumpPosterWarmQueue(){while(posterWarmWorkers<posterWarmConcurrency()&&posterWarmQueue.size){let entry=null;for(const candidate of posterWarmQueue.values()){if(!entry||candidate.priority>entry.priority||candidate.priority===entry.priority&&candidate.sequence<entry.sequence)entry=candidate;}if(!entry)break;posterWarmQueue.delete(entry.source);posterWarmWorkers+=1;warmPosterUrl(entry.source,{decode:entry.decode}).then(result=>entry.resolve(result),()=>entry.resolve(false)).finally(()=>{posterWarmWorkers-=1;pumpPosterWarmQueue();});}}
function scheduleAdaptivePosterPrefetch(){
 if(posterScrollFrame||!['home','movies'].includes(state.page))return;
 posterScrollFrame=requestAnimationFrame(()=>{
  posterScrollFrame=0;
  const now=performance.now(),y=window.scrollY;
  if(!posterScrollLastAt){posterScrollLastAt=now;posterScrollLastY=y;return;}
  const elapsed=Math.max(16,now-posterScrollLastAt),delta=y-posterScrollLastY;
  posterScrollVelocity=Math.abs(delta)/elapsed;
  posterScrollDirection=delta>=0?1:-1;
  posterScrollLastAt=now;posterScrollLastY=y;
  // Prefetching is intentionally decoupled from the compositor's scroll
  // cadence. The previous path performed six hit-tests and a full rail scan
  // on every frame, competing with WebView during fast gestures.
  if(now-posterScrollLastPrefetchAt<80)return;
  posterScrollLastPrefetchAt=now;
  const lookAhead=Math.min(36,Math.max(12,Math.round(12+posterScrollVelocity*18)));
  const points=[Math.round(innerHeight*.68),Math.round(innerHeight*.9)],seen=new Set();
  const geometry=posterRailGeometry(),pageX=window.scrollX,pageY=window.scrollY,centerX=pageX+innerWidth*.5;
  for(const point of points){
   const pointY=pageY+point;
   const entry=geometry.find(candidate=>pointY>=candidate.top&&pointY<=candidate.bottom);
   if(!entry||seen.has(entry.rail))continue;
   seen.add(entry.rail);
   const horizontalDelta=entry.rail.scrollLeft-entry.scrollLeft;
   const cardEntry=entry.cards.find(candidate=>{const left=candidate.left-horizontalDelta,right=candidate.right-horizontalDelta;return centerX>=left&&centerX<=right&&pointY>=candidate.top&&pointY<=candidate.bottom;});
   if(!cardEntry)continue;
   const cards=entry.cardNodes,index=cards.indexOf(cardEntry.card);if(index<0)continue;
   const start=posterScrollDirection>0?index+1:Math.max(0,index-lookAhead);
   const end=posterScrollDirection>0?Math.min(cards.length,index+1+lookAhead):index;
   const upcoming=posterScrollDirection>0?cards.slice(start,end):cards.slice(start,index).reverse();
   upcoming.forEach((node,offset)=>queuePosterWarm(node.querySelector('img')?.currentSrc||node.querySelector('img')?.src,{priority:100-offset,decode:offset<4}));
  }
 });
}
function prefetchPosterHorizon(){
 invalidatePosterRailGeometry();
 posterPrefetchObserver?.disconnect();
 if(typeof IntersectionObserver!=='function')return;
 const sentinels=[];
 for(const rail of document.querySelectorAll('.catalogue-grid,.rail,.detail-related-rail')){
  const cards=[...rail.querySelectorAll(':scope > .card')];
  // One target per twelve-card block keeps the observer small while retaining
  // the same decode-ahead horizon for vertical and horizontal browsing.
  for(let index=0;index<cards.length;index+=12)sentinels.push({node:cards[index],cards,index});
 }
 if(!sentinels.length)return;
 posterPrefetchObserver=new IntersectionObserver(entries=>{for(const entry of entries){if(!entry.isIntersecting)continue;const target=sentinels.find(item=>item.node===entry.target);if(!target)continue;target.cards.slice(target.index,target.index+12).forEach((card,index)=>queuePosterWarm(card.querySelector('img')?.currentSrc||card.querySelector('img')?.src,{priority:40-index,decode:index<3}));posterPrefetchObserver.unobserve(entry.target);}}, {rootMargin:'700px 0px'});
 sentinels.forEach(({node})=>posterPrefetchObserver.observe(node));
}
function updateAmbientBackdrop(){const mode=state.catalogue||'live';const catalogue=mode==='anime'?state.animeBest:mode==='kids'?state.kids:mode==='series'?state.dramas:state.extras.live;const item=state.page==='home'?state.featuredReleases?.[state.featuredReleaseIndex]||state.home?.hero:state.page==='movies'?catalogue?.[0]:state.modal;const image=String(item?.backdrop||item?.poster||'').trim();const usable=/^https?:\/\//i.test(image)||image.startsWith('/image?url=');document.documentElement.dataset.ambient=state.page==='movies'?mode:state.page;document.documentElement.style.setProperty('--ambient-backdrop',usable?`url("${image.replace(/["\\]/g,'')}")`:'none');}
function injectResumeShelf(){if(state.page!=='home')return;const shelf=document.querySelector('.home-reference .reference-list');if(!shelf)return;const latest=latestUnfinishedPlayback(state.shelf);if(!latest){shelf.remove();return;}const title=normalize(latest.item);const context=state.shelf.playbackContext?.[title.id]||{};const key=latest.key;const progress=Math.max(0,Math.min(99,Number(key.includes(':s')?state.shelf.episodeProgress?.[key]:state.shelf.progress?.[title.id])||0));const genres=Array.isArray(title.genres)?title.genres:(title.category||'').split(' / ').filter(Boolean);const season=Number(latest.position.season)||Number(key.match(/:s(\d+):e/)?.[1])||Number(context.season);const episodeNumber=Number(latest.position.episode)||Number(key.match(/:e(\d+)$/)?.[1])||Number(context.episode);const hasEpisode=title.type==='tv'&&(season||episodeNumber||context.episodeTitle);const contextMatchesPosition=(!season||!context.season||Number(context.season)===Number(season))&&(!episodeNumber||!context.episode||Number(context.episode)===Number(episodeNumber));const episodeCode=hasEpisode?`S${season||'?'} E${episodeNumber?String(episodeNumber).padStart(2,'0'):'??'}`:'';const genericEpisode=`Episode ${episodeNumber?String(episodeNumber).padStart(2,'0'):''}`;const episodeTitle=contextMatchesPosition?String(context.episodeTitle||'').trim():'';const episode=episodeCode?`${episodeCode}${episodeTitle&&episodeTitle.toLowerCase()!==genericEpisode.toLowerCase()?` · ${episodeTitle}`:''}`:'';const meta=[title.year,context.seasonCount?`${context.seasonCount} season${context.seasonCount===1?'':'s'}`:'',...genres.slice(0,3)].filter(Boolean);const synopsis=(contextMatchesPosition?context.episodeOverview:'')||title.overview||'';shelf.classList.add('home-resume-shelf');shelf.innerHTML=`<article class="resume-card" style="--resume-backdrop:url('${esc(title.backdrop||title.poster)}')"><div class="resume-card-copy"><span class="eyebrow">Continue watching</span><h2>${esc(title.title)}</h2>${meta.length?`<div class="resume-meta">${meta.map(value=>`<span>${esc(value)}</span>`).join('')}</div>`:''}${episode?`<p class="resume-episode">${esc(episode)}</p>`:''}${synopsis?`<p class="resume-synopsis">${esc(synopsis)}</p>`:''}<div class="resume-progress-copy"><div><b>${progress}% complete</b></div><div class="resume-progress"><i style="width:${progress}%"></i></div></div></div><button class="resume-action" data-resume-open="${esc(title.id)}" data-type="${esc(title.type||'movie')}" aria-label="Resume ${esc(title.title)}"><span>${icon('play',44)}</span></button></article>`;}
function homeShelfPlaceholder(key,title,note){const status=startupWarmup.status.get(key);const unavailable=status==='failed-cached'||status==='empty';const content=unavailable?'<div class="empty home-shelf-empty">No eligible titles are available right now. SpiceXL will retry this section in the background.</div>':Array.from({length:10},()=>'<i class="skeleton skeleton-poster catalogue-poster-skeleton" aria-hidden="true"></i>').join('');return `<section class="section home-editorial-placeholder" data-home-shelf="${esc(key)}" data-home-scope="${esc(key)}" data-home-placeholder="true"><div class="section-head"><div><h2 class="section-title">${esc(title)}</h2><p class="section-note">${esc(note)}</p></div></div><div class="rail ${unavailable?'home-shelf-empty-rail':'home-shelf-loading'}" ${unavailable?'':'aria-busy="true"'}>${content}</div></section>`;}
function injectHomeEditorialShelves(){if(state.page!=='home')return;const home=document.querySelector('.home-reference');if(!home)return;const shelves=[['comedy_movies','Comedy','Witty banter, satiric laughs, and feel-good stories.'],['popular_anime','Anime','Hand-picked worlds, bold stories, and unforgettable characters.'],['airing_anime','Recent Anime','Recent Japanese animated series, verified from title metadata.'],...HOME_GENRE_SHELVES.map(({key,title,note})=>[key,title,note]),['top_rated_movies','Top rated','Highest-rated titles across the current Home catalogue.']];for(const [key,title,note] of shelves){const supplied=state.home?.rails?.[key]?.results||[];const items=key==='popular_anime'?(state.animeBest.length?state.animeBest:supplied):supplied;if(!home.querySelector(`[data-home-shelf="${key}"]`)){if(items.length||homeWarmupReady)insertHomeShelfMarkup(home,key,section(title,note,items,{key,allowEmpty:homeWarmupReady}));else insertHomeShelfMarkup(home,key,homeShelfPlaceholder(key,title,note));}}for(const [key,title,note] of [['kdramas','K-Dramas','Korean-language series verified from title metadata.'],['cdramas','C-Dramas','Chinese-language series verified from title metadata.']]){const items=state[key]||[];if(!home.querySelector(`[data-home-shelf="${key}"]`)){if(items.length||homeWarmupReady)insertHomeShelfMarkup(home,key,section(title,note,items,{key,allowEmpty:homeWarmupReady}));else insertHomeShelfMarkup(home,key,homeShelfPlaceholder(key,title,note));}}}
function detailExtrasView(item){const trailers=(item.trailers||item.videos||[]).filter(video=>video?.site==='YouTube'&&video.key).slice(0,8);const related=uniqueTitles([...(item.recommendations||[]),...(item.similar||[])]).filter(entry=>entry?.id&&String(entry.id)!==String(item.id)).slice(0,12);const cast=(item.cast||[]).filter(person=>person?.name).slice(0,12);const trailerSection=trailers.length?`<section class="detail-extras-block"><div class="detail-section-head"><div><span class="eyebrow">Preview</span><h2>Trailers</h2></div></div><div class="detail-trailer-rail">${trailers.map(video=>`<a class="detail-trailer" href="https://www.youtube.com/watch?v=${encodeURIComponent(video.key)}" target="_blank" rel="noopener noreferrer"><span class="detail-trailer-art" data-trailer-art><img loading="eager" fetchpriority="high" decoding="async" src="https://i.ytimg.com/vi/${encodeURIComponent(video.key)}/mqdefault.jpg" alt="" onload="this.closest('.detail-trailer-art')?.classList.add('is-ready')" onerror="this.closest('.detail-trailer-art')?.classList.add('is-fallback');this.remove()"><i>${icon('play',18)}</i></span><b>${esc(video.name||video.type||'Official trailer')}</b><small>${esc(video.type||'Trailer')}</small></a>`).join('')}</div></section>`:'';const castSection=cast.length?`<section class="detail-extras-block"><div class="detail-section-head"><div><span class="eyebrow">On screen</span><h2>Cast & crew</h2></div><span>${cast.length} featured</span></div><div class="detail-cast-rail">${cast.map(person=>`<article class="detail-cast-person">${person.profile||person.profile_path?`<img loading="eager" fetchpriority="high" decoding="async" src="${esc(person.profile||person.profile_path)}" alt="${esc(person.name)}" onerror="this.style.display='none'">`:'<span class="detail-cast-fallback">✦</span>'}<b>${esc(person.name)}</b><small>${esc(person.character||person.role||'Cast')}</small></article>`).join('')}</div></section>`:'';const relatedSection=related.length?`<section class="detail-extras-block"><div class="detail-section-head"><div><span class="eyebrow">Keep exploring</span><h2>Related</h2></div></div><div class="detail-related-rail">${related.map((entry,index)=>card(entry,index*19,'detail-related',{checkAvailability:false})).join('')}</div></section>`:'';const facts=`<section class="detail-facts-panel"><h2>Facts</h2><dl><div><dt>Original title</dt><dd>${esc(item.original_title||item.title||'—')}</dd></div><div><dt>Original language</dt><dd>${esc(languageName(item.original_language||'—'))}</dd></div>${item.release_date?`<div><dt>Release date</dt><dd>${esc(item.release_date)}</dd></div>`:''}${item.tagline?`<div><dt>Tagline</dt><dd>${esc(item.tagline)}</dd></div>`:''}</dl></section>`;return `${trailerSection}${castSection}${relatedSection}${facts}`;}
function warmDetailMedia(item){
  const urls=[];
  const add=value=>{const url=String(value||'').trim();if(/^https?:\/\//i.test(url)&&!urls.includes(url))urls.push(url);};
  add(item?.backdrop);add(item?.poster);
  (item?.trailers||item?.videos||[]).slice(0,8).forEach(video=>{if(video?.site==='YouTube'&&video.key)add(`https://i.ytimg.com/vi/${encodeURIComponent(video.key)}/mqdefault.jpg`);});
  (item?.cast||[]).slice(0,12).forEach(person=>add(person?.profile||person?.profile_path));
  uniqueTitles([...(item?.recommendations||[]),...(item?.similar||[])]).slice(0,12).forEach(entry=>add(entry?.poster));
  urls.forEach(url=>{const image=new Image();image.decoding='async';image.fetchPriority='high';image.src=url;image.decode?.().catch(()=>{});});
}
function injectDetailExtras(){if(state.page!=='detail'||state.detailLoading)return;const main=document.querySelector('.movie-detail');if(main&&!main.querySelector('[data-detail-extras]'))main.insertAdjacentHTML('beforeend',`<div class="detail-extras" data-detail-extras>${detailExtrasView(state.modal||{})}</div>`);syncDetailActions();}
async function resumeTitle(id,type){const saved=latestUnfinishedPlayback(state.shelf);const origin={page:state.page,catalogue:state.catalogue,libraryTab:state.libraryTab,scrollY:window.scrollY,viewKey:currentViewKey()};state.detailOrigin=origin;state.returnView=origin;state.returnPage=origin.page;state.returnScrollY=origin.scrollY;await openDetail(id,type);if(state.page!=='detail'||String(state.modal?.id)!==String(id))return;const context=state.shelf.playbackContext?.[id]||{};const savedForTitle=saved&&String(saved.item.id)===String(id)?saved.position:null;const seasonNumber=Number(savedForTitle?.season)||Number(saved?.key?.match(/:s(\d+):e/)?.[1])||Number(context.season);const episodeNumber=Number(savedForTitle?.episode)||Number(saved?.key?.match(/:e(\d+)$/)?.[1])||Number(context.episode);if(type==='tv'&&seasonNumber){const season=tvSeasons(state.modal).find(entry=>Number(entry.season_number??entry.number)===seasonNumber);if(season){state.selectedSeason=seasonNumber;state.selectedEpisode=Math.max(1,episodeNumber||1);await loadSeasonEpisodes(state.selectedSeason);}}if(savedForTitle?.preferences)savePlaybackPreferences(savedForTitle.preferences);await scanServers(true);}
function syncDetailActions(){if(state.page!=='detail')return;const button=document.querySelector('.movie-detail .detail-play');if(button){const progress=Number(state.shelf.progress?.[state.modal?.id])||0;button.textContent=state.sourceBusy?'Finding a stream…':state.sources.length?'Play now':progress>0?'Resume':'Watch now';button.setAttribute('aria-label',progress>0?'Resume playback':'Watch now');}const actions=document.querySelector('.movie-detail .detail-actions');if(actions&&!actions.querySelector('[data-detail-share]')){const share=document.createElement('button');share.type='button';share.className='detail-share';share.dataset.detailShare='true';share.textContent='Share';share.addEventListener('click',async()=>{const item=state.modal;if(!item)return;try{if(navigator.share)await navigator.share({title:item.title,text:item.overview||''});else if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(`${item.title}${item.overview?` — ${item.overview}`:''}`);toast('Title details copied.');}else toast('Sharing is not supported on this device.');}catch(error){if(error?.name!=='AbortError')toast('Could not share this title.');}});actions.append(share);}}
function captureDetailRailOffsets(){
  const offsets=[];const seen=new Map();
  document.querySelectorAll('.rail,.poster-strip,.scene-rail,.detail-related-rail,.detail-trailer-rail,.detail-cast-rail').forEach(rail=>{
    if(!rail||(!rail.scrollWidth&&!rail.scrollLeft))return;
    const shelf=rail.closest('[data-home-shelf]')?.dataset.homeShelf;
    const owner=rail.closest('[data-home-shelf]')||rail.closest('.catalogue-page')||rail.closest('.movie-detail')||rail.parentElement;
    const base=`${shelf||owner?.className||owner?.tagName||'scroll-owner'}:${[...rail.classList].sort().join('.')}`;
    const ordinal=seen.get(base)||0;seen.set(base,ordinal+1);offsets.push({key:`${base}:${ordinal}`,left:rail.scrollLeft,top:rail.scrollTop});
  });
  return offsets;
}
function restoreDetailRailOffsets(offsets=[]){
  if(!Array.isArray(offsets)||!offsets.length)return;
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const seen=new Map();document.querySelectorAll('.rail,.poster-strip,.scene-rail,.detail-related-rail,.detail-trailer-rail,.detail-cast-rail').forEach(rail=>{
      const shelf=rail.closest('[data-home-shelf]')?.dataset.homeShelf;
      const owner=rail.closest('[data-home-shelf]')||rail.closest('.catalogue-page')||rail.closest('.movie-detail')||rail.parentElement;
      const base=`${shelf||owner?.className||owner?.tagName||'scroll-owner'}:${[...rail.classList].sort().join('.')}`;
      const ordinal=seen.get(base)||0;seen.set(base,ordinal+1);const saved=offsets.find(item=>item.key===`${base}:${ordinal}`);
      if(saved){rail.scrollLeft=Math.max(0,Number(saved.left)||0);rail.scrollTop=Math.max(0,Number(saved.top)||0);}
    });
  }));
}
function detailStateSnapshot(){return {modal:state.modal,sources:[...(state.sources||[])],sourceDiagnostics:[...(state.sourceDiagnostics||[])],sourceFailures:new Set(state.sourceFailures||[]),sourceRecoveryAttempts:new Set(state.sourceRecoveryAttempts||[]),currentSource:state.currentSource,playbackStatus:state.playbackStatus,playbackError:state.playbackError,selectedLanguage:state.selectedLanguage,selectedSeason:state.selectedSeason,selectedEpisode:state.selectedEpisode,episodeLoading:state.episodeLoading,subtitles:[...(state.subtitles||[])],providerSubtitles:[...(state.providerSubtitles||[])]};}
function restoreDetailState(snapshot){if(!snapshot)return;state.modal=snapshot.modal;state.sources=[...(snapshot.sources||[])];state.sourceDiagnostics=[...(snapshot.sourceDiagnostics||[])];state.sourceFailures=new Set(snapshot.sourceFailures||[]);state.sourceRecoveryAttempts=new Set(snapshot.sourceRecoveryAttempts||[]);state.currentSource=snapshot.currentSource||null;state.playbackStatus=snapshot.playbackStatus||'idle';state.playbackError=snapshot.playbackError||null;state.selectedLanguage=snapshot.selectedLanguage||'off';state.selectedSeason=snapshot.selectedSeason||1;state.selectedEpisode=snapshot.selectedEpisode||1;state.episodeLoading=Boolean(snapshot.episodeLoading);state.subtitles=[...(snapshot.subtitles||[])];state.providerSubtitles=[...(snapshot.providerSubtitles||[])];state.sourceBusy=false;state.detailLoading=false;}
document.addEventListener('click',event=>{const resume=event.target.closest('[data-resume-open]');if(!resume||state.page==='detail'||state.detailStack.length)return;const origin={page:state.page,catalogue:state.catalogue,libraryMode:state.libraryMode,libraryTab:state.libraryTab,query:state.query,searchResultsQuery:state.searchResultsQuery,searchPage:state.searchPage,searchTotalPages:state.searchTotalPages,scrollX:window.scrollX,scrollY:window.scrollY,viewKey:currentViewKey(),viewSignature:viewSignature(currentViewKey()),railOffsets:captureDetailRailOffsets()};state.detailStack.push({id:resume.dataset.resumeOpen,type:resume.dataset.type||'movie',origin});state.detailOrigin=origin;state.returnView=origin;state.returnPage=origin.page;state.returnScrollY=origin.scrollY;},true);
function detailOriginForControl(control){
  const fromDetail=state.page==='detail'&&state.modal;
  // The retained DOM key can describe the last cached view while a foreground
  // navigation has already changed state. The live route is authoritative;
  // using activeViewKey first is what allowed a catalogue tap to inherit the
  // previous shelf/history destination on Android.
  const sourceMain=control.closest('main');
  const domPage=sourceMain?.classList.contains('home-reference')?'home':sourceMain?.classList.contains('catalogue-page')?'movies':sourceMain?.classList.contains('search-page')?'search':sourceMain?.classList.contains('library-page')?'library':null;
  const sourcePage=fromDetail?'detail':domPage||state.page||'home';
  const visibleView=sourcePage==='movies'?`catalogue:${state.catalogue}`:sourcePage==='library'?`library:${state.libraryMode}:${state.libraryTab}`:sourcePage==='search'?'search':sourcePage==='home'?'home':activeViewKey||currentViewKey();
  const origin=fromDetail
    ? {page:'detail',detailId:state.modal.id,detailType:state.modal.type||'movie',scrollX:window.scrollX,scrollY:window.scrollY,viewKey:visibleView,railOffsets:captureDetailRailOffsets(),detailState:detailStateSnapshot()}
    : {page:visibleView.startsWith('catalogue:')?'movies':visibleView.startsWith('library:')?'library':visibleView==='search'?'search':visibleView||state.page,catalogue:visibleView.startsWith('catalogue:')?visibleView.split(':')[1]:state.catalogue,libraryMode:state.libraryMode,libraryTab:state.libraryTab,query:state.query,searchResultsQuery:state.searchResultsQuery,searchPage:state.searchPage,searchTotalPages:state.searchTotalPages,scrollX:window.scrollX,scrollY:window.scrollY,viewKey:visibleView,viewSignature:viewSignature(visibleView),railOffsets:captureDetailRailOffsets()};
  const entry={id:control.dataset.open,type:control.dataset.type||'movie',origin};
  state.detailStack.push(entry);
  state.detailOrigin=origin;
  state.detailOriginControl=control;
  detailOpenedFromPage=origin.page;
  detailOpenedFromCatalogue=origin.catalogue||null;
  state.returnView=origin;
  state.returnPage=origin.page;
  state.returnScrollY=origin.scrollY;
  console.info('[SpiceXL nav] detail-open',JSON.stringify({page:state.page,origin,stack:state.detailStack.map(entry=>entry.origin)}));
  return origin;
}
function restoreDetailOrigin(origin){
  if(!origin)return;
  console.info('[SpiceXL nav] detail-restore',JSON.stringify({before:state.page,origin,stack:state.detailStack.length}));
  if(origin.page==='detail'&&origin.detailId){
    state.detailOrigin=null;
    state.detailOriginControl=null;
    detailOpenedFromPage=null;
    detailOpenedFromCatalogue=null;
    state.returnView=null;
    state.returnPage=null;
    state.returnScrollY=null;
    detailRequest+=1;
    restoreDetailState(origin.detailState);
    state.page='detail';
    render();
    restoreDetailRailOffsets(origin.railOffsets);
    return;
  }
  state.page=origin.page||'home';
  if(origin.catalogue)state.catalogue=origin.catalogue;
  if(origin.libraryMode)state.libraryMode=origin.libraryMode;
  if(origin.libraryTab)state.libraryTab=origin.libraryTab;
  if(typeof origin.query==='string')state.query=origin.query;
  if(typeof origin.searchResultsQuery==='string')state.searchResultsQuery=origin.searchResultsQuery;
  if(Number.isFinite(Number(origin.searchPage)))state.searchPage=origin.searchPage;
  if(Number.isFinite(Number(origin.searchTotalPages)))state.searchTotalPages=origin.searchTotalPages;
  state.returnView=null;
  state.detailOrigin=null;
  state.detailOriginControl=null;
  detailOpenedFromPage=null;
  detailOpenedFromCatalogue=null;
  state.returnPage=null;
  state.returnScrollY=null;
  state.modal=null;
  state.detailLoading=false;
  state.sources=[];
  state.sourceBusy=false;
  render();
  state.scrollPositions[origin.viewKey||currentViewKey()]=Math.max(0,Number(origin.scrollY)||0);
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    window.scrollTo({left:Math.max(0,Number(origin.scrollX)||0),top:Math.max(0,Number(origin.scrollY)||0),behavior:'instant'});
    restoreDetailRailOffsets(origin.railOffsets);
  }));
}
function leaveDetail(){
  if(state.page!=='detail')return;
  detailRequest+=1;
  const stackBefore=state.detailStack.length;
  const entry=state.detailStack.pop();
  const origin=entry?.origin||state.detailOrigin||state.returnView||{page:'home',catalogue:'live',viewKey:'home',scrollX:0,scrollY:0,railOffsets:[]};
  console.info('[SpiceXL nav] detail-close',JSON.stringify({entry,origin,stackBefore,stackAfter:state.detailStack.length,destination:origin.page}));
  restoreDetailOrigin(origin);
}
// Poster decoding is the useful visual work here.  A continuously running WebGL
// hover canvas made the desktop shell compete with scrolling and input for no
// user-facing benefit, so row interaction intentionally stays CSS-only.
function bindRailDepthEffects(){}
function renderCatalogueWhenIdle(){
 // Background catalogue reconciliation must never replace the visible grid
 // after a scroll. The refreshed snapshot is already persisted and will be
 // consumed atomically on the next catalogue activation. Foreground hydration
 // and explicit Show More actions still render through their own paths.
 if(catalogueRefreshInFlight?.size)return;
 if(catalogueScrollIdleTimer){catalogueRenderPending=true;return;}
 // A background catalogue refresh must never rebuild the active document after
 // a scroll. Reconcile the already-mounted catalogue in place; the prepared
 // snapshot remains immutable and the cached Home view is left untouched.
 if(renderActiveCatalogueUpdate())return;
 render();
}
const esc = (v='') => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
const icon = (name, size=17) => ({search:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 5 5"/></svg>`,play:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><path d="m8 5 11 7-11 7V5Z"/></svg>`,user:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.8-3.2 3.2-5 7-5s6.2 1.8 7 5"/></svg>`,close:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 6 12 12M18 6 6 18"/></svg>`,trash:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M10 11v6m4-6v6M9 4h6l1 3H8l1-3Z"/><path d="M6 7l1 13h10l1-13"/></svg>`,cast:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 18h.01M4 14a6 6 0 0 1 6 6M4 9a11 11 0 0 1 11 11M4 4h16v16h-5"/></svg>`,cc:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 11h-1a2 2 0 0 0 0 4h1m8-4h-1a2 2 0 0 0 0 4h1"/></svg>`,fullscreen:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/></svg>`,globe:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.3 2.5 3.4 5.5 3.4 9S14.3 18.5 12 21c-2.3-2.5-3.4-5.5-3.4-9S9.7 5.5 12 3Z"/></svg>`,spark:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="m12 2 1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2ZM19 17l.7 2.3L22 20l-2.3.7L19 23l-.7-2.3L16 20l2.3-.7L19 17Z"/></svg>`}[name] || '');
const playerGlyph=(name,size=18)=>({pause:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>`,volume:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v4h4l5 4V6l-5 4H4zM17 9a5 5 0 0 1 0 6m2-9a9 9 0 0 1 0 12"/></svg>`,mute:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v4h4l5 4V6l-5 4H4zM17 9l5 6m0-6-5 6"/></svg>`,settings:`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.1 1.9-1.8 3.1-2.2-.4a8 8 0 0 1-1.4.8l-.7 2.1h-3.6l-.7-2.1a8 8 0 0 1-1.4-.8l-2.2.4-1.8-3.1 1.1-1.9a8 8 0 0 1 0-1.6l-1.1-1.9 1.8-3.1 2.2.4a8 8 0 0 1 1.4-.8l.7-2.1h3.6l.7 2.1a8 8 0 0 1 1.4.8l2.2-.4 1.8 3.1-1.1 1.9a8 8 0 0 1 0 1.6Z"/></svg>`}[name]||icon(name,size));
const navIcon = name => ({home:'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V10Z"/><path d="M9 21v-7h6v7"/></svg>',movies:'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h18M3 15h18"/></svg>',tv:'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="m8 3 4 3 4-3M8 21h8"/></svg>',anime:'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m12 3 1.5 5.5L19 10l-5.5 1.5L12 17l-1.5-5.5L5 10l5.5-1.5L12 3Z"/><path d="m19 16 .7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7L19 16Z"/></svg>',kids:'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><path d="M8.5 10h.01M15.5 10h.01M8.5 15c1 .9 2.2 1.3 3.5 1.3s2.5-.4 3.5-1.3"/></svg>',list:'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z"/></svg>',history:'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5M12 7v5l3 2"/></svg>'})[name] || '';

function cacheableApiKey(path){const parsed=new URL(path,location.origin);return /^\/api\/(discover|details|search|season)$/.test(parsed.pathname)?`api:${parsed.pathname}${parsed.search}`:null;}
const apiInflight = new Map();
async function api(path, options={}) {
 const method=String(options.method||'GET').toUpperCase();
 const cacheKey=method==='GET'&&!options.signal?cacheableApiKey(path):null;
 const cached=cacheKey?contentCache.read(cacheKey):null;
 const {onCacheRefresh,...requestOptions}=options;
 const freshOptions=cached?.stale?{...requestOptions,priority:Math.max(10,Number(requestOptions.priority)||0)}:requestOptions;
 const requestFresh=()=>{const started=performance.now();return apiClient.request(path,freshOptions).then(data=>{noteNetworkSample(performance.now()-started,true);if(cacheKey)contentCache.write(cacheKey,data);return data;},error=>{noteNetworkSample(performance.now()-started,false);throw error;});};
 const sharedFresh=cacheKey?(()=>{const existing=apiInflight.get(cacheKey);if(existing)return existing;const pending=requestFresh().finally(()=>{if(apiInflight.get(cacheKey)===pending)apiInflight.delete(cacheKey);});apiInflight.set(cacheKey,pending);return pending;})():requestFresh();
 if(cached){
  if(cached.stale){void sharedFresh.then(fresh=>onCacheRefresh?.(fresh)).catch(()=>{});}
  return cached.value;
 }
 const data=await sharedFresh;
 onCacheRefresh?.(data);
 return data;
}
const animePlaybackIdCache=new Map();
const playbackProviderCache={at:0,ids:[]};
async function availablePlaybackProviders(signal){
  if(playbackProviderCache.ids.length&&Date.now()-playbackProviderCache.at<120000)return playbackProviderCache.ids.slice();
  try{
    const payload=await api('/api/providers',{signal,timeoutMs:15000,totalTimeoutMs:22000});
    const ids=Array.isArray(payload?.providers)?payload.providers
      .filter(provider=>provider?.category==='movie_tv'&&['available','active'].includes(String(provider.status||'').toLowerCase()))
      .map(provider=>String(provider.id||'').trim())
      .filter(provider=>/^[a-z0-9_-]{1,48}$/i.test(provider)):[ ];
    if(ids.length){playbackProviderCache.at=Date.now();playbackProviderCache.ids=[...new Set(ids)];}
    return playbackProviderCache.ids.slice();
  }catch{return playbackProviderCache.ids.slice();}
}
async function resolveAnimePlaybackId(item,signal){
  const directId=String(item?.anilistId||item?.anilist_id||item?.aniListId||'').trim();
  if(directId)return directId;
  const fallbackId=String(item?.tmdbId||item?.tmdb_id||item?.themoviedb_id||item?.id||'').trim();
  // The anime provider accepts the catalogue/TMDB id directly. Do not block
  // Watch Now on the optional AniList mapping service, which can be absent for
  // current or newly added titles.
  return fallbackId;
}
async function homePrefetchApi(path){
 return api(path);
}
function homeShelfItems(key){if(key==='popular_anime')return sortHomeShelfItems(key,state.animeBest);if(key==='kdramas')return sortHomeShelfItems(key,state.kdramas);if(key==='cdramas')return sortHomeShelfItems(key,state.cdramas);return sortHomeShelfItems(key,state.home?.rails?.[key]?.results||[]);}
const HOME_SHELF_COPY={new_releases:['New in the catalogue','Fresh arrivals worth your first look.'],action_movies:['Action','High-impact stories with a clean line to the edge.'],scifi_movies:['Science fiction','Strange worlds, big questions, excellent atmosphere.'],thriller_movies:['Thrillers','Tension that earns the next episode.'],comedy_movies:['Comedy','Witty banter, satiric laughs, and feel-good stories.'],popular_anime:['Anime','Hand-picked worlds, bold stories, and unforgettable characters.'],airing_anime:['Recent Anime','Recent Japanese animated series, verified from title metadata.'],top_rated_movies:['Top rated','Highest-rated titles across the current Home catalogue.'],kdramas:['K-Dramas','Korean-language series verified from title metadata.'],cdramas:['C-Dramas','Chinese-language series verified from title metadata.']};
function insertHomeShelfMarkup(home,key,markup){const rank=HOME_SHELF_ORDER.indexOf(key);const next=[...home.querySelectorAll(':scope > [data-home-shelf]')].find(shelf=>HOME_SHELF_ORDER.indexOf(shelf.dataset.homeShelf)>rank);if(next)next.insertAdjacentHTML('beforebegin',markup);else home.insertAdjacentHTML('beforeend',markup);}
function ensureHomeShelf(key){
 const home=document.querySelector('.home-reference');
 if(!home)return null;
 const existing=home.querySelector(`[data-home-shelf="${key}"]`);
 if(existing)return existing;
 const configured=HOME_SHELF_COPY[key]||HOME_GENRE_SHELVES.find(shelf=>shelf.key===key);
 if(configured&&homeShelfItems(key).length){
  const [title,note]=Array.isArray(configured)?configured:[configured.title,configured.note];
  const markup=section(title,note,homeShelfItems(key),{key});
  if(markup){
   insertHomeShelfMarkup(home,key,markup);
  }
 }
 return home.querySelector(`[data-home-shelf="${key}"]`);
}
const pendingHomeCards=new WeakMap();
const homeCardAppendJobs=[];
const homeRailContinuations=new WeakMap();
const homeRailScrollBound=new WeakSet();
const HOME_MOBILE_RAIL_BATCH=12;
let homeCardAppendFrameScheduled=false;
let homeScrollActive=false;
let homeScrollIdleTimer;
let homeScrollListenerBound=false;
const pendingHomeShelfKeys=new Set();
let homeShelfObserver=null;
function homeShelfPrefetchMargin(){return Math.max(900,Math.round(innerHeight*1.25))}
function observeHomeShelvesNearViewport(){
 // Home is published as a complete prepared snapshot.  Viewport observation
 // remains available to older callers, but must never be allowed to become a
 // second catalogue population pipeline after the snapshot is revealed.
 if(state.page!=='home'||homeWarmupReady)return;
 const shelves=[...document.querySelectorAll('.home-reference [data-home-shelf]')].filter(shelf=>shelf.dataset.homeObserved!=='true');
 if(!shelves.length)return;
 if(typeof IntersectionObserver!=='function'){
  const keys=shelves.map(shelf=>shelf.dataset.homeShelf);
  scheduleIdleWork(()=>updateHomeShelves(keys),{homeOnly:true});
  return;
 }
 homeShelfObserver??=new IntersectionObserver(entries=>{
  for(const entry of entries){
   if(!entry.isIntersecting)continue;
   const shelf=entry.target;
   shelf.dataset.homeObserved='true';
   homeShelfObserver.unobserve(shelf);
   updateHomeShelves([shelf.dataset.homeShelf]);
  }
 },{rootMargin:`${homeShelfPrefetchMargin()}px 0px`});
 for(const shelf of shelves)homeShelfObserver.observe(shelf);
}
function enqueueHomeRailContinuation(rail){
 const job=homeRailContinuations.get(rail);
 if(!job||job.scheduled)return;
 const cardWidth=rail.firstElementChild?.getBoundingClientRect().width||120;
 if(rail.scrollLeft+rail.clientWidth<rail.scrollWidth-cardWidth*2)return;
 rail.dataset.homeRenderLimit=String((Number(rail.dataset.homeRenderLimit)||HOME_MOBILE_RAIL_BATCH)+8);
 job.scheduled=true;
 homeRailContinuations.delete(rail);
 homeCardAppendJobs.push(job);
 scheduleHomeCardAppend();
}
function retainHomeRailContinuation(rail,job){
 homeRailContinuations.set(rail,job);
 if(homeRailScrollBound.has(rail))return;
 homeRailScrollBound.add(rail);
 rail.addEventListener('scroll',()=>enqueueHomeRailContinuation(rail),{passive:true});
}
function scheduleHomeCardAppend(){
 if(homeCardAppendFrameScheduled||homeScrollActive||!homeCardAppendJobs.length)return;
 homeCardAppendFrameScheduled=true;
 const append=deadline=>{
  homeCardAppendFrameScheduled=false;
  if(homeScrollActive)return;
   let budget=1;
  while(budget>0&&homeCardAppendJobs.length&&(deadline.didTimeout||deadline.timeRemaining()>4)){
    const job=homeCardAppendJobs[0];
    job.scheduled=false;
    if(!job.rail.isConnected){homeCardAppendJobs.shift();retainHomeRailContinuation(job.rail,job);continue;}
    const currentCount=job.rail.querySelectorAll('.card').length;
    const renderLimit=isAndroid&&innerWidth<=820?(Number(job.rail.dataset.homeRenderLimit)||HOME_MOBILE_RAIL_BATCH):Infinity;
    const availableSlots=Math.max(0,renderLimit-currentCount);
    if(!availableSlots){homeCardAppendJobs.shift();retainHomeRailContinuation(job.rail,job);continue;}
    const batch=job.items.slice(job.offset,job.offset+Math.min(1,budget,availableSlots));
    job.rail.insertAdjacentHTML('beforeend',batch.map(item=>card(item,0,job.scope)).join(''));
   for(const item of batch)job.pending.delete(`home:${job.scope}:${item.type||'movie'}:${item.id}`);
    job.offset+=batch.length;budget-=batch.length;
    if(job.offset>=job.items.length)homeCardAppendJobs.shift();
    else if(currentCount+batch.length>=renderLimit){homeCardAppendJobs.shift();retainHomeRailContinuation(job.rail,job);}
  }
  if(homeCardAppendJobs.length)scheduleHomeCardAppend();
 };
 scheduleIdleWork(append);
}
function updateHomeShelves(keys=[]){
 if(state.page!=='home'||homeWarmupReady)return;
 if(!homeScrollListenerBound){
  homeScrollListenerBound=true;
  window.addEventListener('scroll',()=>{
   if(state.page!=='home'||homeWarmupReady)return;
   homeScrollActive=true;
   clearTimeout(homeScrollIdleTimer);
   homeScrollIdleTimer=setTimeout(()=>{
    homeScrollActive=false;
    const pending=[...pendingHomeShelfKeys];
    pendingHomeShelfKeys.clear();
    if(pending.length)updateHomeShelves(pending);
    scheduleHomeCardAppend();
   },500);
  },{passive:true});
 }
 if(homeScrollActive){keys.forEach(key=>pendingHomeShelfKeys.add(key));return;}
 const home=document.querySelector('.home-reference');
 if(!home)return;
 for(const key of keys){
  let shelf=ensureHomeShelf(key);
  const items=diverseHomeItems(key,homeShelfItems(key));
  if(shelf&&shelf.dataset.homePlaceholder!=='true'){const rect=shelf.getBoundingClientRect();const prefetchMargin=homeShelfPrefetchMargin();if(rect.top>innerHeight+prefetchMargin||rect.bottom< -prefetchMargin){observeHomeShelvesNearViewport();continue;}}
  const rail=shelf?.querySelector('.rail,.grid');
  if(!rail)continue;
  if(shelf.dataset.homePlaceholder==='true'){rail.replaceChildren();shelf.dataset.homePlaceholder='false';}
  const scope=shelf.dataset.homeScope||key;
  // The cached Home DOM can contain the old feed that was previously used for
  // the main Anime shelf. Replace that rail's contents once the curated set
  // arrives; append-only hydration would leave the recent titles visible at
  // the front and make the change appear to have had no effect. Recent Anime
  // uses `airing_anime` and is intentionally not handled here.
  if(key==='popular_anime'){
   rail.innerHTML=items.slice(0,homeRailLimit).map((item,index)=>card(item,index*35,scope,{checkAvailability:false})).join('');
   pendingHomeCards.delete(rail);
   for(let index=homeCardAppendJobs.length-1;index>=0;index--)if(homeCardAppendJobs[index].rail===rail)homeCardAppendJobs.splice(index,1);
   homeRailContinuations.delete(rail);
   settlePosterFrames();
   continue;
  }
  const present=new Set(Array.from(rail.querySelectorAll('.card'),item=>item.dataset.cardKey));
  const pending=pendingHomeCards.get(rail)||new Set();
  pendingHomeCards.set(rail,pending);
  const missing=items.filter(item=>{const identity=`home:${scope}:${item.type||'movie'}:${item.id}`;if(present.has(identity)||pending.has(identity))return false;pending.add(identity);return true;});
  if(missing.length)homeCardAppendJobs.push({rail,scope,items:missing,pending,offset:0});
 }
 scheduleHomeCardAppend();
}
function allHomeItems(home) { return Object.values(home?.rails || {}).flatMap(x=>Array.isArray(x?.results)?x.results:[]); }
function catalogueArrivalKey(item){return `${String(item?.type||item?.media_type||'movie').toLowerCase()}:${String(item?.id||'').trim()}`;}
function stampCatalogueArrivals(items,previousHome){
 const known=new Map(allHomeItems(previousHome).map(item=>[catalogueArrivalKey(item),catalogueAddedScore(item)]));
 const now=new Date().toISOString();
 return (Array.isArray(items)?items:[]).map(item=>{
  const existing=known.get(catalogueArrivalKey(item));
  const preserved=catalogueAddedScore(item)||existing;
  // This is an app-ingestion timestamp, not a guessed release date. Existing
  // legacy rows without provenance remain ineligible for New in Catalogue.
  return preserved?{...item,catalogue_added_at:item.catalogue_added_at||item.catalogueAddedAt||new Date(preserved).toISOString()}:{...item,catalogue_added_at:now};
 });
}
const cachedImageUrl=value=>resolvePosterUrl(value,{useLocalProxy:useLocalImageProxy});
const isUsableArtworkUrl=value=>{const image=String(value||'').trim();return (/^https?:\/\//i.test(image)||image.startsWith('/image?url='))&&!/no[-_ ]?image|image[-_ ]?not[-_ ]?found|placeholder|default[-_ ]?poster/i.test(image);};
function normalize(item) { const normalizedLanguage=String(item.original_language||item.originalLanguage||'').toLowerCase().split(/[-_]/)[0]; const normalizedGenres=Array.isArray(item.genres)&&item.genres.length?item.genres:Array.isArray(item.genre_ids)?item.genre_ids.map(id=>Number(id)===16?{id:16,name:'Animation'}:id):item.genres; const posterSource=item.poster||item.image||item.backdrop; const poster=isUsableArtworkUrl(posterSource)?cachedImageUrl(posterSource):''; const backdropSource=isUsableArtworkUrl(item.backdrop)?item.backdrop:posterSource; return {...item, type:String(item.type||'movie').toLowerCase(), original_language:normalizedLanguage||item.original_language, genres:normalizedGenres, poster, backdrop:isUsableArtworkUrl(backdropSource)?cachedImageUrl(backdropSource):'', rating:item.rating||'—', year:item.year||'2026'}; }
const hasArtwork=item=>{const image=String(item?.poster||item?.image||item?.backdrop||'').trim();return (/^https?:\/\//i.test(image)||image.startsWith('/image?url='))&&!/no[-_ ]?image|image[-_ ]?not[-_ ]?found|placeholder|default[-_ ]?poster/i.test(image)};
function unique(items) { return [...new Map(items.filter(Boolean).map(normalize).filter(hasArtwork).map(i=>[`${i.type}-${i.id}`,i])).values()]; }
const homeRailLimit=50;
// Keep every prepared card mounted.  Android rail windowing used to remove
// cards from the live DOM after the first batch and append them back later;
// that made card identity, image decode state and the painted rail disagree
// during fast vertical flings.  The catalogue remains bounded by its real
// rail limit, but the prepared rail itself is now stable for the whole view.
function homeDomCardLimit(){return homeRailLimit;}
let homeShelfHydrationScheduled=false;
const HOME_GENRE_SHELVES=[
  {key:'horror_movies',title:'Horror',note:'Nightmares, hauntings, and edge-of-your-seat scares.',genre:27},
  {key:'romance_movies',title:'Romance',note:'Love stories, new beginnings, and complicated hearts.',genre:10749},
  {key:'crime_movies',title:'Crime',note:'Heists, investigations, and stories from the other side of the law.',genre:80},
  {key:'mystery_movies',title:'Mystery',note:'Unanswered questions and clues worth following.',genre:9648},
  {key:'fantasy_movies',title:'Fantasy',note:'Magic, myth, and worlds beyond the ordinary.',genre:14},
  {key:'adventure_movies',title:'Adventure',note:'Big journeys, bold discoveries, and far-off places.',genre:12},
  {key:'family_animation',title:'Family animation',note:'Animated adventures picked for the whole family.',genre:16,sourceGenre:'16,10751'},
  {key:'documentary_movies',title:'Documentaries',note:'Real stories, remarkable people, and new perspectives.',genre:99},
  {key:'drama_movies',title:'Drama',note:'Human stories with something real at stake.',genre:18},
  {key:'family_entertainment',title:'Family Entertainment',note:'Verified family stories for a shared watch.',genre:10751,type:'any'},
  {key:'historical_movies',title:'Historical',note:'Stories shaped by real eras and remembered lives.',genre:36},
  {key:'war_movies',title:'War',note:'Courage, consequence, and stories forged in conflict.',genre:10752},
  {key:'musical_movies',title:'Musical',note:'Stories carried by rhythm, movement, and song.',genre:10402},
  {key:'sports_movies',title:'Sports',note:'Competition, discipline, and verified sports stories.',genre:10770},
  {key:'western_movies',title:'Western',note:'Frontiers, outlaws, and wide-open stories.',genre:37},
  {key:'psychological_thriller',title:'Psychological Thriller',note:'Mind games and pressure verified through thriller metadata.',genre:53,matchGenres:[53,9648]},
  {key:'romance_comedy',title:'Romance Comedy',note:'Romance and comedy intersections verified from genre metadata.',genre:10749,matchGenres:[10749,35]},
  {key:'dark_comedy',title:'Dark Comedy',note:'Comedy with crime or thriller metadata, never title guessing.',genre:35,matchGenres:[35,80]},
  {key:'suspense',title:'Suspense',note:'Tightly wound stories selected from verified thriller metadata.',genre:53},
  {key:'crime_tv',title:'Crime Series',note:'Crime series and investigations from verified metadata.',genre:80,type:'tv'},
  {key:'drama_tv',title:'Drama Series',note:'International television drama, newest verified releases first.',genre:18,type:'tv'},
  {key:'family_tv',title:'Family Series',note:'Family television selected from verified metadata.',genre:10751,type:'tv'},
  {key:'mystery_tv',title:'Mystery Series',note:'Mystery television with verified genre metadata.',genre:9648,type:'tv'},
  {key:'romance_tv',title:'Romance Series',note:'Romance television from verified genre metadata.',genre:10749,type:'tv'},
  {key:'documentary_tv',title:'Documentary Series',note:'Documentary series from verified metadata.',genre:99,type:'tv'},
  {key:'animation_tv',title:'Animation Series',note:'Animated series verified from provider metadata.',genre:16,type:'tv'},
  {key:'scifi_tv',title:'Science Fiction Series',note:'Science-fiction television from verified genre metadata.',genre:10765,type:'tv'},
  {key:'action_tv',title:'Action Series',note:'Action television from verified genre metadata.',genre:10759,type:'tv'},
  {key:'international_releases',title:'International Releases',note:'Non-English originals with verified language metadata.',type:'international'}
];
const HOME_SHELF_ORDER=['trending_movies','popular_movies','popular_tv','new_releases','action_movies','scifi_movies','thriller_movies','comedy_movies','popular_anime','airing_anime',...HOME_GENRE_SHELVES.map(({key})=>key),'top_rated_movies','kdramas','cdramas'];
const HOME_GENRE_NAME_IDS=Object.freeze({action:28,adventure:12,animation:16,comedy:35,crime:80,documentary:99,drama:18,family:10751,fantasy:14,horror:27,music:10402,musical:10402,mystery:9648,romance:10749,sciencefiction:878,'science fiction':878,thriller:53,war:10752,western:37,history:36,historical:36,sport:10770,sports:10770});
function homeCategoryGenreIds(item){
 const ids=[];
 for(const value of [item?.genre_ids,item?.genreIds])if(Array.isArray(value))ids.push(...value);
 if(Array.isArray(item?.genres))for(const genre of item.genres){if(typeof genre==='object'&&genre?.id!=null)ids.push(genre.id);else if(Number.isFinite(Number(genre)))ids.push(Number(genre));}
 const names=homeCategoryGenreNames(item);for(const name of names){const id=HOME_GENRE_NAME_IDS[name];if(id!=null)ids.push(id);}
 return new Set(ids.map(Number).filter(Number.isFinite));
}
function homeCategoryGenreNames(item){
 const names=[];
 if(Array.isArray(item?.genres))for(const genre of item.genres){const name=typeof genre==='object'?genre?.name:genre;if(name)names.push(String(name).toLowerCase());}
 return names;
}
function homeCategoryKeywordText(item){
 const values=[item?.keywords,item?.keyword,item?.tags].flatMap(value=>Array.isArray(value)?value:[value]).filter(Boolean);
 return values.map(value=>typeof value==='object'?(value.name||value.keyword||''):value).join(' ').toLowerCase();
}
function homeCategoryMatches(item,shelf){
 if(!item||!shelf)return false;
 const type=String(item.type||item.media_type||'').toLowerCase();
 if(shelf.type==='movie'&&type!=='movie')return false;
 if(shelf.type==='tv'&&!['tv','series'].includes(type))return false;
 if(shelf.type==='international'&&!String(item.original_language||item.originalLanguage||'').trim())return false;
 if(shelf.type==='international'&&String(item.original_language||item.originalLanguage||'').toLowerCase().split(/[-_]/)[0]==='en')return false;
 const sourceGenres=new Set((item.__homeSourceGenres||[]).map(Number));const ids=homeCategoryGenreIds(item);sourceGenres.forEach(value=>ids.add(value));const names=homeCategoryGenreNames(item);const keywords=homeCategoryKeywordText(item);
 const genre=shelf.genre!=null?Number(shelf.genre):null;
 if(genre!=null&&!ids.has(genre)&&!sourceGenres.has(genre)&&!names.some(name=>name===String(shelf.title||'').toLowerCase()))return false;
 if(Array.isArray(shelf.matchGenres)&&!shelf.matchGenres.every(value=>ids.has(Number(value))))return false;
 if(Array.isArray(shelf.keywords)&&!shelf.keywords.some(value=>keywords.includes(String(value).toLowerCase())))return false;
 return true;
}
function recentFirst(items){return sortContent(items,'recentlyAdded');}
const HOME_SHELF_SORT_POLICY=Object.freeze({
 ...Object.fromEntries(HOME_GENRE_SHELVES.map(shelf=>[shelf.key,'release-quality'])),
 trending_movies:'provider-trending',
 popular_movies:'popularity-quality',
 popular_tv:'series-quality',
 new_releases:'catalogue-added',
 action_movies:'release-quality',scifi_movies:'release-quality',thriller_movies:'release-quality',comedy_movies:'release-quality',
 popular_anime:'popularity-quality',airing_anime:'release-quality',top_rated_movies:'rating-quality',kdramas:'release-quality',cdramas:'release-quality'
});
function dateScore(value){const text=String(value||'').trim();if(!text)return 0;const dateOnly=/^(\d{4})-(\d{2})-(\d{2})$/.exec(text);if(dateOnly){const year=Number(dateOnly[1]),month=Number(dateOnly[2]),day=Number(dateOnly[3]);if(month<1||month>12||day<1||day>31)return 0;const time=Date.UTC(year,month-1,day),check=new Date(time);if(check.getUTCFullYear()!==year||check.getUTCMonth()!==month-1||check.getUTCDate()!==day)return 0;return Number.isFinite(time)?time:0;}const time=Date.parse(text);return Number.isFinite(time)?time:0;}
function dateOnly(value){const text=String(value||'').trim();if(!text)return '';const score=dateScore(text);if(!score)return '';return new Date(score).toISOString().slice(0,10);}
function releaseDateMetadata(item){
 const type=String(item?.type||item?.media_type||'movie').toLowerCase();
 const candidates=type==='movie'?[['release_date',item?.release_date],['releaseDate',item?.releaseDate]]:[['first_air_date',item?.first_air_date],['firstAirDate',item?.firstAirDate],['release_date',item?.release_date],['releaseDate',item?.releaseDate],['air_date',item?.air_date]];
 for(const [field,value] of candidates){const normalized=dateOnly(value);if(normalized)return {date:normalized,score:dateScore(normalized),kind:type==='movie'?'original_release':'series_or_season_premiere',source:field,verified:true};}
 return {date:'',score:0,kind:type==='movie'?'original_release':'series_or_season_premiere',source:'',verified:false};
}
function catalogueAdditionMetadata(item){
 const candidates=[['catalogue_added_at',item?.catalogue_added_at],['catalogueAddedAt',item?.catalogueAddedAt],['added_at',item?.added_at],['addedAt',item?.addedAt],['date_added',item?.date_added],['dateAdded',item?.dateAdded],['created_at',item?.created_at],['createdAt',item?.createdAt],['published_at',item?.published_at],['publishedAt',item?.publishedAt]];
 for(const [field,value] of candidates){const normalized=dateOnly(value);if(normalized)return {date:normalized,score:dateScore(normalized),kind:'catalogue_addition',source:field,verified:true};}
 return {date:'',score:0,kind:'catalogue_addition',source:'',verified:false};
}
function releaseScore(item){return releaseDateMetadata(item).score;}
function catalogueAddedScore(item){return catalogueAdditionMetadata(item).score;}
function qualityScore(item){const rating=Number(item?.rating??item?.vote_average)||0;const votes=Number(item?.vote_count)||0;const popularity=Number(item?.popularity)||0;return rating*100000+Math.log10(votes+1)*1000+Math.log10(popularity+1)*10;}
function homeShelfEligible(key,item){
 if(!item||!hasArtwork(item))return false;
 const type=String(item.type||item.media_type||'').toLowerCase();
 if(key==='popular_tv'||key==='crime_tv'||key==='drama_tv'||key==='family_tv'||key==='mystery_tv'||key==='romance_tv'||key==='documentary_tv'||key==='animation_tv'||key==='scifi_tv'||key==='action_tv')return ['tv','series'].includes(type);
 if(key==='popular_anime'||key==='airing_anime')return isAnimeTitle(item);
 if(key==='kdramas')return ['tv','series'].includes(type)&&homeLanguage(item)==='ko';
 if(key==='cdramas')return ['tv','series'].includes(type)&&homeLanguage(item)==='zh';
 if(key==='new_releases')return ['movie','tv','series'].includes(type);
 if(key==='trending_movies'||key==='popular_movies'||key==='top_rated_movies'||key==='action_movies'||key==='scifi_movies'||key==='thriller_movies'||key==='comedy_movies')return type==='movie';
 const shelf=HOME_GENRE_SHELVES.find(entry=>entry.key===key);
 return shelf?homeCategoryMatches(item,shelf):true;
}
function sortHomeShelfItems(key,items){
 const policy=HOME_SHELF_SORT_POLICY[key]||'recentlyAdded';
 const source=uniqueTitles((Array.isArray(items)?items:[]).filter(item=>homeShelfEligible(key,item)));
 if(policy==='provider-trending')return source;
 if(policy==='catalogue-added'){
  const cutoff=Date.now()-120*24*60*60*1000;
  const datedAdditions=source.filter(item=>{const added=catalogueAddedScore(item);return added>0&&added<=Date.now()&&added>=cutoff;});
  if(datedAdditions.length)return datedAdditions.sort((a,b)=>catalogueAddedScore(b)-catalogueAddedScore(a)||qualityScore(b)-qualityScore(a)||homeContentIdentity(a).localeCompare(homeContentIdentity(b)));
  // The provider does not expose a catalogue-ingestion timestamp for every
  // record. In that case use verified recent release dates, never arbitrary
  // old catalogue items or fabricated addition timestamps.
  return source.filter(item=>{const released=releaseScore(item);return released>0&&released<=Date.now()&&released>=cutoff;})
   .sort((a,b)=>releaseScore(b)-releaseScore(a)||qualityScore(b)-qualityScore(a)||homeContentIdentity(a).localeCompare(homeContentIdentity(b)));
 }
 if(policy==='popularity-quality')return source.sort((a,b)=>(Number(b.popularity)||0)-(Number(a.popularity)||0)||qualityScore(b)-qualityScore(a)||homeContentIdentity(a).localeCompare(homeContentIdentity(b)));
 if(policy==='series-quality'||policy==='rating-quality')return source.sort((a,b)=>qualityScore(b)-qualityScore(a)||releaseScore(b)-releaseScore(a)||homeContentIdentity(a).localeCompare(homeContentIdentity(b)));
 if(policy==='release-quality'){
  const dated=source.filter(item=>releaseScore(item)>0&&releaseScore(item)<=Date.now()).sort((a,b)=>releaseScore(b)-releaseScore(a)||qualityScore(b)-qualityScore(a)||homeContentIdentity(a).localeCompare(homeContentIdentity(b)));
  const undated=source.filter(item=>!releaseScore(item)||releaseScore(item)>Date.now()).sort((a,b)=>qualityScore(b)-qualityScore(a)||homeContentIdentity(a).localeCompare(homeContentIdentity(b)));
  return [...dated,...undated];
 }
 return sortContent(source,policy);
}
function homeCurationReport(home=state.home){
 const titles={trending_movies:'Trending now',popular_movies:'Popular films',popular_tv:'Series worth the spiral',new_releases:'New in the catalogue',top_rated_movies:'Top rated',kdramas:'K-Dramas',cdramas:'C-Dramas'};
 return HOME_SHELF_ORDER.map(key=>{
  const configured=HOME_GENRE_SHELVES.find(entry=>entry.key===key);
  const raw=key==='kdramas'?state.kdramas:key==='cdramas'?state.cdramas:key==='popular_anime'?state.animeBest:home?.rails?.[key]?.results||[];
  const eligible=sortHomeShelfItems(key,raw);
  return {key,name:titles[key]||configured?.title||key,policy:HOME_SHELF_SORT_POLICY[key]||'recentlyAdded',eligible:eligible.length,displayed:Math.min(homeRailLimit,eligible.length),examples:eligible.slice(0,3).map(item=>({title:item.title||item.name,release:item.release_date||item.first_air_date||'',catalogueAdded:item.catalogue_added_at||item.added_at||'',type:item.type||item.media_type}))};
 });
}
const HOME_LANGUAGE_PRIORITY=Object.freeze({en:0,ta:1,hi:2,ko:3,ja:4,zh:5});
let homeExposureCounts=new Map();
let homeExposureLanguages=new Set();
const homePreparedSelections=new Map();
function preparedHomeItems(key,items){
 if(homeWarmupReady&&homePreparedSelections.has(key))return homePreparedSelections.get(key);
 const selected=diverseHomeItems(key,items);
 if(homeWarmupReady)homePreparedSelections.set(key,selected);
 return selected;
}
function homeContentIdentity(item){return `${String(item?.type||item?.media_type||'movie').toLowerCase()}:${String(item?.id||'')}`;}
function homeLanguage(item){return String(item?.original_language||item?.originalLanguage||'').toLowerCase().split(/[-_]/)[0]||'other';}
function diverseHomeItems(key,items){
  // Diversity must never reorder a category's semantic ranking. The previous
  // exposure/language loop could move older English titles ahead of newer
  // verified releases and make every rail look like a global recommendation
  // list. Keep the category's own provider/ranking order and only deduplicate.
  const ordered=sortHomeShelfItems(key,uniqueTitles(items)).slice(0,homeRailLimit);
  for(const item of ordered){
    const id=homeContentIdentity(item);
    homeExposureCounts.set(id,(homeExposureCounts.get(id)||0)+1);
    homeExposureLanguages.add(homeLanguage(item));
  }
  return ordered;
}
const titleKey=item=>String(typeof item==='string'?item:item?.title||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
// Kids is a curated lane, not a fuzzy search result.  Only these actual
// franchise entries can be rendered there; the year guard prevents unrelated
// same-name works (for example the 2009 "Moana") from slipping through.
const KIDS_APPROVED_TITLES=new Set([...KIDS_QUERIES,'Moana 2','Cars 2','Cars 3','Cars on the Road','Toy Story 2','Toy Story 3','Toy Story 4','Toy Story 5','Toy Story That Time Forgot','How to Train Your Dragon 2','How to Train Your Dragon: The Hidden World','How to Train Your Dragon: Homecoming','Kung Fu Panda 2','Kung Fu Panda 3','Kung Fu Panda 4','The Incredibles 2','Finding Dory'].map(titleKey));
const KIDS_AMBIGUOUS_YEARS={moana:new Set(['2016']),'moana 2':new Set(['2024']),cars:new Set(['2006']),'cars 2':new Set(['2011']),'cars 3':new Set(['2017']),'cars on the road':new Set(['2022']),'toy story':new Set(['1995']),'toy story 2':new Set(['1999']),'toy story 3':new Set(['2010']),'toy story 4':new Set(['2019']),'toy story 5':new Set(['2026']),'toy story that time forgot':new Set(['2014']),'how to train your dragon':new Set(['2010']),'how to train your dragon 2':new Set(['2014']),'how to train your dragon the hidden world':new Set(['2019']),'how to train your dragon homecoming':new Set(['2019']),'ben 10':new Set(['2005','2016']),'jackie chan adventures':new Set(['2000']),'dragon booster':new Set(['2004']),'kung fu panda':new Set(['2008']),'kung fu panda 2':new Set(['2011']),'kung fu panda 3':new Set(['2016']),'kung fu panda 4':new Set(['2024']),'the incredibles':new Set(['2004']),'the incredibles 2':new Set(['2018']),'finding nemo':new Set(['2003']),'finding dory':new Set(['2016']),'lilo and stitch':new Set(['2002','2025']),zootopia:new Set(['2016']),'the bad guys':new Set(['2022']),elio:new Set(['2025']),'dog man':new Set(['2025']),wolfwalkers:new Set(['2020']),'the red turtle':new Set(['2016'])};
const isApprovedKidsTitle=item=>{const title=titleKey(item);const allowedYears=KIDS_AMBIGUOUS_YEARS[title];const year=String(item?.year||item?.release_date||item?.releaseYear||'').slice(0,4);return !item?.adult&&KIDS_APPROVED_TITLES.has(title)&&(!allowedYears||allowedYears.has(year));};
const canonicalTitleIdentity=item=>{const type=String(item?.type||item?.media_type||'movie').toLowerCase()==='series'?'tv':String(item?.type||item?.media_type||'movie').toLowerCase();const id=String(item?.id??'').trim();return id?`${type}:${id}`:`title:${titleKey(item)}`;};
const uniqueTitles=items=>[...new Map(unique(items).map(item=>[canonicalTitleIdentity(item),item])).values()];
const isSupplemental=item=>/\b(making of|behind the scenes|behind & beyond|featurette|documentary|the search for|revisited)\b/i.test(`${item.title||''} ${item.overview||''}`);
const isFamilyAnimation=item=>KIDS_IDS.has(String(item.id))||classifyCatalogueItem(item)==='animation'||/\b(minions|monster|magic lamp|mario|pixar|disney|dreamworks|kung fu panda|zootopia|toy story|cars|moana|dragon|incredibles|finding nemo|lilo|dog man|bad guys|wolfwalkers|red turtle|boy and the heron)\b/i.test(`${item.title||''} ${item.overview||''}`);
const isKidsSafe=item=>!item?.adult&&isFamilyAnimation(item)&&!/\b(horror|terror|slasher|serial killer|murder|torture|sexual|erotic|drug|suicide|demon|chainsaw|attack on titan)\b/i.test(`${item?.title||''} ${item?.overview||''}`);
const isAnimeTitle=item=>{const title=titleKey(item);const known=ANIME_BEST_QUERIES.some(query=>{const key=titleKey(query);return title===key||title.startsWith(`${key} `)});return classifyCatalogueItem(item)==='anime'||known||/\b(fate (?:zero|stay night|apocrypha|grand order|kaleid|strange fake)|gundam|pokemon|pok mon)\b/i.test(title);};
const isVerifiedKidsItem=item=>{const genres=(Array.isArray(item?.genres)?item.genres:[]).map(genre=>String(genre).toLowerCase());const feedVerified=item?.__familyFeedVerified===true;const text=`${item?.title||''} ${item?.overview||''}`;return ['movie','tv'].includes(item?.type)&&!item?.adult&&(feedVerified||genres.includes('animation')&&genres.includes('family'))&&String(item?.original_language||'').toLowerCase()!=='ja'&&!isAnimeTitle(item)&&!isSupplemental(item)&&!/\b(horror|terror|slasher|serial killer|murder|torture|sexual|erotic|drug|suicide|demon|chainsaw)\b/i.test(text);};
const isLiveActionMovie=item=>item?.type==='movie'&&classifyCatalogueItem(item)!=='animation'&&!isFamilyAnimation(item)&&!isAnimeTitle(item)&&!isSupplemental(item);
// TV is a verified live-action series catalogue. Unknown/incomplete provider
// rows stay out until metadata positively classifies them as a series.
const isSeriesTitle=item=>['tv','series'].includes(item?.type)&&classifyCatalogueItem(item)==='series'&&!isAnimeTitle(item)&&!isKidsSafe(item)&&!isSupplemental(item);
async function enrichCatalogueItem(item){const key=`${item.type||'movie'}:${item.id}`;if(catalogueMetadataCache.has(key))return {...item,...catalogueMetadataCache.get(key)};if(hasCatalogueMetadata(item))return item;if(catalogueMetadataInflight.has(key))return catalogueMetadataInflight.get(key);const pending=api(`/api/details?id=${encodeURIComponent(item.id)}&type=${encodeURIComponent(item.type||'movie')}`).then(detail=>{const enriched={...item,genres:detail.genres||item.genres,original_language:detail.original_language||detail.originalLanguage||item.original_language,adult:detail.adult??item.adult,overview:detail.overview||item.overview,release_date:detail.release_date||detail.first_air_date||item.release_date,first_air_date:detail.first_air_date||detail.release_date||item.first_air_date,id:item.id,type:item.type||detail.type||'movie',poster:detail.poster||item.poster,backdrop:detail.backdrop||item.backdrop};if(hasCatalogueMetadata(enriched)){const metadata={genres:enriched.genres,original_language:enriched.original_language,overview:enriched.overview,adult:enriched.adult,release_date:enriched.release_date,first_air_date:enriched.first_air_date};catalogueMetadataCache.set(key,metadata);if(catalogueMetadataCache.size>600)catalogueMetadataCache.delete(catalogueMetadataCache.keys().next().value);return enriched;}return {...enriched,__catalogueMetadataUnavailable:true};}).catch(()=>({...item,__catalogueMetadataUnavailable:true})).finally(()=>catalogueMetadataInflight.delete(key));catalogueMetadataInflight.set(key,pending);return pending;}
function patchCatalogueReferences(items){if(!items.length)return;const resolved=new Map(items.map(item=>[`${item.type||'movie'}:${item.id}`,item]));const patch=list=>list.map(item=>resolved.get(`${item.type||'movie'}:${item.id}`)||item);if(state.home?.rails){const rails={...state.home.rails};for(const [key,rail] of Object.entries(rails))if(Array.isArray(rail?.results))rails[key]={...rail,results:patch(rail.results)};state.home={...state.home,rails};writeHomeSnapshot(window.localStorage,state.home);}for(const mode of ['live','series','anime','kids']){state.discovery[mode]=patch(state.discovery[mode]);state.cataloguePinned[mode]=patch(state.cataloguePinned[mode]);}state.dramas=patch(state.dramas);state.animeBest=patch(state.animeBest);state.kids=patch(state.kids);state.extras.live=patch(state.extras.live);}
async function resolveCatalogueItems(mode,items,{limit=Infinity,onBatch,accept=()=>true}={}){const type=mode==='live'?'movie':'tv';const candidates=unique(items.filter(item=>item?.id&&hasArtwork(item)&&item.type===type&&!isSupplemental(item)));const resolved=[];const detailBatchSize=48;for(let index=0;index<candidates.length&&resolved.length<limit;index+=detailBatchSize){const enriched=await Promise.all(candidates.slice(index,index+detailBatchSize).map(item=>mode==='anime'&&isAnimeTitle(item)?item:enrichCatalogueItem(item)));patchCatalogueReferences(enriched);const accepted=enriched.filter(item=>hasArtwork(item)&&matchesCatalogueMode(item,mode)&&accept(item));resolved.push(...accepted);if(accepted.length)onBatch?.(accepted);}return uniqueTitles(resolved).slice(0,limit);}
function catalogueCandidates(mode){const items=mode==='anime'?[...(state.animeBest||[]),...(state.home?.rails?.airing_anime?.results||[]),...(state.discovery.anime||[])]:mode==='series'?[...allHomeItems(state.home).filter(item=>item.type==='tv'),...(state.dramas||[]),...(state.discovery.series||[])]:[...allHomeItems(state.home).filter(item=>item.type==='movie'),...(state.extras.live||[]),...(state.discovery.live||[]),...fallback];return recentFirst(uniqueTitles(items.filter(item=>item.type===(mode==='live'?'movie':'tv')))).slice(0,72);}
function recentCatalogueFeedPath(mode,type,year=new Date().getFullYear(),page=1){const params=new URLSearchParams({page:String(page),type,year:String(year)});if(mode==='kids')params.set('genre','16,10751');if(mode==='anime')params.set('genre','16');return `/api/discover?${params}`;}
function hasReleasedByToday(item){const value=item.release_date||item.first_air_date||item.releaseDate||item.firstAirDate;if(!value)return true;const date=Date.parse(value);return !Number.isFinite(date)||date<=Date.now();}
async function loadRecentCatalogueReleases(mode,{priority=0,target=KIDS_INITIAL_COUNT}={}){
 target=Math.max(KIDS_INITIAL_COUNT,Number(target)||KIDS_INITIAL_COUNT);
 const types=mode==='kids'?['movie','tv']:[mode==='live'?'movie':'tv'];
 const currentYear=new Date().getFullYear();
 const pageCount=Math.min(4,Math.max(2,Math.ceil(target/20)+1));
 const fetchYear=async year=>{
  const requests=types.flatMap(type=>Array.from({length:pageCount},(_,index)=>({type,page:index+1})));
  const settled=await Promise.allSettled(requests.map(async({type,page})=>{const path=recentCatalogueFeedPath(mode,type,year,page);const data=await apiClient.request(path,{priority});contentCache.write(cacheableApiKey(path),data);return (Array.isArray(data.results)?data.results:[]).filter(item=>item?.id&&item.type===type&&!isSupplemental(item));}));
  return uniqueTitles(settled.flatMap(result=>result.status==='fulfilled'?result.value:[]));
 };
 const validate=async candidates=>{
  if(mode==='live'){
   // Discover already supplies genre ids, dates, posters, and titles. Accept the
   // verified rows immediately so the first 50 can render in the same launch
   // pass; detail enrichment remains available for rows that need classification.
   const normalized=candidates.map(normalize);
   const fast=normalized.filter(item=>hasArtwork(item)&&hasReleasedByToday(item)&&isVerifiedLiveActionMovie(item));
   if(fast.length>=target)return orderLiveCatalogue(uniqueTitles(fast)).slice(0,target);
   const verified=await resolveCatalogueItems(mode,normalized,{limit:target,accept:hasReleasedByToday});
   return orderLiveCatalogue(uniqueTitles([...fast,...verified].filter(hasArtwork))).slice(0,target);
  }
  const accepted=[];
  for(let offset=0;offset<candidates.length&&accepted.length<target;offset+=24){
   const wave=candidates.slice(offset,offset+24);
   if(mode==='kids'){
    accepted.push(...wave.map(item=>({...normalize(item),__familyFeedVerified:true})).filter(item=>hasReleasedByToday(item)&&isVerifiedKidsItem(item)));
   }else accepted.push(...(await resolveCatalogueItems(mode,wave,{limit:target-accepted.length})).filter(hasReleasedByToday));
  }
  return recentFirst(uniqueTitles(accepted.filter(hasArtwork))).slice(0,target);
 };
 const fresh=await fetchYear(currentYear);
 return validate(recentFirst(fresh));
}
const languageName=value=>({ta:'Tamil',tam:'Tamil',tamil:'Tamil',hi:'Hindi',hin:'Hindi',hindi:'Hindi',te:'Telugu',tel:'Telugu',ml:'Malayalam',mal:'Malayalam',kn:'Kannada',kan:'Kannada',en:'English',eng:'English'})[String(value||'').toLowerCase()]||String(value||'');
// Provider/server names are unreliable labels. Automatic language routing must
// use only structured audio-language metadata; actual HLS track metadata wins
// again once the manifest is loaded.
const sourceLanguages=sourceAudioLanguageHints;
function languageMatchesTrack(expected,track){const aliases={english:['en','eng','english'],hindi:['hi','hin','hindi'],tamil:['ta','tam','tamil'],telugu:['te','tel','telugu'],malayalam:['ml','mal','malayalam'],kannada:['kn','kan','kannada'],japanese:['ja','jpn','japanese'],korean:['ko','kor','korean'],spanish:['es','spa','spanish'],french:['fr','fra','fre','french'],german:['de','deu','ger','german'],arabic:['ar','ara','arabic'],chinese:['zh','zho','chi','chinese']};const normalize=value=>String(value||'').trim().toLowerCase().replaceAll('_','-');const expectedKey=normalize(languageName(expected));const candidates=aliases[expectedKey]||[expectedKey];const trackCode=normalize(track?.lang||track?.language).split('-')[0];if(candidates.includes(trackCode))return true;const trackName=normalize(track?.name);return candidates.some(code=>code.length>2&&new RegExp(`(^|[^a-z])${code}([^a-z]|$)`).test(trackName));}
function detectedAudioLanguage(track){const value=track?.lang||track?.language||track?.name||'';const normalized=String(value).trim().toLowerCase().split(/[-_]/)[0];return normalized?languageName(normalized):'';}
const isTamilTitle=item=>['ta','tam','tamil'].includes(String(item?.original_language||item?.originalLanguage||item?.language||'').toLowerCase());
function rawSourceLabel(source) { return String(source?.quality||source?.resolution||source?.label||'Auto'); }
function sourceLabel(source) {
  const raw=rawSourceLabel(source);
  const verified=String(source?.detectedAudioLanguage||'').trim();
  if(verified)return `${raw.replace(/\s*[|·]\s*(English|Hindi|Korean|Chinese|Japanese|Tamil|Telugu|Malayalam|Kannada)\b/ig,'').trim()} · ${verified} audio (stream metadata)`;
  const withoutClaim=raw.replace(/\s*[|·/]\s*(English|Hindi|Korean|Chinese|Japanese|Tamil|Telugu|Malayalam|Kannada)\b/ig,'').trim()||'Auto';
  return `${withoutClaim} · audio language unverified`;
}
function sourceDisplayLabel(source){
  return sourceLabel(source);
}
function normalizeQualityHeight(value){const height=Number(value)||0;return height>=3000?2160:height;}
function sourceQualityHeight(source){const pathHeight=Number(String(source?.url||'').match(/(?:^|\/)(2160|1440|1080|720|576|480|360)(?:p)?(?:\/|\.|$)/i)?.[1])||Number(String(source?.url||'').match(/(?:^|\/)(4080|4096|3840)(?:p)?(?:\/|\.|$)/i)?.[1])||0;const raw=pathHeight||Number(source?.qualityHeight)||Number(source?.resolutionHeight)||Number(String(source?.quality||source?.resolution||'').match(/(?:^|\D)(2160|1440|1080|720|576|480|360|4080|4096|3840)p?(?:\D|$)/i)?.[1])||0;return normalizeQualityHeight(raw);}
function sourceRenditionLabel(source){const pathHeight=sourceQualityHeight({url:source?.url});const apiLabel=sourceDisplayLabel(source);const apiHeight=sourceQualityHeight({quality:rawSourceLabel(source)});if(pathHeight&&apiHeight&&pathHeight!==apiHeight)return `${pathHeight}p route · API advertises ${apiLabel}`;if(pathHeight)return `${pathHeight}p route · ${apiLabel}`;return apiLabel;}
function sourceDisplayName(source){return String(source?.name||source?.provider||source?.server||'Playback source').trim();}
function sourceCopyType(source){const quality=String(source?.quality||source?.resolution||source?.label||'').toUpperCase();if(!quality)return '';if(/CAM|HDTS|TELESYNC|TELECINE/.test(quality))return 'CAM';if(/4K|2160|1080|720|HD|WEB|BLU.?RAY|BRRIP/.test(quality))return 'HD';return '';}
function sourceValidation(source,item,episode={}){return playbackSourceValidator.inspect(source,identityResolver.resolve(item,episode));}
function tvSeasons(item){return Array.isArray(item?.seasons)?item.seasons.filter(season=>Number(season?.season_number??season?.number)>0&&Number(season?.episode_count)>0):[];}
function activeTvSeason(item){const seasons=tvSeasons(item);return seasons.find(season=>Number(season.season_number??season.number)===Number(state.selectedSeason))||seasons[0]||null;}
function episodeBrowser(){const item=state.modal;const season=activeTvSeason(item);if(!season)return '';const seasonNumber=Number(season.season_number??season.number);const count=Math.max(0,Number(season.episode_count)||0);const selected=Math.min(Math.max(1,Number(state.selectedEpisode)||1),count||1);const seasons=tvSeasons(item);const episodes=Array.from({length:count},(_,index)=>{const episode=index+1;const active=episode===selected;return `<button class="episode-tile ${active?'active':''}" data-episode-choice="${episode}" aria-pressed="${active}"><span>Episode ${String(episode).padStart(2,'0')}</span>${active?'<b>Playing</b>':''}</button>`}).join('');return `<section class="episode-browser" aria-label="Episode picker"><div class="episode-browser-head"><div><span class="eyebrow">Episodes</span><h3>${esc(season.name||`Season ${seasonNumber}`)}</h3></div><label class="season-select"><span>Season</span><select data-season-choice>${seasons.map(current=>{const value=Number(current.season_number??current.number);return `<option value="${value}" ${value===seasonNumber?'selected':''}>${esc(current.name||`Season ${value}`)} · ${Number(current.episode_count)} eps</option>`}).join('')}</select></label></div><div class="episode-status"><span>Season ${seasonNumber} · Episode ${selected} of ${count}</span>${selected<count?`<button data-next-episode="${selected+1}">Next episode ${String(selected+1).padStart(2,'0')}</button>`:'<span>Season complete</span>'}</div><div class="episode-grid">${episodes}</div></section>`;}
function injectEpisodeBrowser(){if(state.page!=='watch'||state.modal?.type!=='tv')return;const frame=document.querySelector('.watch-frame');if(!frame||document.querySelector('.detail-episodes'))return;const episodes=detailEpisodeBrowser();if(episodes)frame.insertAdjacentHTML('afterend',episodes);const info=document.querySelector('.movie-info');const cast=castGallery();if(info&&cast&&!document.querySelector('.cast-gallery'))info.insertAdjacentHTML('afterend',cast);syncNowPlayingEpisode();}
function castImage(person){const image=String(person?.profile_path||person?.profile||person?.image||person?.avatar||'').trim();if(/^https?:\/\//i.test(image))return image;if(image.startsWith('/'))return `https://image.tmdb.org/t/p/w342${image}`;return '';}
function seasonCredits(){const season=activeTvSeason(state.modal);const seasonCredits=season?.credits||{};const itemCredits=state.modal?.credits||{};const cast=season?.cast||seasonCredits.cast||state.modal?.cast||itemCredits.cast||[];const crew=season?.crew||seasonCredits.crew||state.modal?.crew||itemCredits.crew||[];return {cast:Array.isArray(cast)?cast:[],crew:Array.isArray(crew)?crew:[]};}
function creditPeople(people){return people.map(person=>typeof person==='string'?{name:person}:person).filter(person=>person?.name);}
function creditRow(people,kind){return `<div class="cast-gallery-row">${people.map(person=>{const name=String(person.name);const image=castImage(person);const role=kind==='cast'?(person.character||person.role||'Cast'):person.job||person.department||person.role||'Crew';return `<article class="cast-person">${image?`<img loading="eager" fetchpriority="high" decoding="async" src="${esc(image)}" alt="${esc(name)}" onerror="this.style.display='none'">`:`<span class="cast-fallback" aria-hidden="true">${esc(name.slice(0,1).toUpperCase())}</span>`}<b>${esc(name)}</b><small>${esc(role)}</small></article>`}).join('')}</div>`;}
function castGallery(){const credits=seasonCredits();const cast=creditPeople(credits.cast);const crew=creditPeople(credits.crew);if(!cast.length&&!crew.length)return '';const season=activeTvSeason(state.modal);const scope=season?`Season ${Number(season.season_number??season.number)} credits`:'Title credits';return `<section class="cast-gallery" aria-label="Cast and crew"><div class="detail-section-head"><div><span class="eyebrow">Cast & crew</span><h2>${esc(scope)}</h2></div><span>${cast.length+crew.length} credited</span></div>${cast.length?`<div class="cast-gallery-subhead">Cast <span>${cast.length}</span></div>${creditRow(cast,'cast')}`:''}${crew.length?`<div class="cast-gallery-subhead">Crew <span>${crew.length}</span></div>${creditRow(crew,'crew')}`:''}</section>`;}
function episodeStill(episode){const raw=String(episode?.still_path||episode?.still||'').trim();if(!raw)return '';return cachedImageUrl(raw.startsWith('/')?`https://image.tmdb.org/t/p/w780${raw}`:raw);}
function selectedEpisodeRecord(item=state.modal){
  if(item?.type!=='tv')return null;
  const season=tvSeasons(item).find(entry=>Number(entry.season_number??entry.number)===Number(state.selectedSeason));
  return season?findSeasonEpisode(season,Number(state.selectedEpisode)):null;
}
function episodeReleaseDate(episode){return String(episode?.air_date||episode?.airDate||episode?.release_date||episode?.releaseDate||'').trim();}
function episodeIsScheduledForFuture(episode,now=Date.now()){
  const date=episodeReleaseDate(episode);
  if(!date)return false;
  const day=Date.parse(`${date.slice(0,10)}T00:00:00`);
  return Number.isFinite(day)&&day>now;
}
function scheduledEpisodeMessage(episode){
  const date=episodeReleaseDate(episode);
  if(!date)return 'This episode is not available yet.';
  const parsed=Date.parse(`${date.slice(0,10)}T00:00:00`);
  const formatted=Number.isFinite(parsed)?new Intl.DateTimeFormat(undefined,{year:'numeric',month:'short',day:'numeric'}).format(parsed):date;
  return `This episode is scheduled for ${formatted}.`;
}
function scheduledEpisodeLabel(episode){
  if(!episodeIsScheduledForFuture(episode))return '';
  const date=episodeReleaseDate(episode),parsed=Date.parse(`${date.slice(0,10)}T00:00:00`);
  const formatted=Number.isFinite(parsed)?new Intl.DateTimeFormat(undefined,{year:'numeric',month:'short',day:'numeric'}).format(parsed):date;
  return `Unreleased · ${formatted}`;
}
function scheduledEpisodeDateLabel(episode){return scheduledEpisodeLabel(episode).replace(/^Unreleased\s*·\s*/,'');}
async function loadSeasonEpisodes(seasonNumber,{renderLifecycle=true}={}){const item=state.modal;if(item?.type!=='tv'||!item?.id)return;const season=tvSeasons(item).find(entry=>Number(entry.season_number??entry.number)===Number(seasonNumber));if(!season||Array.isArray(season.episodes)&&season.episodes.length)return;const titleId=String(item.id);const path=`/api/season?id=${encodeURIComponent(item.id)}&season=${encodeURIComponent(seasonNumber)}&type=tv`;const cached=contentCache.read(cacheableApiKey(path));if(cached?.value?.episodes?.length){state.modal={...state.modal,seasons:state.modal.seasons.map(entry=>Number(entry.season_number??entry.number)===Number(seasonNumber)?{...entry,...cached.value}:entry)};state.episodeLoading=false;if(renderLifecycle)render();if(!cached.stale)return;}else{state.episodeLoading=true;if(renderLifecycle)render();}try{const data=await api(path,{onCacheRefresh:fresh=>{if(String(state.modal?.id)!==titleId)return;state.modal={...state.modal,seasons:state.modal.seasons.map(entry=>Number(entry.season_number??entry.number)===Number(seasonNumber)?{...entry,...fresh}:entry)};if(state.page==='detail'&&renderLifecycle)render();else refreshEpisodeBrowser();}});if(String(state.modal?.id)!==titleId)return;const episodes=Array.isArray(data?.episodes)?data.episodes:[];state.modal={...state.modal,seasons:state.modal.seasons.map(entry=>Number(entry.season_number??entry.number)===Number(seasonNumber)?{...entry,...data,episodes}:entry)};}catch{if(String(state.modal?.id)===titleId&&!cached?.value)toast('Episode artwork could not be loaded right now.');}finally{if(String(state.modal?.id)===titleId){state.episodeLoading=false;if(renderLifecycle)render();else refreshEpisodeBrowser();}}}
function episodeViewPreference(){try{return localStorage.getItem('spicexl:episode-view-v1')||''}catch{return ''}}
function defaultEpisodeView(){const saved=episodeViewPreference();return saved==='list'||saved==='grid'?saved:(matchMedia('(max-width:700px)').matches?'list':'grid')}
function episodeIsActuallyPlaying(seasonNumber,number){const video=document.querySelector('.watch-frame video');return state.page==='watch'&&Boolean(state.currentSource)&&state.playbackStatus==='playing'&&video&&!video.paused&&video.readyState>=2&&Number(state.selectedSeason)===seasonNumber&&Number(state.selectedEpisode)===number}
function detailEpisodeBrowser(){
  const item=state.modal,seasons=tvSeasons(item);
  if(item?.type!=='tv'||!seasons.length)return '';
  const season=activeTvSeason(item),seasonNumber=Number(season.season_number??season.number),count=Math.max(0,Number(season.episode_count)||0);
  const supplied=seasonEpisodes(season),selected=Math.min(Math.max(1,Number(state.selectedEpisode)||1),Math.max(1,count));
  const showFacts=episodeSeriesFacts(item,seasons,season).map(fact=>fact.label==='Original language'?{...fact,value:languageName(fact.value)}:fact);
  const cards=state.episodeLoading&&!supplied.length
    ?Array.from({length:Math.min(count,5)},(_,index)=>`<div class="detail-episode episode-skeleton" aria-hidden="true"><span class="episode-art"><span class="episode-number">EP ${String(index+1).padStart(2,'0')}</span></span><span class="episode-copy"><i></i><i></i><i></i></span></div>`).join('')
    :Array.from({length:count},(_,index)=>{
      const number=index+1,info=findSeasonEpisode(season,number)||{},title=info.name||info.title||`Episode ${String(number).padStart(2,'0')}`;
      const overview=String(info.overview||info.description||'').trim(),ratingValue=Number(info.vote_average??info.rating),rating=Number.isFinite(ratingValue)&&ratingValue>0?ratingValue:null;
       const still=episodeStill(info),active=number===Number(state.selectedEpisode),playing=active&&episodeIsActuallyPlaying(seasonNumber,number),scheduled=scheduledEpisodeLabel(info);
      const watched=Boolean(state.shelf.watchedEpisodes?.[`${item.id}:s${seasonNumber}:e${number}`]);
      const progressValue=Number(state.shelf.episodeProgress?.[`${item.id}:s${seasonNumber}:e${number}`]);
      const progress=Number.isFinite(progressValue)?Math.max(0,Math.min(100,progressValue)):0;
      const eager=number<=8?'eager':'lazy';
      const search=`${number} ${title} ${overview}`.toLocaleLowerCase();
       const status=scheduled?`<span class="episode-release-status" aria-label="Unreleased">Unreleased</span><span class="episode-release-date"><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>${esc(scheduledEpisodeDateLabel(info))}</span>`:playing?'<span class="episode-playing-badge">Playing</span>':active&&state.playbackStatus==='failed'?'<span class="episode-playing-badge episode-unavailable">Unavailable</span>':'';
       return `<button type="button" class="detail-episode ${active?'active':''} ${playing?'is-playing':''} ${scheduled?'is-scheduled':''}" data-episode-choice="${number}" data-episode-season-number="${seasonNumber}" data-search-text="${esc(search)}" aria-pressed="${active}" aria-label="${scheduled?`${esc(title)}, unreleased ${esc(scheduled)}`:`Play episode ${number}: ${esc(title)}`}" ${scheduled?'disabled':''}><span class="episode-art">${still?`<img loading="${eager}" fetchpriority="${number<=8?'high':'auto'}" decoding="async" src="${esc(still)}" alt="" onerror="this.closest('.episode-art')?.classList.add('is-fallback');this.remove()">`:''}<span class="episode-number">EP ${String(number).padStart(2,'0')}</span></span><span class="episode-copy"><span class="episode-row-heading"><b>${esc(title)}</b></span>${status}${overview?`<em>${esc(overview)}</em>`:''}<span class="episode-facts">${rating!==null?`<strong>★ ${rating.toFixed(1)}</strong>`:''}${watched?'<span>Watched</span>':''}</span>${progress>0&&progress<100?`<span class="episode-progress" aria-label="${Math.round(progress)} percent watched"><i style="width:${progress}%"></i></span>`:''}</span></button>`;
    }).join('');
  const prev=adjacentEpisode(seasons,seasonNumber,selected,-1),next=adjacentEpisode(seasons,seasonNumber,selected,1);
  const selectedInfo=findSeasonEpisode(season,selected),episodeTitle=selectedInfo?.name||selectedInfo?.title||`Episode ${selected}`;
  const seasonOptions=seasons.map(current=>{const number=Number(current.season_number??current.number);return `<option value="${number}" ${number===seasonNumber?'selected':''}>${esc(current.name||`Season ${number}`)}</option>`}).join('');
  const episodeOptions=Array.from({length:count},(_,index)=>{const number=index+1,info=findSeasonEpisode(season,number),title=info?.name||info?.title,scheduled=scheduledEpisodeLabel(info);return `<option value="${number}" ${number===selected?'selected':''} ${scheduled?'disabled':''}>Episode ${number}${title?`: ${esc(title)}`:''}${scheduled?` — ${esc(scheduled)}`:''}</option>`}).join('');
  const facts=showFacts.map(({label,value})=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('');
  return `<section class="detail-episodes" data-episode-browser data-episode-view="${defaultEpisodeView()}" aria-label="Seasons and episodes"><div class="detail-section-head"><div><span class="eyebrow">Episodes</span><h2>${esc(season.name||`Season ${seasonNumber}`)}</h2></div><label class="autoplay-next-setting"><input type="checkbox" data-autoplay-next ${state.autoplayNext?'checked':''}><span>Autoplay next episode</span></label></div><div class="episode-browser-tools"><label class="episode-search"><input type="search" data-episode-search aria-label="Search episodes" placeholder="Search episodes…" autocomplete="off"><button type="button" data-episode-search-clear aria-label="Clear episode search" hidden>×</button></label><div class="episode-view-switch" role="group" aria-label="Episode layout"><button type="button" data-episode-view-choice="list" aria-pressed="${defaultEpisodeView()==='list'}"><span aria-hidden="true">☷</span><span>List</span></button><button type="button" data-episode-view-choice="grid" aria-pressed="${defaultEpisodeView()==='grid'}"><span aria-hidden="true">▦</span><span>Grid</span></button></div></div><div class="episode-selectors"><label><span>Season</span><select data-episode-season aria-label="Choose season">${seasonOptions}</select></label><label><span>Episode</span><select data-episode-select aria-label="Choose episode">${episodeOptions}</select></label></div><div class="episode-navigation"><button type="button" data-episode-step="-1" ${prev?'':'disabled'} aria-label="Previous episode">‹ <span>Previous</span></button><span data-episode-nav-label>Season ${seasonNumber} · Episode ${selected} of ${count}</span><button type="button" data-episode-step="1" ${next?'':'disabled'} aria-label="Next episode"><span>Next</span> ›</button></div><div class="detail-episode-grid" aria-busy="${state.episodeLoading}">${cards}</div><p class="episode-empty" data-episode-empty hidden>No episodes match that search.</p><section class="episode-show-details" aria-label="Show details"><h3>Show details</h3><dl>${facts}</dl></section></section>`;
}
function activeEpisodeDetails(){const item=state.modal;const season=activeTvSeason(item);if(item?.type!=='tv'||!season)return null;const seasonNumber=Number(season.season_number??season.number);const episodeNumber=Math.max(1,Number(state.selectedEpisode)||1);const supplied=Array.isArray(season.episodes)?season.episodes:Array.isArray(season.items)?season.items:[];const episode=supplied.find(entry=>Number(entry.episode_number??entry.number)===episodeNumber)||{};return {seasonNumber,episodeNumber,title:episode.name||episode.title||`Episode ${String(episodeNumber).padStart(2,'0')}`,overview:episode.overview||episode.description||''};}
function activeEpisodeLabel(){const episode=activeEpisodeDetails();if(!episode)return '';const number=`Episode ${String(episode.episodeNumber).padStart(2,'0')}`;const isGeneric=episode.title.trim().toLowerCase()===number.toLowerCase();return `Season ${episode.seasonNumber} · ${number}${isGeneric?'':` — ${episode.title}`}`;}
function rememberPlaybackContext(){if(!state.modal?.id)return;const episode=activeEpisodeDetails();const genres=Array.isArray(state.modal.genres)?state.modal.genres:(state.modal.category||'').split(' / ').filter(Boolean);state.shelf.playbackContext={...(state.shelf.playbackContext||{}),[state.modal.id]:{season:episode?.seasonNumber||null,episode:episode?.episodeNumber||null,episodeTitle:episode?.title||'',episodeOverview:episode?.overview||'',seasonCount:tvSeasons(state.modal).length,genres,updatedAt:Date.now()}};writeShelf();}
function syncNowPlayingEpisode(){const label=activeEpisodeLabel();if(!label)return;const title=document.querySelector('.watch-top h2');if(title)title.textContent=state.modal?.title||'Series';const route=document.querySelector('.watch-route');if(route)route.textContent=label;const playerTitle=document.querySelector('.player-title span:last-child');if(playerTitle)playerTitle.textContent=label;}
function refreshEpisodeBrowser(){const section=document.querySelector('[data-episode-browser]');if(!section)return;const holder=document.createElement('div');holder.innerHTML=detailEpisodeBrowser();const replacement=holder.firstElementChild;if(replacement)section.replaceWith(replacement);}
function chooseEpisode(seasonNumber,number){const seasons=tvSeasons(state.modal);const season=seasons.find(entry=>Number(entry.season_number??entry.number)===Number(seasonNumber));if(!season||!Number.isInteger(Number(number))||Number(number)<1||Number(number)>Number(season.episode_count))return;const seasonChanged=Number(state.selectedSeason)!==Number(seasonNumber);const activeRoute=state.pendingSource||state.currentSource;if(activeRoute)state.preferredEpisodeSourceKey=sourcePreferenceKey(activeRoute);clearNextEpisodePrompt();state.selectedSeason=Number(seasonNumber);state.selectedEpisode=Number(number);state.currentSource=null;state.playbackError=null;state.sourceFailures.clear();if(seasonChanged)void loadSeasonEpisodes(state.selectedSeason,{renderLifecycle:false}).then(refreshEpisodeBrowser);if(state.page==='detail'){render();return;}refreshEpisodeBrowser();void scanServers(true);}
function card(item, delay=0, scope='',{checkAvailability=true}={}) { item=normalize(item); if(isProviderless(item))return ''; if(checkAvailability)queueProviderAvailability(item); if(!hasArtwork(item))return ''; const saved=shelfHas('watchlist',item.id); const catalogue=state.page==='movies'; const detailRelated=scope==='detail-related'; const priorityHomeImage=state.page==='home'&&delay<420; const priorityCatalogueImage=catalogue&&delay<144; const removable=state.page==='library'&&['pending','watched'].includes(state.libraryTab); const key=`${state.page}:${scope?`${scope}:`:''}${item.type||'movie'}:${item.id}`; const returnPage=state.page||'home'; const returnCatalogue=state.catalogue||''; const returnLibraryTab=state.libraryTab||''; const libraryAction=removable?`<button class="card-remove" data-shelf-remove="${esc(item.id)}" data-shelf-bucket="${esc(state.libraryTab)}" aria-label="Remove ${esc(item.title)} from ${esc(state.libraryTab)}">${icon('trash',16)}</button>`:`<button class="card-save ${saved?'saved':''}" data-shelf-toggle="${esc(item.id)}" data-type="${esc(item.type||'movie')}" aria-label="${saved?'Remove from':'Add to'} watchlist" aria-pressed="${saved}">${saved?'✓':'+'}</button>`; const eager=priorityHomeImage||priorityCatalogueImage||detailRelated; const imageLoading=eager?'eager':posterAttributes.loading; const imagePriority=eager?'high':catalogue?'auto':posterAttributes.fetchpriority; return `<article class="card ${catalogue?'catalogue-card':''}" data-card-key="${esc(key)}"${catalogue?'':` style="animation-delay:${delay}ms"`}><button class="card-open" data-open="${esc(item.id)}" data-type="${esc(item.type||'movie')}" data-return-page="${esc(returnPage)}" data-return-catalogue="${esc(returnCatalogue)}" data-return-library-tab="${esc(returnLibraryTab)}"><div class="poster" data-title="${esc(item.title)}"><img loading="${imageLoading}" decoding="async" fetchpriority="${imagePriority}" src="${esc(item.poster)}" alt="${esc(item.title)} poster" onload="this.closest('.poster')?.classList.add('is-ready')" onerror="this.closest('.poster')?.classList.add('is-fallback');this.remove()"><span class="poster-loading-orb" aria-hidden="true"><i></i></span><span class="rating">★ ${esc(item.rating)}</span><span class="play-dot">${icon('play',14)}</span></div><h3>${esc(item.title)}</h3><small>${esc(item.year)} · ${esc(item.type||'movie')}</small></button>${libraryAction}</article>`; }
function section(title,note,items,opts={}) { const shelfKey=opts.key||({'Trending now':'trending_movies','Popular films':'popular_movies','Series worth the spiral':'popular_tv','New in the catalogue':'new_releases','Action':'action_movies','Science fiction':'scifi_movies','Thrillers':'thriller_movies'}[title]); const list=state.page==='home'&&shelfKey?preparedHomeItems(shelfKey,items):sortHomeShelfItems(shelfKey,unique(items)).slice(0,homeRailLimit); if(!list.length&&!opts.allowEmpty)return ''; const scope=opts.key||titleKey(title); if(state.page==='home'&&!homeWarmupReady&&innerWidth<=820&&!homeShelfHydrationScheduled){homeShelfHydrationScheduled=true;requestAnimationFrame(()=>{homeShelfHydrationScheduled=false;observeHomeShelvesNearViewport();});} const empty=list.length?'':`<div class="empty home-shelf-empty-rail" data-home-empty="true">No verified titles are available in this snapshot. SpiceXL will retry this rail in the background.</div>`; const initial=list.slice(0,homeDomCardLimit()); return `<section class="section"${shelfKey?` data-home-shelf="${esc(shelfKey)}" data-home-scope="${esc(scope)}" data-home-total="${list.length}"`:''}><div class="section-head"><div><h2 class="section-title">${esc(title)}</h2><p class="section-note">${esc(note)}</p></div>${opts.grid?'<button class="view-button" data-nav="movies">Open catalogue →</button>':''}</div><div class="${opts.grid?'grid':'rail'}" data-home-total="${list.length}" data-home-render-limit="${initial.length}">${list.length?initial.map((x,i)=>card(x,i*35,scope,{checkAvailability:false})).join(''):empty}</div></section>`; }
function brandLockup() { return `<span class="brand-symbol" aria-hidden="true"><img src="assets/spicexl-brand-mark.png" alt=""></span><span class="brand-name"><b>Spice</b><i>XL</i></span>`; }
function mobileBottomNav(){const tabs=[['home','Home'],['live','Movies'],['series','TV'],['anime','Anime'],['kids','Kids']];return `<nav class="mobile-bottom-nav" aria-label="Primary navigation">${tabs.map(([key,label])=>{const active=key==='home'?state.page==='home':state.page==='movies'&&state.catalogue===key;return key==='home'?`<button data-nav="home" class="${active?'active':''}" aria-current="${active?'page':'false'}">${navIcon(key)}<span>${label}</span></button>`:`<button data-catalogue="${key}" class="${active?'active':''}" aria-current="${active?'page':'false'}">${navIcon(key==='live'?'movies':key==='series'?'tv':key)}<span>${label}</span></button>`}).join('')}</nav>`;}
function pageLoadingState(){
 // Home and catalogue views render their own non-blocking skeleton/indicator.
 // Keeping this layer empty prevents a fixed modal from covering cached cards
 // while background revalidation or the next batch is in flight.
 return '';
}
function pageLoadingOverlay(){const label=pageLoadingState();return label?`<div class="page-loading-overlay" role="status" aria-live="polite" aria-label="${esc(label)}"><div class="page-loading-card"><span class="spinner" aria-hidden="true"></span><b>${esc(label)}</b><small>Please wait while the page settles.</small></div></div>`:'';}
function syncPageLoadingOverlay(){const shell=document.querySelector('.app-shell');if(!shell)return;shell.querySelector('.page-loading-overlay')?.remove();const markup=pageLoadingOverlay();if(markup)shell.insertAdjacentHTML('beforeend',markup);}
function shell(content) { const detail=state.page==='detail'; const preparing=state.loading&&state.page==='home'; const header=`<header class="topbar"><button class="brand" data-nav="home">${brandLockup()}</button><nav class="nav" aria-label="Primary navigation"><button data-nav="home" class="${state.page==='home'?'active':''}">${navIcon('home')}<span>Home</span></button><button data-catalogue="live" class="${state.page==='movies'&&state.catalogue==='live'?'active':''}">${navIcon('movies')}<span>Movies</span></button><button data-catalogue="series" class="${state.page==='movies'&&state.catalogue==='series'?'active':''}">${navIcon('tv')}<span>TV</span></button><button data-catalogue="anime" class="${state.page==='movies'&&state.catalogue==='anime'?'active':''}">${navIcon('anime')}<span>Anime</span></button><button data-catalogue="kids" class="${state.page==='movies'&&state.catalogue==='kids'?'active':''}">${navIcon('kids')}<span>Kids</span></button></nav><div class="topbar-actions"><button class="header-search-button ${state.page==='search'?'active':''}" data-open-search aria-label="Search titles" aria-pressed="${state.page==='search'}" title="Search">${icon('search',18)}</button><button class="quick-nav-button" data-library-destination="watchlist" aria-label="Open My List" title="My List">${navIcon('list')}</button><button class="quick-nav-button" data-library-destination="watched" aria-label="Open History" title="History">${navIcon('history')}</button></div></header>`; return `<div class="noise"></div><div class="app-shell ${detail?'detail-shell ':''}${preparing?'loading-shell':''}">${detail||preparing?'':header}${content}${preparing?'':pageLoadingOverlay()}</div>${preparing?'':mobileBottomNav()}${state.toast?`<div class="toast">${esc(state.toast)}</div>`:''}`; }
function toggleWatchlist(id,type){const pool=unique([...allHomeItems(state.home),...fallback,...Object.values(state.cataloguePinned||{}).flat(),...Object.values(state.discovery||{}).flat(),...Object.values(state.extras||{}).flat(),...(state.dramas||[]),...(state.kdramas||[]),...(state.cdramas||[]),...(state.animeBest||[]),...(state.kids||[]),...(state.results||[]),...(state.shelf.watchlist||[]),...(state.shelf.pending||[]),...(state.shelf.watched||[]),state.modal||{}]);const item=pool.find(x=>String(x.id)===String(id))||state.modal;if(!item)return;const bucket=state.shelf.watchlist||[];state.shelf.watchlist=shelfHas('watchlist',id)?bucket.filter(x=>String(x.id)!==String(id)):[...bucket,shelfItem({...item,type:item.type||type})];writeShelf();render();}
function shelfItems(){
 const pool=unique([...allHomeItems(state.home),...fallback,...state.shelf.watchlist,...(state.shelf.pending||[]),...state.shelf.watched]);
 const ids=state.shelf[state.libraryTab]||[];
 const positions=state.shelf.playbackPosition||{};
 const context=state.shelf.playbackContext||{};
 const lastWatchedAt=item=>{
  const id=String(item?.id||'');
  const positionTimes=Object.entries(positions)
   .filter(([key])=>key===id||key.startsWith(`${id}:s`))
   .map(([,value])=>Number(value?.updatedAt)||0);
  return Math.max(Number(item?.lastWatchedAt)||0,Number(context[id]?.lastWatchedAt)||0,...positionTimes);
 };
 return ids
  .map((saved,index)=>({item:pool.find(x=>String(x.id)===String(saved.id))||normalize(saved),index}))
  .filter(({item})=>hasArtwork(item))
  .sort((a,b)=>lastWatchedAt(b.item)-lastWatchedAt(a.item)||a.index-b.index)
  .map(({item})=>item);
}
function libraryView(){const history=state.libraryMode==='history';const items=shelfItems();const count=(state.shelf[state.libraryTab]||[]).length;const tabs=history?`<button class="${state.libraryTab==='pending'?'active':''}" data-library-tab="pending">Pending</button><button class="${state.libraryTab==='watched'?'active':''}" data-library-tab="watched">Watched</button>`:`<button class="active" data-library-tab="watchlist">Watchlist</button>`;const copy=state.libraryTab==='pending'?'Start a title and it will stay here until playback is completed.':state.libraryTab==='watched'?'No completed titles yet. Finish a title and it will appear here.':'Use the plus button on any poster to save a title for later.';return `<main class="library-page"><div class="library-head"><div><div class="eyebrow">${history?'Viewing history':'Your shelf'}</div><h1>${history?'Continue where you left off.':'Keep the good ones close.'}</h1><p>${history?'Started titles are kept in Pending. A title moves to Watched only after its playback ends.':'Saved locally on this device. Your watchlist stays available here.'}</p></div><span class="library-count">${count} title${count===1?'':'s'}</span></div><div class="library-tabs">${tabs}</div>${items.length?`<div class="grid">${items.map((x,i)=>card(x,i*25)).join('')}</div>`:`<div class="empty shelf-empty"><div class="empty-mark">+</div><h2>${state.libraryTab==='watched'?'Nothing watched yet.':'Nothing here yet.'}</h2><p>${copy}</p><button class="secondary" data-nav="movies">Browse films</button></div>`}</main>`;}
function arcadeProgress(){const ready=[...startupWarmup.status.values()].filter(value=>value==='ready'||value==='failed-cached'||value==='empty').length;const total=startupWarmup.required.size;const partial=startupWarmup.stageExpected?Math.min(.95,startupWarmup.stageCompleted/startupWarmup.stageExpected):0;const computed=total?Math.min(99,Math.round((ready+partial)/total*100)):0;startupWarmup.maxProgress=Math.max(startupWarmup.maxProgress,computed);return {ready,total,progress:startupWarmup.maxProgress};}
function loadingView(){const {ready,total,progress}=arcadeProgress();const messages={startup:'INITIALIZING SPICEXL',regional:'DISCOVERING INTERNATIONAL RELEASES',anime:'DISCOVERING MOVIES AND SERIES',core:'VERIFYING TITLES, LANGUAGES AND DATES',genres:'ORGANIZING COLLECTIONS','anime-best':'FINDING STORIES WORTH YOUR TIME',artwork:'PREPARING CINEMATIC ARTWORK',complete:'FINALIZING THE CATALOGUE'};const message=messages[startupWarmup.stage]||messages.startup;const dots=Array.from({length:36},(_,index)=>{const x=(index*37)%100;const y=(index*61)%100;const delay=((index*17)%18)/10;return `<i style="--x:${x}%;--y:${y}%;--d:${delay}s"></i>`;}).join('');return `<main class="loading-page arcade-loading" aria-busy="true"><div class="arcade-halftone" aria-hidden="true">${dots}</div><div class="arcade-noise" aria-hidden="true"></div><div class="arcade-corner arcade-corner-left" aria-hidden="true">SPICEXL</div><div class="arcade-corner arcade-corner-right" aria-hidden="true">${String(startupWarmup.stage||'STARTUP').toUpperCase()}</div><section class="arcade-loading-content"><div class="arcade-brand"><img src="assets/spicexl-brand-mark.png" alt=""><span class="arcade-glitchable" data-glitch="SPICEXL">SPICE<span>XL</span></span></div><div class="arcade-status arcade-glitchable" data-glitch="${esc(message)}" role="status">${esc(message)}</div><h1><strong class="arcade-glitchable" data-glitch="LOADING...">LOADING<span>...</span></strong><br><em class="arcade-glitchable" data-glitch="PLEASE WAIT">PLEASE WAIT</em></h1><div class="arcade-progress" aria-label="${progress}% complete"><i style="width:${progress}%"></i><b>${progress}%</b></div><div class="arcade-task-count">${ready} / ${total||'—'} COLLECTIONS READY</div></section>${networkHealth.slow?'<aside class="arcade-network-warning" data-network-warning role="status" aria-live="polite"><span class="arcade-network-bolt" aria-hidden="true">ϟ</span><span><b>SLOW CONNECTION DETECTED</b><small>Preparing your experience. Some discoveries may take longer.</small></span></aside>':''}</main>`;}
function syncArcadeLoadingMotion(){const root=app.querySelector('.arcade-loading');const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;if(!root){arcadeLoadingContext?.revert();arcadeLoadingContext=null;arcadeLoadingTimeline?.kill();arcadeGlitchTimelines.forEach(timeline=>timeline.kill());arcadeGlitchTimelines=[];arcadeProgressTween?.kill();arcadeLoadingTimeline=null;arcadeProgressTween=null;arcadeLoadingRoot=null;arcadeLoadingHasEntered=false;return;}const gsap=window.gsap;if(!gsap)return;const firstMount=arcadeLoadingRoot!==root;if(firstMount){arcadeLoadingRoot=root;arcadeLoadingContext?.revert();arcadeLoadingContext=null;arcadeLoadingTimeline?.kill();arcadeGlitchTimelines.forEach(timeline=>timeline.kill());arcadeGlitchTimelines=[];arcadeLoadingTimeline=null;arcadeLoadingContext=gsap.context(()=>{const brand=root.querySelector('.arcade-brand');const status=root.querySelector('.arcade-status');const title=root.querySelector('h1');const introTargets=[brand,status,title];if(!arcadeLoadingHasEntered){gsap.fromTo(brand,{autoAlpha:0,y:12},{autoAlpha:1,y:0,duration:.42,ease:'power3.out'});gsap.fromTo(status,{autoAlpha:0},{autoAlpha:1,duration:.2,delay:.12,ease:'steps(3)'});gsap.fromTo(title,{autoAlpha:0,y:8},{autoAlpha:1,y:0,duration:.28,delay:.18,ease:'power3.out'});arcadeLoadingHasEntered=true;}else{gsap.set(introTargets,{autoAlpha:1,clearProps:'transform'});}arcadeLoadingTimeline=gsap.timeline({repeat:-1,yoyo:true});arcadeLoadingTimeline.to(root.querySelector('.arcade-halftone'),{x:'1.2%',y:'0.6%',rotation:-2,duration:4.2,ease:'sine.inOut'}).to(root.querySelector('.arcade-noise'),{autoAlpha:.16,duration:.8,ease:'sine.inOut'},0);if(!reduced){const phase=startupWarmup.startedAt?((Date.now()-startupWarmup.startedAt)/1000):0;root.querySelectorAll('.arcade-glitchable').forEach((target,index)=>{const timeline=gsap.timeline({repeat:-1,repeatDelay:1.35+index*.38,delay:Math.max(0,((index*.72-phase)%1.9))});timeline.to(target,{duration:.72+index*.14}).to(target,{x:3,skewX:-2,filter:'drop-shadow(2px 0 0 rgba(255,54,82,.9)) drop-shadow(-2px 0 0 rgba(58,191,255,.85))',textShadow:'3px 0 rgba(255,54,82,.72),-3px 0 rgba(58,191,255,.68)',duration:.045,ease:'steps(2)',onStart:()=>target.classList.add('is-glitching')}).to(target,{x:-4,skewX:1.5,filter:'drop-shadow(-3px 0 0 rgba(255,54,82,.72)) drop-shadow(3px 0 0 rgba(58,191,255,.7))',duration:.035,ease:'steps(2)'}).to(target,{x:2,skewX:-.5,filter:'drop-shadow(1px 0 0 rgba(255,54,82,.5)) drop-shadow(-1px 0 0 rgba(58,191,255,.48))',duration:.03,ease:'steps(2)'}).to(target,{x:0,skewX:0,filter:'none',textShadow:'none',duration:.09,ease:'power2.out',onComplete:()=>target.classList.remove('is-glitching')});arcadeGlitchTimelines.push(timeline);});}else{gsap.set(root.querySelectorAll('.arcade-glitchable'),{clearProps:'all'});}},root);if(reduced){arcadeLoadingContext.revert();arcadeLoadingContext=null;gsap.set(root.querySelectorAll('.arcade-brand,.arcade-status,h1'),{clearProps:'all'});}}
 const {progress}=arcadeProgress();const fill=root.querySelector('.arcade-progress i');const percent=root.querySelector('.arcade-progress b');syncSlowNetworkIndicator();if(reduced){gsap.set(fill,{width:`${progress}%`});if(percent)percent.textContent=`${progress}%`;return;}arcadeProgressTween?.kill();const counter={value:Number(percent?.textContent?.replace('%',''))||0};arcadeProgressTween=gsap.to(counter,{value:progress,duration:.55,ease:'power2.out',onUpdate:()=>{const value=Math.round(counter.value);gsap.set(fill,{width:`${value}%`});if(percent)percent.textContent=`${value}%`;}});}
function finishArcadeLoadingTransition(){return new Promise(resolve=>{const root=app.querySelector('.arcade-loading');const gsap=window.gsap;if(!root||!gsap||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){resolve();return;}startupWarmup.stage='complete';render();const progress=root.querySelector('.arcade-progress i');const content=root.querySelector('.arcade-loading-content');const timeline=gsap.timeline({onComplete:resolve});timeline.to(progress,{width:'100%',duration:.45,ease:'power2.out'});if(content){timeline.to(content,{y:-3,scale:1.008,duration:.18,ease:'power2.out'},'-=.08').to(content,{y:0,scale:1,duration:.2,ease:'power2.inOut'});}/* Keep the loader painted until revealPreparedHome atomically swaps in Home. */});}
function prioritizeHomeArtwork(){
 const home=document.querySelector('.home-reference');
 if(!home)return;
 // The coordinator has already validated every startup poster URL before this
 // runs. Keep the complete DOM, but let WebView decode a bounded working set;
 // making every rail image eligible at once starves scrolling on Android.
 for(const rail of home.querySelectorAll('.rail,.grid')){
  [...rail.querySelectorAll('.card img')].forEach((image,index)=>{
   if(index<12){image.loading='eager';image.fetchPriority='auto';return;}
   image.loading='lazy';image.fetchPriority='low';
  });
 }
}
async function warmRenderedHomeArtwork(){
 const underlay=document.createElement('div');underlay.className='startup-prepared-underlay';underlay.setAttribute('aria-hidden','true');underlay.style.cssText='position:fixed;inset:0;z-index:-1;visibility:hidden;pointer-events:none;overflow:hidden;contain:strict;';underlay.innerHTML=homeView();document.body.appendChild(underlay);
 const home=underlay.querySelector('.home-reference');
 if(!home){underlay.remove();return {expected:0,ready:0,failed:0};}
 const images=[...home.querySelectorAll('.rail img,.grid img,.cinema-stage img')].filter(image=>image.src);
 let cursor=0,ready=0,failed=0;
 const warmOne=async image=>{
  image.loading='eager';image.fetchPriority='low';
  const loaded=image.complete&&image.naturalWidth>0?Promise.resolve(true):new Promise(resolve=>{
   let done=false;const finish=value=>{if(done)return;done=true;image.removeEventListener('load',onLoad);image.removeEventListener('error',onError);resolve(value);};
   const onLoad=()=>finish(true),onError=()=>finish(false);
   image.addEventListener('load',onLoad,{once:true});image.addEventListener('error',onError,{once:true});
   window.setTimeout(()=>finish(Boolean(image.complete&&image.naturalWidth>0)),12000);
  });
  if(!await loaded){failed++;return;}
  try{if(typeof image.decode==='function')await image.decode();}catch{}
  image.closest('.poster')?.classList.add('is-ready');ready++;
 };
 const worker=async()=>{while(cursor<images.length){const image=images[cursor++];await warmOne(image);}};
 await Promise.all(Array.from({length:Math.min(isAndroid?3:6,images.length)},worker));
 const result={expected:images.length,ready,failed};underlay.remove();return result;
}
async function waitForVisibleHomeArtwork(){
 const home=document.querySelector('.home-reference');
 if(!home)return {expected:0,ready:0,failed:0};
 // URL validation in the hidden preflight tree does not guarantee that the
 // image elements which will actually be painted in Home have a decoded
 // frame. Promote only the first viewport and immediately adjacent cards;
 // the complete catalogue and its artwork remain mounted and unchanged.
 const images=[];
 const add=image=>{
  if(!image||!image.src||images.includes(image))return;
  image.loading='eager';image.fetchPriority='high';images.push(image);
 };
 home.querySelectorAll('.cinema-stage img').forEach(add);
 for(const rail of home.querySelectorAll('.rail,.grid'))
  [...rail.querySelectorAll('.card img')].slice(0,12).forEach(add);
 let cursor=0,ready=0,failed=0;
 const waitOne=async image=>{
  const loaded=image.complete&&image.naturalWidth>0?true:await new Promise(resolve=>{
   let settled=false;
   const finish=value=>{if(settled)return;settled=true;image.removeEventListener('load',onLoad);image.removeEventListener('error',onError);resolve(value);};
   const onLoad=()=>finish(true),onError=()=>finish(false);
   image.addEventListener('load',onLoad,{once:true});image.addEventListener('error',onError,{once:true});
   window.setTimeout(()=>finish(Boolean(image.complete&&image.naturalWidth>0)),10000);
  });
  if(!loaded){failed++;return;}
  try{if(typeof image.decode==='function')await image.decode();}catch{}
  image.closest('.poster')?.classList.add('is-ready');ready++;
 };
 const worker=async()=>{while(cursor<images.length)await waitOne(images[cursor++]);};
 await Promise.all(Array.from({length:Math.min(isAndroid?3:6,images.length)},worker));
 return {expected:images.length,ready,failed};
}
function hydrateHomeDomForReveal(){if(state.page!=='home')return false;const home=document.querySelector('.home-reference');if(!home)return false;for(const key of startupHomeRailKeys){const items=homeShelfItems(key);let shelf=home.querySelector(`[data-home-shelf="${key}"]`);if(!shelf){const configured=HOME_SHELF_COPY[key]||HOME_GENRE_SHELVES.find(entry=>entry.key===key);if(!configured)continue;const [title,note]=Array.isArray(configured)?configured:[configured.title,configured.note];insertHomeShelfMarkup(home,key,section(title,note,items,{key,allowEmpty:true}));shelf=home.querySelector(`[data-home-shelf="${key}"]`);}const rail=shelf?.querySelector('.rail,.grid');if(!rail||rail.querySelector('.card')||!items.length)continue;const list=preparedHomeItems(key,items).slice(0,homeRailLimit);rail.innerHTML=list.map((item,index)=>card(item,index*35,key,{checkAvailability:false})).join('');shelf.dataset.homePlaceholder='false';}prioritizeHomeArtwork();const report=startupHomeRailKeys.map(key=>{const items=homeShelfItems(key).filter(item=>item?.id&&hasArtwork(item));const newest=sortContent(items,'release')[0];const configured=HOME_GENRE_SHELVES.find(entry=>entry.key===key);return {key,mediaType:configured?.type||(['popular_tv','kdramas','cdramas','action_tv','crime_tv','drama_tv','family_tv','fantasy_tv','horror_tv','mystery_tv','romance_tv','scifi_tv','documentary_tv','animation_tv'].includes(key)?'tv':'movie'),verifiedCount:items.length,target:homeRailLimit,shortfall:Math.max(0,homeRailLimit-items.length),latestRelease:newest?.release_date||newest?.first_air_date||newest?.year||'',rendered:Boolean(home.querySelector(`[data-home-shelf="${key}"]`)),cards:home.querySelectorAll(`[data-home-shelf="${key}"] .card`).length};});window.__spicexlHomeCurationReport=homeCurationReport(state.home);console.info('[SpiceXL home rail report]',JSON.stringify({configured:startupHomeRailKeys.length,rendered:report.filter(item=>item.rendered).length,target:homeRailLimit,achieved:report.filter(item=>item.verifiedCount>=homeRailLimit).length,nonEmpty:report.filter(item=>item.verifiedCount>0).length,rails:report,curation:window.__spicexlHomeCurationReport}));return report.every(item=>item.rendered);}
async function revealPreparedHome(){startupArtworkUnderlay=false;state.home=ensureHomeRails(state.home||offlineFallbackHome);activeHomeSnapshotLocked=true;homePreparedSelections.clear();homeExposureCounts=new Map();homeExposureLanguages=new Set();homeShelfObserver?.disconnect();homeShelfObserver=null;homeCardAppendJobs.length=0;homeWarmupReady=true;state.loading=false;render();const hydrated=hydrateHomeDomForReveal();settlePosterFrames();
 // Keep the existing loading surface over the real Home DOM until the
 // visible image elements—not only a hidden preflight copy—have decoded.
 const gate=document.createElement('div');gate.className='startup-artwork-gate';gate.style.cssText='position:fixed;inset:0;z-index:99999;background:#070b14;';gate.innerHTML=loadingView();app.appendChild(gate);
 const renderedArtwork=await waitForVisibleHomeArtwork();gate.remove();window.__spicexlArtworkWarmup={...(window.__spicexlArtworkWarmup||{}),visible:renderedArtwork};
 preparedHomeView=document.querySelector('.home-reference')?.closest('main')||null;if(preparedHomeView)viewCache.set('home',preparedHomeSignature,preparedHomeView);return Boolean(preparedHomeView&&document.querySelector('.home-reference'))&&hydrated;}
function initializeHomeRailContinuations(){
 if(!isAndroid||innerWidth>820||state.page!=='home')return;
 for(const shelf of document.querySelectorAll('.home-reference [data-home-shelf]')){
  const rail=shelf.querySelector('.rail,.grid'),key=shelf.dataset.homeShelf;
  if(!rail||!key||homeRailContinuations.has(rail))continue;
  const items=preparedHomeItems(key,homeShelfItems(key)),cards=[...rail.querySelectorAll('.card[data-card-key]')];
  if(!items.length||cards.length>=items.length)continue;
  const scope=shelf.dataset.homeScope||key,present=new Set(cards.map(item=>item.dataset.cardKey));
  const remaining=items.filter(item=>!present.has(`home:${scope}:${item.type||'movie'}:${item.id}`));
  if(!remaining.length)continue;
  const job={rail,scope,items:remaining,pending:new Set(),offset:0,scheduled:false};
  homeRailContinuations.set(rail,job);rail.dataset.homeRenderLimit=String(cards.length);retainHomeRailContinuation(rail,job);
 }
}
function catalogueLoadingGrid(){return `<div class="grid catalogue-grid" aria-hidden="true">${Array.from({length:8},()=>'<i class="skeleton skeleton-poster catalogue-poster-skeleton"></i>').join('')}</div>`;}
function catalogueColumnCount(){const width=window.innerWidth;return width<=420?2:width<=650?3:width<=850?4:width<=1100?5:6;}
function cataloguePageView({includeCards=true,initialCardCount=state.catalogueVisible,checkAvailability=true}={}){
 const mode=state.catalogue||'live';
 const available=displayCatalogueItems(mode).filter(hasArtwork);
 const labels={live:'Live action',series:'Series',anime:'Anime',kids:'Kids'};
 const notes={live:'The lights go down. Stay with it.',series:'There is more to this than the ending.',anime:'Some worlds only exist after dark.',kids:'Every great adventure starts with wonder.'};
 // A cold catalogue must not expose the partial Home/discovery pool as if it
 // were the finished catalogue. The only exception is a previously published
 // organized snapshot (catalogueInitialized=true), which remains immediately
 // usable while a background refresh runs.
 const initialHydration=!state.catalogueInitialized[mode]&&state.catalogueHydrating;
 const loading=initialHydration||Boolean(state.discoveryLoading[mode])||mode==='kids'&&state.kidsLoading;
 const visibleCount=Math.min(available.length,state.catalogueVisible);
 const visible=initialHydration?[]:available.slice(0,visibleCount);
 // A catalogue entry should reveal the complete first batch. The old mobile
 // transition passed an 8-card teaser and relied on idle work to append the
 // remaining titles, which made sections look incomplete and delayed taps.
 const initialBatch=state.page==='movies'?visible:visible.slice(0,initialCardCount);
 const canContinue=available.length>visibleCount||Boolean(state.discoveryHasMore[mode]);
 const appending=state.catalogueAppending&&state.catalogueAppendingMode===mode;
 // Initial catalogue hydration is page loading, not a Show More action. Keep
 // the control usable and visually idle until the user explicitly requests
 // another batch; only that append operation owns the button's busy state.
 const busy=appending;
 const showMore=available.length>0&&(canContinue||busy);
 const moreButton=showMore?`<button class="see-more ${busy?'is-loading':''}" data-see-more ${busy?'disabled aria-busy="true"':''}>Show More</button>`:'';
 const emptyState='<div class="empty">Nothing is available in this collection right now.</div>';
 const content=initialHydration?catalogueLoadingGrid():available.length?`<div class="grid catalogue-grid">${includeCards?initialBatch.map((x,i)=>card(x,i,'',{checkAvailability})).join(''):''}</div>${moreButton}`:loading||appending?catalogueLoadingGrid():emptyState;
 return `<main class="section catalogue-page"><div class="section-head"><div><div class="eyebrow">The catalogue</div><h1 class="section-title" style="font-size:42px">${labels[mode]}</h1><p class="section-note">${notes[mode]}</p></div></div>${content}</main>`;
}
function featuredDotsMarkup(items,index){return featuredIndicatorIndices(items.length,index,5).map(dotIndex=>`<button type="button" data-featured-index="${dotIndex}" aria-label="Show ${esc(items[dotIndex].title)}" aria-current="${dotIndex===index}"><i></i></button>`).join('');}
function featuredMediaLabel(item){const type=String(item?.type||'movie').toLowerCase();return type==='tv'||type==='series'?'TV series':'Movie';}
function updateFeaturedDots(container,items,index){
 if(!container)return;
 const desired=featuredIndicatorIndices(items.length,index,5);
 const current=[...container.children].map(button=>Number(button.dataset.featuredIndex));
 if(current.length!==desired.length||current.some((value,position)=>value!==desired[position]))container.innerHTML=featuredDotsMarkup(items,index);
 else for(const button of container.children)button.setAttribute('aria-current',String(Number(button.dataset.featuredIndex)===index));
}
function homeView() {
 if(!homeWarmupReady){homeExposureCounts=new Map();homeExposureLanguages=new Set();}
 const rails=state.home?.rails||{};
 const featured=state.featuredReleases||[];
 const active=featured[state.featuredReleaseIndex]||featured[0]||null;
 if(active)queueProviderAvailability(active);
 const hero=active?normalize(active):{id:'',title:'Verifying new releases',type:'movie',rating:'',year:'',poster:'',backdrop:''};
 const scenes=featured.length?featured:[];
 const myList=state.shelf.watchlist||[];
 const saved=Boolean(active&&shelfHas('watchlist',hero.id));
 const heroImage=hero.backdrop?`url('${esc(hero.backdrop)}')`:'none';
 const sceneDots=featuredDotsMarkup(scenes,state.featuredReleaseIndex);
 const releaseSlides=scenes.length?scenes.slice(0,4).map((item,index)=>`<button class="scene-thumb ${String(item.id)===String(hero.id)?'active':''}" data-featured="true" data-open="${esc(item.id)}" data-type="${esc(item.type||'movie')}" aria-label="Feature ${esc(item.title)}"><img loading="lazy" src="${esc(normalize(item).backdrop)}" alt=""><span class="scene-thumb-copy"><b>${String(index+1).padStart(2,'0')}</b><small>${esc(item.title)}</small></span></button>`).join(''):'';
 const featuredLoading=state.featuredReleases?.length===0;
 return `<main class="home-reference" style="--home-backdrop:${heroImage}" aria-busy="${featuredLoading}"><section class="cinema-stage" data-featured-carousel="true" style="--hero:${heroImage};--hero-poster:${hero.poster?`url('${esc(hero.poster)}')`:'none'}"><div class="stage-glow"></div><div class="stage-copy"><div class="stage-kicker">${active?'Latest release':'New releases'}</div><h1>${esc(hero.title)}</h1><div class="stage-meta">${active?`<span>${featuredMediaLabel(hero)}</span><span>${esc(hero.rating)} rating</span><span>${esc(hero.year||hero.release_date?.slice(0,4)||'')}</span>`:'<span>Checking confirmed release dates</span>'}</div>${active?`<div class="stage-actions"><button class="primary stage-play" data-open="${esc(hero.id)}" data-type="${esc(hero.type||'movie')}">Play</button><button class="stage-add ${saved?'saved':''}" data-shelf-toggle="${esc(hero.id)}" data-type="${esc(hero.type||'movie')}" aria-label="${saved?'Remove from':'Add to'} my list" aria-pressed="${saved}">${saved?'✓':'+'}</button></div>`:'<div class="stage-actions"><span class="featured-loading-indicator" role="status"><span class="spinner" aria-hidden="true"></span><span>Loading new releases…</span></span></div>'}<div class="stage-pager"><span class="pager-dots">${sceneDots}</span></div></div><div class="stage-rail-label"><span>New releases</span><i></i></div><aside class="scene-rail">${releaseSlides}</aside><div class="stage-footer"><span class="vertical-note">SPICEXL · FEATURED</span><span class="stage-status"><span class="signal"></span> ${active?`Selected · ${esc(hero.title)}`:'Verifying release dates'}</span></div></section><section class="reference-list" id="rails"><div class="list-heading"><h2>My list</h2><button data-nav="library">View all</button></div>${myList.length?`<div class="poster-strip">${myList.slice(0,8).map((item,i)=>card(item,i*25,'home-my-list')).join('')}</div>`:'<div class="home-list-empty">Save a title with the plus button and it will appear here.</div>'}</section>${section('Trending now','A high-signal mix of what people are starting tonight.',rails.trending_movies?.results||fallback,{grid:false})}${section('Popular films','Big stories, sharp images, zero hunting.',rails.popular_movies?.results||fallback)}${section('Series worth the spiral','Long-form stories with excellent momentum.',rails.popular_tv?.results||fallback)}${section('New in the catalogue','Fresh arrivals worth your first look.',rails.new_releases?.results||fallback)}${section('Action','High-impact stories with a clean line to the edge.',rails.action_movies?.results||[])}${section('Science fiction','Strange worlds, big questions, excellent atmosphere.',rails.scifi_movies?.results||[])}${section('Thrillers','Tension that earns the next episode.',rails.thriller_movies?.results||[])}</main>`;
}
function catalogueView() { const all=unique(allHomeItems(state.home)); const mode=state.catalogue||'live'; const animeBest=uniqueTitles(state.animeBest); const recentAnime=uniqueTitles(state.home?.rails?.airing_anime?.results||[]).filter(item=>!animeBest.some(best=>String(best.id)===String(item.id))); const anime=recentFirst(uniqueTitles([...animeBest,...recentAnime,...state.discovery.anime])).filter(item=>!isSupplemental(item)); const live=recentFirst(uniqueTitles([...all.filter(x=>x.type==='movie'&&!isFamilyAnimation(x)&&!isSupplemental(x)),...state.extras.live,...state.discovery.live])).filter(item=>!isFamilyAnimation(item)&&!isSupplemental(item)); const series=recentFirst(uniqueTitles([...all.filter(x=>x.type==='tv'||x.type==='series'),...state.dramas,...state.discovery.series])).filter(isSeriesTitle); const kids=recentFirst(uniqueTitles([...KIDS_FALLBACK,...state.kids,...state.discovery.kids])).filter(item=>isApprovedKidsTitle(item)&&!isSupplemental(item)); const filtered=mode==='series'?series:mode==='anime'?anime:mode==='kids'?kids:live; const available=filtered.filter(item=>hasArtwork(item)&&!isProviderless(item)); const searchResults=state.results.filter(item=>hasArtwork(item)&&!isProviderless(item)); const labels={live:'Live action',series:'Series',anime:'Anime',kids:'Kids'}; const notes={live:'Recent releases first, with more live-action films as you explore.',series:'Recent episodes and new series lead the collection.',anime:'Latest anime releases first, followed by all-time favorites.',kids:'Age-appropriate cartoons and animation, newest releases first.'}; const initialHydration=!state.catalogueInitialized[mode]&&state.catalogueHydrating; const loading=initialHydration||Boolean(state.discoveryLoading[mode])||mode==='kids'&&state.kidsLoading||mode==='series'&&state.dramasLoading||mode==='anime'&&state.animeBestLoading||Boolean(state.extrasLoading[mode]); const empty='Nothing is available in this collection right now.'; const visible=state.query?searchResults:initialHydration?[]:available.slice(0,state.catalogueVisible); const more=!state.query&&!initialHydration&&(available.length>visible.length||Boolean(state.discoveryHasMore[mode])); const appending=!initialHydration&&loading&&available.length>0; const count=state.query||initialHydration?'':`<span class="library-count">${available.length}${state.discoveryHasMore[mode]?'+' :''} titles</span>`; const animeMarker=mode==='anime'&&!state.query&&animeBest.length?`<div class="catalogue-subhead">Recent anime releases <span>Latest first · favorites follow</span></div>`:''; const moreButton=more||appending?`<button class="see-more ${appending?'is-loading':''}" data-see-more ${appending?'disabled':''}>Show More</button>`:''; const content=initialHydration?catalogueLoadingGrid():`<div class="grid catalogue-grid">${visible.map((x,i)=>card(x,i*12)).join('')}</div>${!available.length?`<div class="empty">${empty}</div>`:''}${moreButton}`; return `<main class="section"><div class="section-head"><div><div class="eyebrow">The catalogue</div><h1 class="section-title" style="font-size:42px">${state.query?`Results for “${esc(state.query)}”`:labels[mode]}</h1><p class="section-note">${state.query?'Search results from the connected catalogue.':notes[mode]}</p></div>${count}</div>${animeMarker}${content}</main>`; }
let searchRecommendationsDeferred=false;
let searchRecommendationsHydrationQueued=false;
function scheduleSearchRecommendations(){
  if(searchRecommendationsHydrationQueued)return;
  searchRecommendationsHydrationQueued=true;
  scheduleIdleWork(()=>{
    searchRecommendationsHydrationQueued=false;
    if(state.page!=='search'||state.query.trim())return;
    searchRecommendationsDeferred=false;
    renderedSearchContentKey='';
    updateSearchView();
  });
}
function searchDiscoveryPanel(){
  const hasRecent=state.recentSearches.length>0;
  const recent=hasRecent?`<div class="search-chip-list">${state.recentSearches.map(term=>`<span class="search-chip-wrap"><button class="search-chip" type="button" data-recent-search="${esc(term)}" title="${esc(term)}" aria-label="Search for ${esc(term)}">${esc(term)}</button><button class="search-chip-remove" type="button" data-remove-recent-search="${esc(term)}" aria-label="Remove ${esc(term)} from recent searches" title="Remove">${icon('close',13)}</button></span>`).join('')}</div>`:`<p class="search-discovery-note">No recent searches yet. Searches you complete will appear here.</p>`;
  const favoriteSet=new Set(state.favoriteGenres);
  const genreOptions=FAVORITE_GENRES.map(genre=>{const selected=favoriteSet.has(normalizeGenre(genre));return `<button class="favorite-genre-chip ${selected?'selected':''}" type="button" data-genre-toggle="${esc(genre)}" aria-pressed="${selected}">${esc(genre)}</button>`;}).join('');
  return `<section class="search-discovery-panel" aria-label="Search discovery"><div class="search-discovery-heading"><span class="search-discovery-icon">${icon('search',18)}</span><div><h1>Discover something to watch</h1><p>Your latest searches, ready when you are.</p></div></div><section class="search-discovery-section"><div class="search-discovery-section-head"><h2>Recent searches</h2>${hasRecent?'<button type="button" data-clear-recent-searches>Clear all</button>':''}</div>${recent}</section><section class="favorite-genres-section"><div class="search-discovery-section-head"><h2>Favorite genres</h2><span>${state.favoriteGenres.length?`${state.favoriteGenres.length} selected`:''}</span></div><p class="favorite-genres-copy">${state.favoriteGenres.length?'Tune your picks anytime.':'Choose a few to shape your recommendations.'}</p><div class="favorite-genre-list">${genreOptions}</div></section></section>${searchRecommendationsDeferred?'':searchRecommendationShelves()}`;
}
function searchRecommendationShelves(){
  const loaded=[...allHomeItems(state.home),...Object.values(cachedCatalogues).flatMap(entry=>entry?.items||[]),...Object.values(state.cataloguePinned||{}).flatMap(items=>items||[]),...Object.values(state.discovery||{}).flatMap(items=>items||[]),...state.extras.live,...state.dramas,...state.kdramas,...state.cdramas,...state.animeBest,...state.kids];
  const catalogue=uniqueTitles(loaded).filter(item=>hasArtwork(item)&&!isProviderless(item));
  const watchlist=state.shelf.watchlist||[];
  const watched=state.shelf.watched||[];
  const started=(state.shelf.pending||[]).filter(item=>Number(state.shelf.progress?.[item.id])>0);
  const completed=[...watched,...started.filter(item=>Number(state.shelf.progress?.[item.id])>=90)];
  const picks=buildRecommendations({catalogue,favorites:state.favoriteGenres,watchlist,history:[...watched,...started],completed,limit:10});
  const sections=[];const used=new Set();
  const addShelf=(title,note,items,key)=>{const uniqueItems=items.filter(item=>{const id=`${item.type||'movie'}:${item.id}`;if(used.has(id))return false;used.add(id);return true;}).slice(0,10);if(uniqueItems.length<3)return;sections.push(`<section class="search-recommendation-shelf" data-recommendation="${esc(key)}"><div class="search-recommendation-head"><div><h2>${esc(title)}</h2><p>${esc(note)}</p></div></div><div class="rail search-recommendation-rail">${uniqueItems.map((item,index)=>card(item,index*12,`search-${key}`)).join('')}</div></section>`);};
  addShelf('Recommended for You','Picked from your saved genres, viewing activity, and loaded catalogue.',picks.recommended,'personalized');
  const genreLabel=FAVORITE_GENRES.find(genre=>normalizeGenre(genre)===picks.leadGenre)||picks.leadGenre;
  if(genreLabel)addShelf(`Because You Like ${genreLabel}`,'More from a genre that appears in your preferences or viewing activity.',picks.because,`genre-${picks.leadGenre}`);
  addShelf('Discover Something Different','Highly rated loaded titles outside your usual genres.',picks.different,'different');
  return sections.length?`<div class="search-recommendation-list">${sections.join('')}</div>`:`<section class="search-recommendation-empty"><span class="eyebrow">Your catalogue, your taste</span><p>Recommendations will appear as titles with genre details become available in your catalogue.</p></section>`;
}
function searchResultsMarkup(query){
  const results=state.results.slice(0,state.searchVisible);
  const rows=results.map(item=>{const x=normalize(item);const overview=String(x.overview||'Details are loading for this title.');return `<button class="search-result" data-open="${esc(x.id)}" data-type="${esc(x.type||'movie')}" style="--result-backdrop:url('${esc(x.backdrop||x.poster)}')"><img loading="lazy" decoding="async" src="${esc(x.poster)}" alt="${esc(x.title)} poster" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'search-result-poster-fallback',textContent:'✦'}))"><span class="search-result-copy"><b>${esc(x.title)}</b><small>${esc(x.type==='tv'?'Series':'Movie')} · ${esc(x.year)}</small><em>${esc(overview.slice(0,180))}${overview.length>180?'…':''}</em></span><time>${esc(x.year)}</time></button>`;}).join('');
  const pageMore=state.results.length>results.length||state.searchPage<state.searchTotalPages?`<button class="search-more" type="button" data-search-more ${state.searchLoadingMore?'disabled':''}>${state.searchLoadingMore?'Loading…':'Load more results'}</button>`:'';
  return `<div class="search-result-count">${state.results.length} ${state.searchResultsQuery===query?'matching':'previous'} titles${state.searchTotalPages>1?` · page ${state.searchPage} of ${state.searchTotalPages}`:''}</div><div class="search-results">${rows}</div>${pageMore}`;
}
function searchContentMarkup(){
  const query=state.query.trim();
  const eligibleResults=state.results.filter(item=>!isProviderless(item));
  if(eligibleResults.length!==state.results.length)state.results=eligibleResults;
  eligibleResults.forEach(queueProviderAvailability);
  if(!query)return searchDiscoveryPanel();
  if(query.length<2)return `<div class="search-feedback search-query-hint" role="status">Type one more character to search the catalogue.</div>${state.results.length?searchResultsMarkup(state.searchResultsQuery):''}`;
  if(state.searching){const prior=state.results.length?searchResultsMarkup(state.searchResultsQuery):'';return `<div class="search-feedback search-loading" role="status" aria-live="polite"><span class="search-loading-mark"></span><span>${state.searchResultsQuery&&state.searchResultsQuery!==query?'Updating results — keeping the previous matches visible…':'Searching the catalogue…'}</span></div>${prior}`;}
  if(state.searchError)return `<div class="search-feedback search-error" role="alert"><span class="search-feedback-icon">${icon('close',18)}</span><h2>Search couldn’t connect</h2><p>${esc(state.searchError)}</p><button type="button" data-search-retry>Try again</button></div>${state.results.length?searchResultsMarkup(state.searchResultsQuery):''}`;
  if(state.results.length&&state.searchResultsQuery===query)return searchResultsMarkup(query);
  return `<div class="search-feedback search-no-results" role="status"><span class="search-feedback-icon">${icon('search',18)}</span><h2>No matches for “${esc(query)}”</h2><p>Check the spelling or try a broader title.</p><button type="button" data-search-clear>Clear search</button></div>${searchDiscoveryPanel()}`;
}
function searchContentKey(){
  const query=state.query.trim();
  const resultIds=state.results.map(item=>`${item.type||'movie'}:${item.id}`).join(',');
  const duringSearch=state.searching?`pending:${state.searchResultsQuery||'none'}:${resultIds}`:'';
  const discoveryKey=query?'':JSON.stringify([state.recentSearches,state.favoriteGenres,(state.shelf.watchlist||[]).map(item=>item.id),(state.shelf.pending||[]).map(item=>item.id),(state.shelf.watched||[]).map(item=>item.id)]);
  return JSON.stringify([duringSearch||query,state.searchResultsQuery,state.searching,state.searchError,state.searchPage,state.searchTotalPages,state.searchVisible,state.searchLoadingMore,resultIds,discoveryKey]);
}
function updateSearchView(){
  const content=app.querySelector('.search-content');
  if(!content)return false;
  const key=searchContentKey();
  if(key!==renderedSearchContentKey){content.innerHTML=searchContentMarkup();renderedSearchContentKey=searchContentKey();}
  content.setAttribute('aria-busy',String(state.searching));
  const clear=app.querySelector('.search-page-field [data-search-clear]');
  if(clear)clear.hidden=!state.query.trim();
  const toastNode=app.querySelector(':scope > .toast');
  if(state.toast){const node=toastNode||document.createElement('div');node.className='toast';node.textContent=state.toast;if(!toastNode)app.append(node);}else toastNode?.remove();
  return true;
}
function searchView(){
  searchRecommendationsDeferred=true;
  const clear=`<button class="search-field-clear" type="button" data-search-clear aria-label="Clear search" title="Clear search" ${state.query.trim()?'':'hidden'}>${icon('close',15)}</button>`;
  const content=searchContentMarkup();renderedSearchContentKey=searchContentKey();
  return `<main class="search-page"><label class="search-page-field">${icon('search',19)}<input id="search" type="search" value="${esc(state.query)}" placeholder="Search movies, TV series, anime…" aria-label="Search movies, TV series, anime" autocomplete="off" enterkeyhint="search" />${clear}</label><div class="search-content" aria-busy="${state.searching}">${content}</div></main>`;
}
function modalView() { if(!state.modal)return ''; const item=normalize(state.modal); const saved=shelfHas('watchlist',item.id); return `<div class="modal-layer" data-close-modal><div class="modal" onclick="event.stopPropagation()"><button class="modal-close" data-close-modal>${icon('close',17)}</button><div class="detail"><img class="detail-poster" src="${esc(item.poster)}" alt="${esc(item.title)} poster"><div><div class="eyebrow">${esc(item.type||'movie')} / signal report</div><h2>${esc(item.title)}</h2><div class="hero-meta"><strong>★ ${esc(item.rating)}</strong><span>${esc(item.year)}</span><span>${state.sources.length?`${state.sources.length} routes detected`:'route check ready'}</span></div><p>${esc(item.overview||'A new story is waiting to be discovered.')}</p><div class="chips"><span class="chip">adaptive HLS</span><span class="chip">subtitles ready</span><span class="chip">resume playback</span></div><div class="modal-actions"><button class="secondary" data-shelf-toggle="${esc(item.id)}" data-type="${esc(item.type||'movie')}" aria-pressed="${saved}">${saved?'✓ In your watchlist':'+ Add to watchlist'}</button><button class="primary" data-scan-server>${state.sourceBusy?'<span class="spinner"></span> Checking routes…':`${icon('play',16)} ${state.sources.length?'Play recommended':'Check playback options'}`}</button></div></div></div><div class="server-panel"><div class="server-head"><div><h3>Playback options</h3><span class="mono">Availability, latency, and format support</span></div><span class="mono">${state.sources.length?'LIVE':'READY'}</span></div>${state.sourceBusy?'<div class="empty"><div class="spinner" style="margin:0 auto 12px"></div>Checking availability, latency, and format support…</div>':state.sources.length?`<div class="server-list">${state.sources.map((s,i)=>`<div class="server ${i===0?'best':''}" data-play-source="${i}"><div class="server-name">${esc(s.name)} ${i===0?'<span>RECOMMENDED</span>':''}</div><div><div class="bar"><i style="width:${s.score}%"></i></div></div><div class="server-score">${s.latency}ms API · ${s.score}/100</div><button class="secondary" type="button">${icon('play',13)} Play route</button></div>`).join('')}</div>`:'<div class="empty">Check playback options and SpiceXL will rank the strongest available route first.</div>'}</div></div></div>`; }
function detailView(){const item=normalize(state.modal||{});const genres=Array.isArray(item.genres)?item.genres:(item.category||'').split(' / ').slice(1,-1);const cast=Array.isArray(item.cast)?item.cast:(Array.isArray(item.credits?.cast)?item.credits.cast:[]);const castNames=cast.map(x=>typeof x==='string'?x:x.name).filter(Boolean).slice(0,8);const saved=shelfHas('watchlist',item.id);const stars=Math.max(0,Math.min(5,Math.round(Number(item.rating||0)/2)));const playback=state.sourceBusy?'<div class="detail-loading"><div class="spinner"></div>Checking available routes…</div>':state.sources.length?`<div class="detail-routes">${state.sources.map((s,i)=>{const copy=sourceCopyType(s);return `<button class="detail-route ${i===0?'best':''}" data-play-source="${i}"><span><b>${esc(sourceLabel(s))}</b><small>${esc(s.name)} · ${s.latency}ms${copy?` · ${copy} copy`:''}</small></span><em>${i===0?'Recommended':`${s.score}/100`}</em></button>`}).join('')}</div>`:'<div class="detail-empty">Check playback options and SpiceXL will rank the strongest available route first.</div>';return `<main class="movie-detail" style="--detail-backdrop:url('${esc(item.backdrop||item.poster||'')}')"><nav class="detail-nav"><button class="detail-brand" data-back-home>${brandLockup()}</button><div class="detail-nav-links"><button>Home</button><button>Series</button><button class="active">${esc(item.type||'movie')}</button><button>Library</button></div><button class="detail-close" data-close-detail aria-label="Close">${icon('close',17)}</button></nav><section class="detail-stage"><div class="detail-copy"><span class="detail-year">${esc(item.year||'')}</span><h1>${esc(item.title||'Untitled signal')}</h1><div class="detail-facts"><span class="age-badge">${item.adult?'18+':'PG'}</span><span>${esc(item.type||'Movie')}</span><span>${item.runtime?`${esc(item.runtime)} min`:'Feature'}</span><span class="detail-stars">${'★'.repeat(stars)}${'☆'.repeat(5-stars)}</span></div><div class="detail-genres">${(genres.length?genres:['Drama']).slice(0,4).map(g=>`<span>${esc(g)}</span>`).join('')}</div><div class="detail-lower"><img class="detail-mini-poster" src="${esc(item.poster||'')}" alt="${esc(item.title)} poster"><div class="detail-credits"><b>About</b><p>${esc(item.overview||'A new story is waiting to be discovered.')}</p><strong>Cast</strong><span>${esc(castNames.join(' · ')||'Cast credits unavailable')}</span></div></div><div class="detail-actions"><button class="detail-play" data-scan-server>${state.sourceBusy?'Checking…':state.sources.length?'Play recommended':'Check playback options'}</button><button class="detail-plus ${saved?'saved':''}" data-shelf-toggle="${esc(item.id)}" data-type="${esc(item.type||'movie')}" aria-label="${saved?'Remove from':'Add to'} watchlist" aria-pressed="${saved}">${saved?'✓':'+'}</button></div></div><aside class="detail-rating"><span>Overall rating</span><strong>${esc(item.rating||'—')}</strong><small>out of 10</small></aside></section>${state.sources.length||state.sourceBusy?`<section class="detail-playback"><div class="detail-playback-head"><div><h2>Playback options</h2><p>Availability, latency, and format support</p></div><span>READY</span></div>${playback}</section>`:''}<div class="detail-extras" data-detail-extras>${detailExtrasView(item)}</div></main>`;}
function detailLoadingView(){const item=normalize(state.modal||{});const backdrop=item.backdrop||item.poster||'';return `<main class="movie-detail detail-loading-page" data-detail-loading aria-busy="true" style="--detail-backdrop:url('${esc(backdrop)}')"><nav class="detail-nav"><button class="detail-brand" data-back-home>${brandLockup()}</button><button class="detail-close" data-close-detail aria-label="Close">${icon('close',17)}</button></nav><section class="detail-stage"><img class="detail-backdrop-media detail-loading-backdrop" src="${esc(backdrop)}" alt="" aria-hidden="true"><div class="detail-copy detail-copy-skeleton"><span>Loading title details</span><i class="detail-skeleton-line detail-skeleton-title"></i><i class="detail-skeleton-line detail-skeleton-facts"></i><div class="detail-skeleton-chips"><i></i><i></i><i></i></div><div class="detail-skeleton-summary"><i></i><i></i><i></i></div><i class="detail-skeleton-action"></i></div><div class="detail-load-status" role="status"><span class="spinner" aria-hidden="true"></span><span>Loading details…</span></div></section></main>`;}
function watchView(){const item=state.modal;const currentIndex=Math.max(0,state.sources.indexOf(state.currentSource));const current=state.currentSource||{};const langs=subtitleLanguages();const track=activeSubtitle();const genres=Array.isArray(item?.genres)?item.genres:(item?.category||'').split(' / ').slice(1,-1);const cast=Array.isArray(item?.cast)?item.cast:(Array.isArray(item?.credits?.cast)?item.credits.cast:[]);const castNames=cast.map(x=>typeof x==='string'?x:x.name).filter(Boolean).slice(0,8);const sourceMenu=state.sources.map((s,i)=>`<button data-quality-source="${i}" class="player-option ${i===currentIndex?'selected':''}"><span><b>${esc(sourceLabel(s)||'Auto')}</b><small>${esc(s.name||'Playback route')} · ${s.latency||'--'}ms</small></span><em>${s.score||'—'}/100</em></button>`).join('');const languageMenu=[`<button data-language-choice="off" class="player-option ${state.selectedLanguage==='off'?'selected':''}"><span><b>Off</b><small>No subtitles</small></span></button>`,...langs.map(s=>`<button data-language-choice="${esc(s.code)}" class="player-option ${state.selectedLanguage===s.code?'selected':''}"><span><b>${esc(s.label)}</b><small>${esc(s.code.toUpperCase())} · ${esc(s.format.toUpperCase())}</small></span></button>`)].join('');const rates=[0.5,0.75,1,1.25,1.5,2];const speedMenu=rates.map(rate=>`<button data-player-rate="${rate}" class="player-option ${rate===1?'selected':''}"><span><b>${rate===1?'Normal':`${rate}×`}</b></span></button>`).join('');const settingsMenu=`<div class="player-menu-group">Playback source &amp; quality</div>${sourceMenu}<div class="player-menu-group">Playback speed</div>${speedMenu}`;return `<main class="watch"><div class="watch-frame"><div class="video-shell controls-visible" style="--poster:url('${esc(item?.backdrop||item?.poster||'')}')">${current.url&&!state.playbackError?`<video autoplay playsinline crossorigin="anonymous" poster="${esc(item?.backdrop||item?.poster||'')}" data-stream-url="${esc(current.url)}">${track?`<track kind="subtitles" label="${esc(track.label)}" srclang="${esc(track.code)}" src="${esc(track.url)}" default>`:''}</video>`:`<div class="video-placeholder"><div class="spinner"></div><strong>${esc(state.playbackError||'Preparing your signal')}</strong><span class="mono">${esc(state.playbackError||current.name||'Connecting to best route…')}</span></div>`}<div class="player-overlay player-overlay-top"><div class="player-now-playing"><strong>${esc(item?.title||'Untitled signal')}</strong><small>${esc(sourceLabel(current)||'Auto')} · ${esc(current.name||'Recommended route')} · ${current.latency||'--'}ms</small></div><button class="player-icon-button" aria-label="Close player" data-back-modal>${icon('close',17)}</button></div><div class="player-center"><button class="player-play-main" data-player-toggle aria-label="Play or pause">${icon('play',24)}</button></div><div class="player-buffering" aria-live="polite"><span class="spinner"></span><b>Loading video…</b></div><div class="player-overlay player-overlay-bottom"><div class="player-timeline"><span data-player-current>0:00</span><input data-player-seek type="range" min="0" max="1000" value="0" aria-label="Seek video"><span data-player-duration>--:--</span></div><div class="player-control-row"><button class="player-icon-button" data-player-toggle aria-label="Play or pause">${icon('play',18)}</button><span class="player-inline-time"><span data-player-current>0:00</span></span><button class="player-icon-button" data-player-mute aria-label="Mute">${playerGlyph('volume',18)}</button><div class="player-popover player-settings"><button class="player-tool-button" data-menu-toggle="settings-menu" aria-label="Server, quality and playback settings">${playerGlyph('settings',16)}<span>Settings</span></button><div class="player-menu" id="settings-menu">${settingsMenu}</div></div><div class="player-popover player-subtitles"><button class="player-tool-button" data-menu-toggle="language-menu" aria-label="Subtitles"><span>CC</span></button><div class="player-menu player-menu-wide" id="language-menu">${languageMenu}</div></div><button class="player-icon-button player-fullscreen-control" data-player-fullscreen aria-label="Enter fullscreen">${icon('fullscreen',18)}</button></div></div></div><section class="movie-info"><div class="info-heading"><div><div class="eyebrow">About the film</div><h3>${esc(item?.title||'Untitled signal')}</h3><div class="info-meta"><span>${esc(item?.year||'')}</span><span>${esc(item?.rating||'—')} rating</span><span>${esc(item?.type||'movie')}</span></div></div><div class="genre-list">${(genres.length?genres:['Genre unavailable']).map(g=>`<span>${esc(g)}</span>`).join('')}</div></div><div class="info-grid"><article><span class="info-label">Synopsis</span><p>${esc(item?.overview||'Synopsis information is not available for this title yet.')}</p></article><article><span class="info-label">Cast</span><div class="cast-list">${(castNames.length?castNames:['Cast credits unavailable']).map(name=>`<span>${esc(name)}</span>`).join('')}</div></article></div></section></div></main>`;}
function watchPlaybackAttempt(video,token){
  playbackMediaEvents?.abort();
  const controller=new AbortController();playbackMediaEvents=controller;
  let seekGraceUntil=0;
  let seekErrorTimer=0;
  const listen=(name,handler)=>video.addEventListener(name,handler,{signal:controller.signal});
  const progressed=()=>{if(!playbackLoadGuard.progress(token))return;clearTimeout(playerBufferingTimer);if(!state.pendingSource&&video.currentTime>.25){state.handoffPlaybackSnapshot={time:video.currentTime,paused:video.paused,muted:video.muted,volume:video.volume,rate:video.playbackRate};state.handoffPlaybackKey=playbackPositionKey();}state.playbackError=null;video.closest('.video-shell')?.classList.remove('has-playback-error');video.closest('.video-shell')?.querySelector('.player-error-overlay')?.setAttribute('aria-hidden','true');clearPlayerLoadingState(video.paused?'paused':'playing');};
  const waiting=()=>{if(video.paused||!playbackLoadGuard.isCurrent(token))return;if(video.seeking||Date.now()<seekGraceUntil)return;if(state.playbackStatus==='buffering'||state.playbackStatus==='stalled')return;state.playbackStatus='buffering';playbackLoadGuard.waiting(token,18000,()=>{if(!playbackLoadGuard.isCurrent(token)||video.seeking||Date.now()<seekGraceUntil)return;setPlaybackState('stalled','Reconnecting…');handlePlaybackFailure(new Error('Playback stalled before progress resumed'),token);});clearTimeout(playerBufferingTimer);playerBufferingTimer=setTimeout(()=>{if(playbackLoadGuard.isCurrent(token)&&!video.paused&&state.playbackStatus==='buffering'){preservePlayerFrame(video);setPlaybackState('buffering','Loading video…');}},260);};
  listen('loadstart',()=>setPlaybackState(state.pendingSource?'switching':'connecting',state.pendingSource?'Switching server…':'Connecting to server…'));
  listen('loadedmetadata',()=>{if(playbackRestorePending)setPlaybackState('loading','Restoring playback position…');else setPlaybackState('loading','Loading video…');});
  listen('playing',progressed);listen('canplay',()=>{if(!state.pendingSource&&!playbackRestorePending)progressed();});listen('loadeddata',()=>{if(video.paused&&!state.pendingSource&&!playbackRestorePending)progressed();});listen('timeupdate',()=>{if(video.currentTime>0)progressed();});
  listen('waiting',waiting);listen('stalled',waiting);listen('seeking',()=>{seekGraceUntil=Date.now()+2500;if(!video.paused&&Date.now()<playerUserSeekUntil)setPlaybackState('seeking','Seeking…');});listen('seeked',()=>{seekGraceUntil=Date.now()+500;if(video.paused||video.readyState>=3)progressed();});listen('pause',()=>{if(video.readyState>=2)clearPlayerLoadingState('paused');});
  listen('error',()=>{if(video.seeking||Date.now()<seekGraceUntil){clearTimeout(seekErrorTimer);seekErrorTimer=window.setTimeout(()=>{if(playbackLoadGuard.isCurrent(token)&&!video.seeking&&Date.now()>=seekGraceUntil)handlePlaybackFailure(video.error||new Error('The media source could not be decoded'),token);},1500);return;}handlePlaybackFailure(video.error||new Error('The media source could not be decoded'),token);});
}
function destroyTransportStream(){
  const session=transportStreamSession;
  transportStreamSession=null;
  if(!session)return;
  try{session.controller?.abort()}catch{}
  try{session.transmuxer?.dispose?.()}catch{}
  try{if(session.objectUrl)URL.revokeObjectURL(session.objectUrl)}catch{}
}
async function probeDirectMedia(url,token){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),3500);
  try{
    const parsedUrl=(()=>{try{return new URL(url)}catch{return null}})();
    if(parsedUrl&&/^(?:www\.)?atlantic\.st$/i.test(parsedUrl.hostname))return 'html';
    const response=await fetch(url,{method:'HEAD',headers:{Accept:'video/*,application/octet-stream;q=0.9'},signal:controller.signal,cache:'no-store'});
    if(!playbackLoadGuard.isCurrent(token))return '';
    const type=String(response.headers.get('content-type')||'').toLowerCase();
    if(type.includes('mpeg')||type.includes('mp2t'))return 'mpegts';
    if(type.includes('text/html')||type.includes('application/xhtml'))return 'html';
    // Some providers mislabel an access-denied HTML page as a media response.
    // Read only a small prefix so the normal source failover can reject it
    // before the WebView renders the provider's block page as the player.
    if(!type.includes('video/')&&!type.includes('audio/')){
      const preview=await fetch(url,{headers:{Accept:'text/html,video/*;q=0.8'},signal:controller.signal,cache:'no-store'});
      const prefix=(await preview.text()).slice(0,8192).toLowerCase();
      if(/atlantic\.st|cloudflare\s+warp\s+vpn|disable\s+it\s+and\s+refresh|unblocked\s+school\s+proxy/.test(prefix))return 'html';
    }
    return '';
  }finally{clearTimeout(timer);}
}
function mountTransportStream(video,url,token,begin){
  const mux=window.muxjs;
  if(!mux?.mp4?.Transmuxer){handlePlaybackFailure(new Error('Transport stream decoder is unavailable'),token);return;}
  const controller=new AbortController();
  const mediaSource=new MediaSource();
  const objectUrl=URL.createObjectURL(mediaSource);
  const session={controller,mediaSource,objectUrl,transmuxer:null,sourceBuffer:null,queue:[],opened:false,ended:false};
  transportStreamSession=session;
  video.src=objectUrl;video.load();
  const drain=()=>{
    if(!session.sourceBuffer||session.sourceBuffer.updating||!session.queue.length)return;
    try{session.sourceBuffer.appendBuffer(session.queue.shift())}catch(error){handlePlaybackFailure(error,token)}
  };
  const onData=segment=>{
    if(!playbackLoadGuard.isCurrent(token))return;
    const init=segment?.initSegment?.byteLength?new Uint8Array(segment.initSegment):null;
    const data=segment?.data?.byteLength?new Uint8Array(segment.data):null;
    if(init)session.queue.push(init);
    if(data)session.queue.push(data);
    drain();
  };
  const finish=()=>{session.ended=true;try{if(mediaSource.readyState==='open'&&!session.sourceBuffer?.updating)mediaSource.endOfStream()}catch{}};
  mediaSource.addEventListener('sourceopen',()=>{
    if(!playbackLoadGuard.isCurrent(token))return;
    try{
      session.sourceBuffer=mediaSource.addSourceBuffer('video/mp4; codecs="avc1.4d401f,mp4a.40.2"');
      session.sourceBuffer.addEventListener('updateend',()=>{drain();if(session.ended&&!session.queue.length)finish()});
      session.opened=true;drain();
    }catch(error){handlePlaybackFailure(error,token)}
  },{once:true});
  try{
    const transmuxer=new mux.mp4.Transmuxer({keepOriginalTimestamps:true});
    session.transmuxer=transmuxer;transmuxer.on('data',onData);transmuxer.on('error',error=>handlePlaybackFailure(error,token));
    void (async()=>{
      try{
        const response=await fetch(url,{headers:{Accept:'video/mp2t,video/*;q=0.9'},signal:controller.signal,cache:'no-store'});
        if(!response.ok||!response.body)throw new Error(`Transport stream request failed (${response.status})`);
        const reader=response.body.getReader();let buffered=0;
        while(true){const {done,value}=await reader.read();if(done)break;if(value?.byteLength){transmuxer.push(value);buffered+=value.byteLength;if(buffered>=512*1024){transmuxer.flush();buffered=0;}}}
        transmuxer.flush();finish();
      }catch(error){if(error?.name!=='AbortError')handlePlaybackFailure(error,token)}
    })();
  }catch(error){handlePlaybackFailure(error,token)}
}
function playbackSourceUrl(source={},fallback=''){return String(source?.playbackUrl||source?.url||fallback||'').trim();}
function mountStream(){
  if(state.page!=='watch'||state.playbackError)return;
  const video=document.querySelector('.watch-frame video');if(!video)return;
  video.autoplay=false;video.removeAttribute('autoplay');
  const source=state.pendingSource||state.currentSource;
  const switching=Boolean(state.pendingSource);const recovery=state.playbackStatus==='recovering'||state.playbackStatus==='retrying';
  preservePlayerFrame(video);setPlaybackState(switching?'switching':recovery?'reconnecting':'loading',switching?'Switching server…':recovery?'Reconnecting…':Number(state.pendingPlayback?.snapshot?.time)>.25?'Restoring playback position…':'Preparing playback…');
  attachPlayerRuntime(video);
  playbackLoadGuard.cancel();playbackMediaEvents?.abort();playbackMediaEvents=null;
  destroyTransportStream();
  if(hlsInstance){hlsInstance.destroy();hlsInstance=null;}
  if(dashInstance){try{dashInstance.reset?.();}catch{}dashInstance=null;}
  refreshQualityOptions();
  video.pause();video.removeAttribute('src');video.removeAttribute('data-stream-url');video.load();
  const url=playbackSourceUrl(source);
  if(url)video.dataset.streamUrl=url;
  video.dataset.streamProvider=String(source?.provider||source?.server||source?.routeName||'');
  const kind=source?.playbackKind||playbackMediaKind({url,type:source?.type});
  const pending=state.pendingPlayback;state.pendingPlayback=null;playbackRestorePending=Number(pending?.snapshot?.time)>.25;
  state.playbackError=null;state.playbackStatus=switching?'switching':recovery?'reconnecting':'loading';
  video.closest('.video-shell')?.classList.remove('has-playback-error');
  video.closest('.video-shell')?.querySelector('.player-error-overlay')?.setAttribute('aria-hidden','true');
  const token=playbackLoadGuard.begin(45000,()=>handlePlaybackFailure(new Error('Timed out while starting the selected media source'),token));
  playbackAttemptId=token;playbackFailureHandled=0;
  watchPlaybackAttempt(video,token);
  const begin=()=>restorePlayback(pending?.snapshot,pending?.forcePlay||false,token,()=>{playbackRestorePending=false;if(video.paused&&!pending?.forcePlay)clearPlayerLoadingState('paused');completePendingSource(video,token);});
  // Direct-origin fallbacks are only a recovery route. Preflight them before
  // handing the URL to HLS/native media so an upstream HTML block page can
  // never be rendered as if it were the movie. Provider-worker routes and
  // subtitle/audio handling remain unchanged.
  if(source?.transport==='direct-origin-fallback'&&!source.__directOriginChecked){
    void probeDirectMedia(url,token).then(mediaKind=>{
      if(!playbackLoadGuard.isCurrent(token))return;
      if(mediaKind==='html'){
        handlePlaybackFailure(new Error('Fallback provider returned an access page instead of a media stream'),token);
        return;
      }
      source.__directOriginChecked=true;
      mountStream();
    }).catch(()=>{
      if(playbackLoadGuard.isCurrent(token))handlePlaybackFailure(new Error('Fallback media route could not be verified'),token);
    });
    return;
  }
  if(kind==='hls'&&window.Hls&&window.Hls.isSupported()){
    const hlsUrlKind=requestUrl=>{try{const parsed=new URL(requestUrl,location.href);const inner=parsed.searchParams.get('url')||requestUrl;return /\.m3u8(?:$|[?#])/i.test(inner)?'manifest':'segment';}catch{return /\.m3u8(?:$|[?#])/i.test(String(requestUrl))?'manifest':'segment';}};
    const player=new window.Hls({enableWorker:true,lowLatencyMode:false,manifestLoadingTimeOut:12000,manifestLoadingMaxRetry:1,levelLoadingTimeOut:15000,levelLoadingMaxRetry:1,fragLoadingTimeOut:20000,fragLoadingMaxRetry:2,xhrSetup:(xhr,requestUrl)=>{if(hlsUrlKind(requestUrl)==='segment'){/* Some playback relays label MPEG-TS fragments as image/jpeg or use .jpg/.html/.js names. Android WebView otherwise may create its decoder but refuse to append the bytes. */try{xhr.overrideMimeType?.('video/mp2t');}catch{}}}});
    audioTrackManuallySelected=false;
    hlsInstance=player;player.loadSource(url);player.attachMedia(video);
    const refreshHlsSubtitles=()=>{if(hlsInstance!==player)return;const tracks=(player.subtitleTracks||[]).map((track,index)=>({hlsIndex:index,url:track.url||'',lang:track.lang||track.language||'und',label:track.name||track.lang||`Subtitle ${index+1}`,format:'hls'}));if(!tracks.length)return;state.subtitles=mergeSubtitleTracks(state.subtitles,tracks);if(playerSettingsPage==='subtitles')renderSettingsPage('subtitles');};
    const selectAdvertisedAudio=()=>{if(hlsInstance!==player)return;const advertised=sourceAudioLanguageHints(source);const titleLanguage=languageName(state.modal?.original_language||state.modal?.originalLanguage||'');const expected=titleLanguage?[titleLanguage,...advertised.filter(language=>language.toLowerCase()!==titleLanguage.toLowerCase())]:advertised;const tracks=player.audioTracks||[];const requestedAudio=audioTrackManuallySelected?playbackPreferences.audioLanguage:'';const match=chooseAudioTrackIndex(tracks,expected,requestedAudio);if(match>=0&&!audioTrackManuallySelected&&player.audioTrack!==match){player.audioTrack=match;}const active=tracks[Number(player.audioTrack)];const activeLanguage=detectedAudioLanguage(active)||active?.name||'';source.audioLanguageStatus=expected.length?(match<0?(tracks.length?`Requested ${expected.join(', ')} · stream exposes ${tracks.map(track=>detectedAudioLanguage(track)||track.name||'unlabelled').join(', ')}; requested language unavailable`:`Requested ${expected.join(', ')} · stream exposes no selectable audio renditions; actual audio unverified`):`Stream rendition metadata: ${activeLanguage||expected.join(', ')} · audible content not independently verified`):(active?`Stream rendition metadata: ${activeLanguage||'language unknown'} · audible content not independently verified`:'Audio track language not exposed by this stream');playbackDiagnostics.record('audio-renditions',{contentId:String(state.modal?.id||''),server:String(source.server||source.provider||'unknown'),advertised,requested:expected,tracks:tracks.map(track=>({language:detectedAudioLanguage(track)||'',name:String(track.name||'')})),selectedIndex:Number(player.audioTrack),selectedLanguage:activeLanguage});if(playerSettingsPage==='server'||playerSettingsPage==='audio')renderSettingsPage(playerSettingsPage);};
    if(window.Hls.Events.AUDIO_TRACKS_UPDATED)player.on(window.Hls.Events.AUDIO_TRACKS_UPDATED,selectAdvertisedAudio);
    if(window.Hls.Events.AUDIO_TRACK_SWITCHED)player.on(window.Hls.Events.AUDIO_TRACK_SWITCHED,(_,data)=>{if(hlsInstance!==player)return;const track=player.audioTracks?.[Number(data?.id)];if(track){source.detectedAudioLanguage=detectedAudioLanguage(track);source.audioLanguageStatus=`Selected rendition metadata: ${source.detectedAudioLanguage||track.name||'language unknown'} · audible content not independently verified`;playbackDiagnostics.record('audio-rendition-selected',{contentId:String(state.modal?.id||''),server:String(source.server||source.provider||'unknown'),index:Number(data?.id),language:source.detectedAudioLanguage||''});if(playerSettingsPage==='server'||playerSettingsPage==='audio')renderSettingsPage(playerSettingsPage);}});
    if(window.Hls.Events.SUBTITLE_TRACKS_UPDATED)player.on(window.Hls.Events.SUBTITLE_TRACKS_UPDATED,refreshHlsSubtitles);
    player.on(window.Hls.Events.MANIFEST_PARSED,()=>{state.requestedQualityLevel=-1;state.appliedQualityLevel=player.currentLevel;refreshQualityOptions();selectAdvertisedAudio();begin();});
    player.on(window.Hls.Events.MANIFEST_PARSED,refreshHlsSubtitles);
    if(window.Hls.Events.CUES_PARSED)player.on(window.Hls.Events.CUES_PARSED,(_,data)=>{if(hlsInstance!==player||!Number.isInteger(state.activeHlsSubtitleIndex)||state.activeHlsSubtitleIndex!==player.subtitleTrack)return;applySubtitleTiming(video);const trackCount=[...(video.textTracks||[])].filter(track=>track.mode==='showing'&&track.cues?.length).length;const parsed=Array.isArray(data?.cues)?data.cues.length:0;if(trackCount||parsed){const cue=data?.cues?.[0];playbackDiagnostics.record('hls-subtitle-cues',{contentId:String(state.modal?.id||''),server:String(source.server||source.provider||'unknown'),trackIndex:state.activeHlsSubtitleIndex,mediaTime:Number(video.currentTime.toFixed(3)),cueCount:parsed,firstCueStart:Number.isFinite(Number(cue?.startTime))?Number(Number(cue.startTime).toFixed(3)):null,firstCueEnd:Number.isFinite(Number(cue?.endTime))?Number(Number(cue.endTime).toFixed(3)):null,duration:Number.isFinite(video.duration)?Number(video.duration.toFixed(3)):null});activeSubtitleReady=true;subtitleLoadErrorId='';syncSubtitleControls();}});
    player.on(window.Hls.Events.MANIFEST_PARSED,()=>{const height=playbackPreferences.qualityHeight;const index=height?player.levels.findIndex(level=>Number(level.height)===height):-1;if(index>=0){state.requestedQualityLevel=index;player.currentLevel=index;}else if(height){savePlaybackPreferences({qualityHeight:0});}});
    player.on(window.Hls.Events.LEVEL_SWITCHED,(_,data)=>{if(hlsInstance!==player)return;state.appliedQualityLevel=Number(data?.level);refreshQualityOptions();syncQualityStatus(video);});
    player.on(window.Hls.Events.ERROR,(_,data)=>{
      if(!data?.fatal||hlsInstance!==player)return;
      const error=new Error(`HLS ${data.type||'playback'}: ${data.details||'fatal source error'}`);
      // A seek can briefly make HLS report a fatal media/network error while
      // the requested fragment is being replaced. Do not rotate providers in
      // that window: the current route is still valid and the player may
      // recover on its own. Genuine startup failures still fail immediately.
      if(video.seeking||state.playbackStatus==='seeking'){
        window.setTimeout(()=>{
          if(!playbackLoadGuard.isCurrent(token)||hlsInstance!==player||video.seeking)return;
          if(video.readyState<2||video.error)handlePlaybackFailure(error,token);
        },1800);
        return;
      }
      handlePlaybackFailure(error,token);
    });
    return;
  }
  if(kind==='hls'&&!video.canPlayType('application/vnd.apple.mpegurl')){handlePlaybackFailure(new Error('This device cannot decode this HLS source'),token);return;}
  if(kind==='dash'){
    if(window.dashjs?.MediaPlayer){
      const player=window.dashjs.MediaPlayer().create();
      dashInstance=player;
      player.initialize(video,url,false);
      const events=window.dashjs.MediaPlayer.events||{};
      player.on(events.STREAM_INITIALIZED||'streamInitialized',begin);
      player.on(events.ERROR||'error',event=>{if(dashInstance===player)handlePlaybackFailure(new Error(event?.error?.message||'DASH playback failed'),token);});
      return;
    }
    if(video.canPlayType('application/dash+xml')){video.src=url;video.load();begin();return;}
    handlePlaybackFailure(new Error('This device cannot decode DASH playback directly'),token);return;
  }
  if(kind==='mpegts'){mountTransportStream(video,url,token,begin);return;}
  if(!kind){handlePlaybackFailure(new Error('The provider returned a URL that is not a supported direct media source'),token);return;}
  if(kind==='file'){
    void probeDirectMedia(url,token).then(mediaKind=>{
      if(!playbackLoadGuard.isCurrent(token))return;
      if(mediaKind==='html'){
        handlePlaybackFailure(new Error('Provider returned an embed page instead of a media stream'),token);
        return;
      }
      if(mediaKind==='mpegts'){
        source.playbackKind='mpegts';
        mountTransportStream(video,url,token,begin);
        return;
      }
      video.src=url;video.load();begin();
    }).catch(()=>{if(playbackLoadGuard.isCurrent(token)){video.src=url;video.load();begin();}});
    return;
  }
  video.src=url;video.load();begin();
}
function currentViewKey(){if(state.loading||['watch','detail'].includes(state.page))return '';if(state.page==='search')return 'search';if(state.page==='movies')return `catalogue:${state.catalogue}`;if(state.page==='library')return `library:${state.libraryMode}:${state.libraryTab}`;return state.page;}
function viewSignature(key){if(key==='home')return 'home:v1';if(key==='search')return `search:${state.query.trim().toLowerCase()}:${state.searching}:${state.searchError||''}:${state.searchPage}:${state.results.map(item=>`${item.type||'movie'}:${item.id}`).join(',')}:${state.favoriteGenres.join(',')}:${(state.shelf.watchlist||[]).map(item=>item.id).join(',')}:${(state.shelf.pending||[]).length}:${(state.shelf.watched||[]).length}`;if(key.startsWith('catalogue:')){const mode=key.split(':')[1];return `${key}:${state.catalogueInitialized[mode]}:${state.catalogueVisible}:${state.catalogueHydrating}:${state.catalogueAppending&&state.catalogueAppendingMode===mode}:${state.discoveryHasMore[mode]}:${state.discovery[mode]?.length||0}:${mode==='series'?state.dramas.length:mode==='anime'?state.animeBest.length:mode==='kids'?state.kids.length:state.extras.live.length}`;}if(key.startsWith('library:')){const tab=key.split(':').at(-1);return `${key}:${(state.shelf[tab]||[]).map(item=>String(item.id)).join(',')}`;}return key;}
const pendingCatalogueReconciliations=new WeakSet();
let lastSectionNavigationAt=0;
function reconcileCachedCatalogue(main,mode,{updateButton=true}={}){const grid=main?.querySelector('.catalogue-grid');if(!grid)return;const items=displayCatalogueItems(mode).filter(hasArtwork).slice(0,state.catalogueVisible);const nodes=new Map([...grid.querySelectorAll('.card[data-card-key]')].map(item=>[item.dataset.cardKey,item]));const template=document.createElement('template');const fragment=document.createDocumentFragment();for(const [index,item] of items.entries()){const markup=card(item,index);template.innerHTML=markup;const fresh=template.content.firstElementChild;if(!fresh)continue;const node=nodes.get(fresh.dataset.cardKey)||fresh;nodes.set(node.dataset.cardKey,node);fragment.append(node);}grid.replaceChildren(fragment);const count=main.querySelector('.library-count');if(count)count.textContent=`${displayCatalogueItems(mode).filter(hasArtwork).length}${state.discoveryHasMore[mode]?'+':''} titles`;if(updateButton)updateCatalogueMoreButton(mode);}
function reconcileCachedCatalogueWhenIdle(main,mode,key){if(!state.catalogueInitialized[mode]&&state.catalogueHydrating){pendingCatalogueReconciliations.delete(main);return;}const grid=main?.querySelector('.catalogue-grid');if(!grid){pendingCatalogueReconciliations.delete(main);return;}const items=displayCatalogueItems(mode).filter(hasArtwork).slice(0,state.catalogueVisible);const nodes=new Map([...grid.querySelectorAll('.card[data-card-key]')].map(item=>[item.dataset.cardKey,item]));const template=document.createElement('template');const fragment=document.createDocumentFragment();let index=0;const finish=()=>{grid.replaceChildren(fragment);const count=main.querySelector('.library-count');if(count)count.textContent=`${displayCatalogueItems(mode).filter(hasArtwork).length}${state.discoveryHasMore[mode]?'+':''} titles`;const visible=activeViewKey===key&&main.isConnected;if(visible)updateCatalogueMoreButton(mode);pendingCatalogueReconciliations.delete(main);viewCache.set(key,viewSignature(key),main);};const work=deadline=>{if(Date.now()-lastSectionNavigationAt<450||Date.now()-lastForegroundInputAt<700){window.setTimeout(schedule,250);return;}let processed=0;while(index<items.length&&processed<2&&(processed===0||deadline.timeRemaining()>2)){const item=items[index];const markup=card(item,index);template.innerHTML=markup;const fresh=template.content.firstElementChild;if(fresh){const node=nodes.get(fresh.dataset.cardKey)||fresh;nodes.set(node.dataset.cardKey,node);fragment.append(node);}index++;processed++;}if(index>=items.length){finish();return;}schedule();};const schedule=()=>scheduleIdleWork(work);schedule();}
function syncSavedCard(previous,next){const previousSave=previous.querySelector('.card-save');const nextSave=next.querySelector('.card-save');if(previousSave&&nextSave){previousSave.className=nextSave.className;previousSave.setAttribute('aria-label',nextSave.getAttribute('aria-label')||'');previousSave.setAttribute('aria-pressed',nextSave.getAttribute('aria-pressed')||'false');previousSave.textContent=nextSave.textContent;}}
function retainCards(cards){for(const next of app.querySelectorAll('.card[data-card-key]')){const previous=cards.get(next.dataset.cardKey);if(!previous)continue;syncSavedCard(previous,next);next.replaceWith(previous);}}
const homeRailScrollPositions=new Map();
function captureHomeRailPositions(){
 if(activeViewKey!=='home')return;
 document.querySelectorAll('.home-reference [data-home-shelf]').forEach(shelf=>{
  const rail=shelf.querySelector('.rail,.grid');
  if(rail)homeRailScrollPositions.set(shelf.dataset.homeShelf,rail.scrollLeft);
 });
}
function restoreHomeRailPositions(){
 requestAnimationFrame(()=>{
  if(activeViewKey!=='home')return;
  document.querySelectorAll('.home-reference [data-home-shelf]').forEach(shelf=>{
   const rail=shelf.querySelector('.rail,.grid');
   const position=homeRailScrollPositions.get(shelf.dataset.homeShelf);
   if(rail&&Number.isFinite(position))rail.scrollLeft=position;
  });
 });
}
function restoreScroll(key,position){if(!key)return;requestAnimationFrame(()=>{if(activeViewKey===key){window.scrollTo({top:Math.min(Math.max(0,position),Math.max(0,document.documentElement.scrollHeight-window.innerHeight)),behavior:'instant'});if(key==='home')restoreHomeRailPositions();}});}
function catalogueCardsMatch(main,mode){const items=displayCatalogueItems(mode).filter(hasArtwork).slice(0,state.catalogueVisible);const cards=main?.querySelectorAll('.catalogue-grid > .card[data-card-key]');return Boolean(cards&&cards.length===items.length&&items.every((item,index)=>{const node=cards[index];return node.dataset.cardKey===`movies:${item.type||'movie'}:${item.id}`&&node.querySelector('h3')?.textContent===item.title&&node.querySelector('.poster img')?.getAttribute('src')===item.poster;}));}
function appendCatalogueCardsWhenIdle(main,mode,key,items,startIndex,signature=viewSignature(key)){const grid=main?.querySelector('.catalogue-grid');if(!grid||startIndex>=items.length)return;pendingCatalogueReconciliations.add(main);let index=startIndex;const append=deadline=>{if(!main.isConnected||activeViewKey!==key||state.page!=='movies'||state.catalogue!==mode)return;if(viewSignature(key)!==signature){reconcileCachedCatalogueWhenIdle(main,mode,key);return;}const fragment=document.createDocumentFragment();let count=0;while(index<items.length&&count<2&&(count===0||deadline.timeRemaining()>2)){const item=items[index];const template=document.createElement('template');template.innerHTML=card(item,index,'',{checkAvailability:false});const node=template.content.firstElementChild;if(node)fragment.append(node);index++;count++;}grid.append(fragment);if(index<items.length){scheduleIdleWork(append);return;}pendingCatalogueReconciliations.delete(main);viewCache.set(key,viewSignature(key),main);updateCatalogueMoreButton(mode);scheduleIdleWork(()=>items.forEach(queueProviderAvailability));};scheduleIdleWork(append);}
function updateSectionNavigation(){for(const button of app.querySelectorAll('.topbar .nav [data-nav],.topbar .nav [data-catalogue],.mobile-bottom-nav [data-nav],.mobile-bottom-nav [data-catalogue]')){const active=button.hasAttribute('data-nav')?state.page==='home':state.page==='movies'&&button.dataset.catalogue===state.catalogue;button.classList.toggle('active',active);if(button.closest('.mobile-bottom-nav'))button.setAttribute('aria-current',active?'page':'false');}const search=app.querySelector('[data-open-search]');search?.classList.toggle('active',state.page==='search');search?.setAttribute('aria-pressed',String(state.page==='search'));}
function animateSectionEntrance(main){if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;const target=main?.querySelector('.catalogue-page .section-head,.home-reference .stage-copy');if(!target?.animate)return;target.animate([{opacity:.78,transform:'translate3d(0,5px,0)'},{opacity:1,transform:'translate3d(0,0,0)'}],{duration:135,easing:'cubic-bezier(.2,.7,.25,1)'});}
function renderCachedSectionTransition(){if(!activeViewKey||state.toast||state.modal||!['home','movies','library','search'].includes(state.page))return false;const nextKey=currentViewKey();const canTransition=nextKey==='home'||nextKey.startsWith('catalogue:')||nextKey.startsWith('library:')||nextKey==='search';if(!nextKey||nextKey===activeViewKey||!canTransition)return false;const shellNode=app.querySelector('.app-shell');const currentMain=shellNode?.querySelector(':scope > main');if(!shellNode||!currentMain)return false;const previousKey=activeViewKey;lastSectionNavigationAt=Date.now();const currentScroll=window.scrollY;viewCache.set(previousKey,pendingCatalogueReconciliations.has(currentMain)?viewCache.signature(previousKey):viewSignature(previousKey),currentMain);state.scrollPositions[previousKey]=currentScroll;const signature=viewSignature(nextKey);const previousSignature=viewCache.signature(nextKey);const allowStale=nextKey.startsWith('catalogue:');let nextMain=viewCache.get(nextKey,signature,{allowStale});let generated=false;let reconcilePending=false;let coldCatalogueItems=null;let catalogueSeedCount=0;if(nextMain){if(nextKey.startsWith('catalogue:')){const mode=nextKey.split(':')[1];if((previousSignature!==signature||pendingCatalogueReconciliations.has(nextMain))&&!catalogueCardsMatch(nextMain,mode)){reconcilePending=true;pendingCatalogueReconciliations.add(nextMain);}else viewCache.set(nextKey,signature,nextMain);}}else{const template=document.createElement('template');if(state.page==='movies'){const mode=state.catalogue||'live';coldCatalogueItems=displayCatalogueItems(mode).filter(hasArtwork).slice(0,state.catalogueVisible);catalogueSeedCount=coldCatalogueItems.length;template.innerHTML=cataloguePageView({initialCardCount:catalogueSeedCount,checkAvailability:false});}else template.innerHTML=state.page==='home'?homeView():state.page==='library'?libraryView():searchView();nextMain=template.content.firstElementChild;if(!nextMain)return false;generated=true;if(nextKey.startsWith('catalogue:')&&coldCatalogueItems?.length>catalogueSeedCount)pendingCatalogueReconciliations.add(nextMain);else viewCache.set(nextKey,signature,nextMain);}currentMain.replaceWith(nextMain);activeViewKey=nextKey;updateSectionNavigation();updateAmbientBackdrop();syncPageLoadingOverlay();if(state.page==='home')injectResumeShelf();if(generated){if(state.page==='home')injectHomeEditorialShelves();settlePosterFrames();bind();bindRailDepthEffects();}if(nextKey.startsWith('catalogue:')&&!generated&&previousSignature!==signature&&!reconcilePending)updateCatalogueMoreButton(nextKey.split(':')[1]);restoreScroll(nextKey,state.scrollPositions[nextKey]||0);animateSectionEntrance(nextMain);if(reconcilePending)reconcileCachedCatalogueWhenIdle(nextMain,nextKey.split(':')[1],nextKey);else if(coldCatalogueItems?.length>catalogueSeedCount)appendCatalogueCardsWhenIdle(nextMain,state.catalogue, nextKey,coldCatalogueItems,catalogueSeedCount);if(nextKey==='search'&&previousKey!=='search')queueMicrotask(()=>{const input=app.querySelector('.search-page #search');if(input){input.focus();input.setSelectionRange(input.value.length,input.value.length);}});return true;}
function renderActiveCatalogueUpdate(){if(!activeViewKey?.startsWith('catalogue:')||activeViewKey!==currentViewKey()||state.toast||state.modal)return false;const main=app.querySelector('.app-shell > main');if(!main)return false;const mode=activeViewKey.split(':')[1];if(!state.catalogueInitialized[mode]&&state.catalogueHydrating){updateSectionNavigation();syncPageLoadingOverlay();return true;}if(!catalogueCardsMatch(main,mode)&&!pendingCatalogueReconciliations.has(main)){pendingCatalogueReconciliations.add(main);reconcileCachedCatalogueWhenIdle(main,mode,activeViewKey);}else if(!pendingCatalogueReconciliations.has(main))updateCatalogueMoreButton(mode);updateSectionNavigation();syncPageLoadingOverlay();viewCache.set(activeViewKey,pendingCatalogueReconciliations.has(main)?viewCache.signature(activeViewKey):viewSignature(activeViewKey),main);return true;}
function render() { if(startupIntroPending&&state.page==='home'){startupRenderDeferred=true;return;}if(state.page==='search'&&app.querySelector('.search-page #search')){updateSearchView();return;}const wasSearchView=activeViewKey==='search';playerMenuPortal.close();if(renderCachedSectionTransition())return;if(renderActiveCatalogueUpdate())return;const nextViewKey=currentViewKey();const signature=nextViewKey?viewSignature(nextViewKey):'';const sameView=Boolean(activeViewKey&&activeViewKey===nextViewKey);const currentScroll=window.scrollY;const previousCards=sameView?new Map([...app.querySelectorAll('.card[data-card-key]')].map(card=>[card.dataset.cardKey,card])):new Map();if(activeViewKey&&!sameView){const currentMain=app.querySelector('main');if(currentMain)viewCache.set(activeViewKey,viewSignature(activeViewKey),currentMain);state.scrollPositions[activeViewKey]=currentScroll;}const cachedSignature=nextViewKey?viewCache.signature(nextViewKey):'';const cachedMain=nextViewKey&&!(nextViewKey==='search'&&cachedSignature!==signature)?viewCache.get(nextViewKey,signature,{allowStale:true}):null;if(cachedMain&&nextViewKey.startsWith('catalogue:')){if(viewCache.signature(nextViewKey)!==signature&&!catalogueCardsMatch(cachedMain,nextViewKey.split(':')[1]))reconcileCachedCatalogue(cachedMain,nextViewKey.split(':')[1]);viewCache.set(nextViewKey,signature,cachedMain);}const content=cachedMain?'<main data-cached-view-slot></main>':state.loading&&state.page==='home'?loadingView():state.page==='watch'?watchView():state.page==='detail'?(state.detailLoading?detailLoadingView():detailView()):state.page==='home'?homeView():state.page==='library'?libraryView():state.page==='search'?searchView():cataloguePageView();app.innerHTML=shell(content);if(cachedMain)app.querySelector('[data-cached-view-slot]')?.replaceWith(cachedMain);else retainCards(previousCards);activeViewKey=nextViewKey;updateAmbientBackdrop();injectResumeShelf();injectHomeEditorialShelves();injectDetailExtras();if(!cachedMain)settlePosterFrames();syncArcadeLoadingMotion();const searchInput=app.querySelector('#search');if(searchInput){searchInput.setAttribute('autocomplete','off');searchInput.setAttribute('spellcheck','false');searchInput.setAttribute('autocapitalize','off');}bind();bindRailDepthEffects();if(sameView)restoreScroll(nextViewKey,currentScroll);else restoreScroll(nextViewKey,state.scrollPositions[nextViewKey]||0);if(state.page==='watch')queueMicrotask(()=>{mountStream();injectEpisodeBrowser();});if(state.page==='search'&&!wasSearchView)queueMicrotask(()=>{const input=document.querySelector('#search');if(input){input.focus();input.setSelectionRange(input.value.length,input.value.length);}}); }
// A fullscreen transition must never leak into a non-player view. Android
// WebView can deliver the fullscreen callback after the close handler has
// already requested the detail page; clear the global lock at the render
// boundary so the detail view cannot inherit hidden navigation or overflow
// locking and become visually zoomed/non-scrollable.
const renderWithFullscreenCleanup=render;
render=function(){
  // Keep the real retro loading surface mounted under the native intro. Once
  // it exists, progress updates mutate only its live labels; replacing this
  // root was restarting every glitch/dot timeline on every warm-up event.
  if(startupIntroPending&&state.loading){
    startupRenderDeferred=true;
    // Mount the loading shell beneath the native intro. The intro remains the
    // visible layer, but the WebView is never blank when that layer dismisses.
    const introGate=startupIntroPending;
    startupIntroPending=false;
    renderWithFullscreenCleanup();
    startupIntroPending=introGate;
    return;
  }
  if(state.loading&&state.page==='home'&&app.querySelector('.arcade-loading')){
    updateArcadeLoadingView();
    syncArcadeLoadingMotion();
    return;
  }
  // Once Home has published its prepared snapshot, a same-route state update
  // must not rebuild the page. Rebuilding app.innerHTML and then re-inserting
  // cards still recreates rails, image elements, and layout work; on Android
  // that is visible as cards disappearing/reappearing during scroll. Keep the
  // published DOM and update only the small pieces that are allowed to change.
  if(!state.loading&&state.page==='home'&&activeViewKey==='home'&&currentViewKey()==='home'&&app.querySelector('.home-reference')){
    updateAmbientBackdrop();
    syncFeaturedCarouselFromState();
    updateToastNode();
    updateSectionNavigation();
    return;
  }
  if(state.page!=='watch'){
    const locked=document.documentElement.classList.contains('player-fullscreen')||document.documentElement.classList.contains('player-fullscreen-fallback')||Boolean(document.fullscreenElement);
    if(locked){
      document.documentElement.classList.remove('player-fullscreen','player-fullscreen-fallback');
      document.body?.style.removeProperty('overflow');
      if(document.fullscreenElement&&document.exitFullscreen)void document.exitFullscreen().catch(()=>{});
      void setPlaybackOrientation('portrait');
      clearTimeout(playerControlsTimer);
    }
  }
  // Re-seed the bounded route cache with the immutable prepared Home view
  // before a navigation transition. This prevents repeated visits through
  // auxiliary routes from evicting Home and forcing a fresh rail build.
  if(state.page==='home'&&preparedHomeView&&!app.querySelector('.home-reference')){
    viewCache.set('home',preparedHomeSignature,preparedHomeView);
  }
  const result=renderWithFullscreenCleanup();
  if(state.page==='search'&&!state.query.trim())scheduleSearchRecommendations();
  return result;
};
function toast(message){state.toast=message;render();setTimeout(()=>{state.toast=null;render()},2800)}
const serviceMessage=error=>error instanceof ApiError?error.userMessage:'The request could not be completed. Please try again.';
window.addEventListener('spicexlstartuprecovery',()=>{
 finishStartupRenderGate();
 if(state.loading){
  void prepareStartupWarmup().then(async()=>{
   if(!state.loading)return;
   await finishArcadeLoadingTransition();
   state.home=ensureHomeRails(state.home||{hero:fallback[0],rails:{trending_movies:{results:fallback},popular_movies:{results:fallback},new_releases:{results:fallback}}});
   homeHasLiveFeed=Boolean(cachedHome||state.home);
   await revealPreparedHome();
   homeLastLoadedAt=Date.now();
  });
 }
});
const REMOVED_HOME_SHELVES=new Set(['family_movies']);
function ensureHomeRails(home){const rails=Object.fromEntries(Object.entries(home?.rails||{}).filter(([key])=>!REMOVED_HOME_SHELVES.has(key)).map(([key,rail])=>[key,{...rail,results:sortHomeShelfItems(key,unique(Array.isArray(rail?.results)?rail.results:[])).slice(0,homeRailLimit)}]));const rows=Object.values(rails).flatMap(rail=>rail.results);const movies=sortHomeShelfItems('new_releases',unique(rows.filter(item=>item.type==='movie')));const series=sortHomeShelfItems('popular_tv',unique(rows.filter(item=>item.type==='tv'||item.type==='series')));const movieBackup=movies.length?movies:fallback;const anyBackup=rows.length?sortHomeShelfItems('new_releases',unique(rows)):fallback;for(const key of ['trending_movies','popular_movies','new_releases','action_movies','scifi_movies','thriller_movies','comedy_movies']){const items=sortHomeShelfItems(key,unique((rails[key]?.results||[]).filter(item=>item.type==='movie')));rails[key]={...(rails[key]||{}),results:(items.length?items:key==='new_releases'?[]:movieBackup).slice(0,homeRailLimit)};}const tvItems=sortHomeShelfItems('popular_tv',unique((rails.popular_tv?.results||[]).filter(item=>item.type==='tv'||item.type==='series')));rails.popular_tv={...(rails.popular_tv||{}),results:(tvItems.length?tvItems:series.length?series:anyBackup).slice(0,homeRailLimit)};return {...home,hero:normalize(home?.hero||movieBackup[0]||fallback[0]),rails};}
function isFreshNewRelease(item){const added=catalogueAddedScore(item);if(Number.isFinite(added)&&added>0&&Date.now()-added<=120*24*60*60*1000)return true;const released=Date.parse(String(item?.release_date||item?.releaseDate||''));return Number.isFinite(released)&&released<=Date.now()&&Date.now()-released<=18*31*24*60*60*1000;}
const ensureHomeRailsWithoutStaleNewReleases=ensureHomeRails;
ensureHomeRails=function(home){const next=ensureHomeRailsWithoutStaleNewReleases(home);const rail=next.rails?.new_releases;const fresh=(rail?.results||[]).filter(isFreshNewRelease);const top=next.rails?.top_rated_movies;const topMovies=(top?.results||[]).filter(item=>item?.type==='movie');return {...next,rails:{...next.rails,new_releases:{...(rail||{}),results:fresh.slice(0,homeRailLimit)},top_rated_movies:{...(top||{}),results:topMovies.slice(0,homeRailLimit)}}};};
async function loadRegionalDramaCollections(){
 if(state.regionalDramasLoading)return;state.regionalDramasLoading=true;const lookup=async query=>{try{const data=await homePrefetchApi(`/api/search?q=${encodeURIComponent(query)}&page=1`);const rows=(data.results||[]).filter(item=>item.type==='tv');const key=titleKey(query);return rows.find(item=>titleKey(item)===key)||null}catch{return null}};const collect=async(queries,language,cached)=>{const known=new Map(cached.map(item=>[String(item.id),item]));const uniqueQueries=[...new Map(queries.map(query=>[titleKey(query),query])).values()];const candidates=[];const seen=new Set();for(let index=0;index<uniqueQueries.length&&candidates.length<homeRailLimit*3;index+=12){await waitForHomeIdle();const batch=await Promise.all(uniqueQueries.slice(index,index+12).map(lookup));await waitForHomeIdle();for(const item of batch){if(!item?.id||seen.has(String(item.id))||!hasArtwork(item))continue;seen.add(String(item.id));candidates.push(item);}}const verified=cached.slice(0,homeRailLimit);for(let offset=0;offset<candidates.length&&verified.length<homeRailLimit;offset+=12){await waitForHomeIdle();const batchCandidates=candidates.slice(offset,offset+12).filter(item=>!known.has(String(item.id)));const details=await Promise.allSettled(batchCandidates.map(item=>homePrefetchApi(`/api/details?id=${encodeURIComponent(item.id)}&type=tv`)));await waitForHomeIdle();for(let index=0;index<details.length;index++){const result=details[index];if(result.status!=='fulfilled')continue;const source=batchCandidates[index];const detail=normalize({...source,...result.value,type:'tv'});const originalLanguage=String(detail.original_language||detail.originalLanguage||'').toLowerCase();if(originalLanguage===language&&hasArtwork(detail)&&!cachedTitleUnavailable(detail))verified.push(detail);if(verified.length>=homeRailLimit)break;}}return sortRegionalDramas(uniqueTitles(verified)).slice(0,homeRailLimit);};try{const korean=await collect(KDRAMA_QUERIES,'ko',state.kdramas);await waitForHomeIdle();const chinese=await collect(CDRAMA_QUERIES,'zh',state.cdramas);await waitForHomeIdle();state.kdramas=korean;state.cdramas=chinese;writeHomeCategoryCache({kdramas:{results:korean},cdramas:{results:chinese},airing_anime:{results:state.home?.rails?.airing_anime?.results||[]}});if(state.home){const rails={...state.home.rails,kdramas:{...(state.home.rails.kdramas||{}),results:korean},cdramas:{...(state.home.rails.cdramas||{}),results:chinese}};state.home=ensureHomeRails({...state.home,rails});writeHomeSnapshot(window.localStorage,state.home);}if(state.page==='home')updateHomeShelves(['kdramas','cdramas']);scheduleIdleWork(()=>void preloadPosters([...korean,...chinese].filter(hasArtwork),12,3));}finally{state.regionalDramasLoading=false;}}
async function refreshAiringAnime(){
 if(airingAnimeLoading||!homeHasLiveFeed||!state.home)return;
 const existing=withoutCachedUnavailable(state.home.rails?.airing_anime?.results||[]);
 if(existing.length>=homeRailLimit)return;
 airingAnimeLoading=true;
 try{
  const years=[new Date().getFullYear(),new Date().getFullYear()-1,new Date().getFullYear()-2];
  const pages=await Promise.allSettled(years.flatMap(year=>[1,2,3,4].map(page=>homePrefetchApi(`/api/discover?page=${page}&type=tv&genre=16&year=${year}`))));
  const candidates=uniqueTitles([...existing,...pages.flatMap(result=>result.status==='fulfilled'?(result.value?.results||[]):[]).filter(item=>item?.type==='tv')]);
  const items=[...existing];const known=new Set(items.map(item=>String(item.id)));
  for(let offset=0;offset<candidates.length&&items.length<homeRailLimit;offset+=12){
   await waitForHomeIdle();
   const batch=candidates.slice(offset,offset+12).filter(item=>!known.has(String(item.id)));
   const details=await Promise.allSettled(batch.map(item=>homePrefetchApi(`/api/details?id=${encodeURIComponent(item.id)}&type=tv`)));
   for(let index=0;index<details.length;index++){const result=details[index];if(result.status!=='fulfilled')continue;const item=normalize({...batch[index],...result.value,type:'tv'});const genres=(item.genres||[]).map(genre=>String(typeof genre==='string'?genre:genre?.name||'').toLowerCase());if(String(item.original_language||'').toLowerCase()==='ja'&&genres.includes('animation')&&hasArtwork(item)&&!cachedTitleUnavailable(item)){items.push(item);known.add(String(item.id));}if(items.length>=homeRailLimit)break;}
  }
  if(!items.length)return;
  const ranked=sortHomeShelfItems('airing_anime',uniqueTitles(items)).slice(0,homeRailLimit);
  state.home=ensureHomeRails({...state.home,rails:{...state.home.rails,airing_anime:{...(state.home.rails.airing_anime||{}),results:ranked}}});
  writeHomeCategoryCache({kdramas:{results:state.kdramas},cdramas:{results:state.cdramas},airing_anime:{results:ranked}});writeHomeSnapshot(window.localStorage,state.home);
  if(state.page==='home')updateHomeShelves(['airing_anime']);scheduleIdleWork(()=>void preloadPosters(ranked,12,2));
 }finally{airingAnimeLoading=false;}
}
function regionalDramaMatches(item,language,countries){
 const original=String(item?.original_language||item?.originalLanguage||'').toLowerCase().split(/[-_]/)[0];
 const origins=Array.isArray(item?.origin_country)?item.origin_country:[];
 const production=Array.isArray(item?.production_countries)?item.production_countries.map(country=>typeof country==='string'?country:country?.iso_3166_1):[];
 return original===language||[...origins,...production].some(country=>countries.includes(String(country||'').toUpperCase()));
}
function releasedRegionalDrama(item){const value=item?.first_air_date||item?.release_date||item?.firstAirDate||item?.releaseDate;const time=Date.parse(String(value||''));return !Number.isFinite(time)||time<=Date.now();}
function sortRegionalDramas(items){return sortContent(items.map(item=>({...item,release_date:item.last_air_date||item.first_air_date||item.release_date})),'release');}
async function discoverRecentRegionalDramas(language,countries,existing){
 const years=[new Date().getFullYear(),new Date().getFullYear()-1,new Date().getFullYear()-2];
 const pages=await Promise.allSettled(years.flatMap(year=>[1,2,3,4].map(page=>homePrefetchApi(`/api/discover?page=${page}&type=tv&year=${year}`))));
 const candidates=uniqueTitles(pages.flatMap(result=>result.status==='fulfilled'?(result.value?.results||[]):[]).filter(item=>item?.type==='tv'&&hasArtwork(item))).slice(0,96);
 const known=new Map(existing.map(item=>[String(item.id),item]));const verified=[];
 for(let offset=0;offset<candidates.length;offset+=12){
  await waitForHomeIdle();
  const batch=candidates.slice(offset,offset+12).filter(item=>!known.has(String(item.id)));
  const details=await Promise.allSettled(batch.map(item=>homePrefetchApi(`/api/details?id=${encodeURIComponent(item.id)}&type=tv`)));
  for(let index=0;index<details.length;index++){
   const result=details[index];if(result.status!=='fulfilled')continue;
   const detail=normalize({...batch[index],...result.value,type:'tv'});
   if(regionalDramaMatches(detail,language,countries)&&releasedRegionalDrama(detail)&&hasArtwork(detail)&&!cachedTitleUnavailable(detail))verified.push({...detail,added_at:known.get(String(detail.id))?.added_at||new Date().toISOString()});
  }
 }
 return verified;
}
async function syncRecentRegionalDramas(){
 if(!homeHasLiveFeed||Date.now()-regionalDramaLastSync<6*60*60*1000)return;
 const before={ko:state.kdramas.length,zh:state.cdramas.length};
 const [korean,chinese]=await Promise.all([
  discoverRecentRegionalDramas('ko',['KR'],state.kdramas),
  discoverRecentRegionalDramas('zh',['CN','TW','HK','MO'],state.cdramas)
 ]);
 const merge=(current,fresh)=>{const map=new Map([...current,...fresh].map(item=>[`${item.type||'tv'}:${item.id}`,item]));return sortRegionalDramas([...map.values()]).slice(0,homeRailLimit);};
 state.kdramas=merge(state.kdramas,korean);state.cdramas=merge(state.cdramas,chinese);
 regionalDramaLastSync=Date.now();
 try{window.localStorage.setItem('spicexl:regional-drama-sync-at',String(regionalDramaLastSync))}catch{}
 writeHomeCategoryCache({kdramas:{results:state.kdramas},cdramas:{results:state.cdramas},airing_anime:{results:state.home?.rails?.airing_anime?.results||[]}});
 if(state.home){state.home=ensureHomeRails({...state.home,rails:{...state.home.rails,kdramas:{...(state.home.rails.kdramas||{}),results:state.kdramas},cdramas:{...(state.home.rails.cdramas||{}),results:state.cdramas}}});writeHomeSnapshot(window.localStorage,state.home);}
 if(state.page==='home')updateHomeShelves(['kdramas','cdramas']);
 console.info('[SpiceXL] Regional drama sync', {korean:{before:before.ko,discovered:korean.length,total:state.kdramas.length},chinese:{before:before.zh,discovered:chinese.length,total:state.cdramas.length}});
}
const loadRegionalDramaCollectionsLegacy=loadRegionalDramaCollections;
loadRegionalDramaCollections=async function(){if(activeHomeSnapshotLocked)return;await loadRegionalDramaCollectionsLegacy();await syncRecentRegionalDramas();};
async function loadPriorityHomeCategories(){await Promise.allSettled([loadRecentAnime(),loadRegionalDramaCollections()]);}
const startupHomeRailKeys=[
 'trending_movies','popular_movies','popular_tv','new_releases','action_movies','scifi_movies',
 'thriller_movies','comedy_movies','popular_anime','airing_anime',...HOME_GENRE_SHELVES.map(shelf=>shelf.key),
 'top_rated_movies','kdramas','cdramas'
];
function startupRailItems(key){if(key==='popular_anime')return state.animeBest||[];if(key==='kdramas')return state.kdramas||[];if(key==='cdramas')return state.cdramas||[];return state.home?.rails?.[key]?.results||[];}
function setStartupStatus(key,status,error=''){startupWarmup.status.set(key,status);const items=key.startsWith('catalogue:')?displayCatalogueItems(key.slice(10)):startupRailItems(key);startupWarmup.diagnostics.set(key,{status,received:items.length,valid:items.filter(item=>item?.id&&hasArtwork(item)).length,duplicates:Math.max(0,items.length-uniqueTitles(items).length),error:String(error||'')});if(state.loading&&state.page==='home')queueMicrotask(()=>{if(state.loading&&state.page==='home')render();});}
function startupRailReady(key){return startupRailItems(key).some(item=>item?.id&&hasArtwork(item));}
function publishReadyStartupRails(keys=startupHomeRailKeys){let changed=false;for(const key of keys){if(startupWarmup.status.get(key)!=='pending'||!startupRailReady(key))continue;const items=startupRailItems(key);startupWarmup.status.set(key,'ready');startupWarmup.diagnostics.set(key,{status:'ready',received:items.length,valid:items.filter(item=>item?.id&&hasArtwork(item)).length,duplicates:Math.max(0,items.length-uniqueTitles(items).length),error:''});changed=true;}if(changed&&state.loading&&state.page==='home')queueMicrotask(()=>{if(state.loading&&state.page==='home')render();});}
function beginStartupStage(name){const expected={regional:24,anime:12,core:24,genres:24,'anime-best':8}[name]||8;startupWarmup.stage=name;startupWarmup.stageCompleted=0;startupWarmup.stageExpected=expected;}
function startupCatalogueReady(mode){return displayCatalogueItems(mode).filter(hasArtwork).length>0||!state.discoveryHasMore[mode];}
async function waitForWarmupFlag(flag,timeoutMs=20000){const deadline=Date.now()+timeoutMs;while(flag()&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,100));}
async function prepareStartupWarmup(){
 if(homeWarmupReady)return;
 if(homeWarmupPromise)return homeWarmupPromise;
  homeWarmupPromise=(async()=>{
  startupPreparationActive=true;
  startupWarmup.startedAt=Date.now();
  startupWarmup.required=new Set([...startupHomeRailKeys,...['catalogue:live','catalogue:series','catalogue:anime','catalogue:kids']]);
  startupHomeRailKeys.forEach(key=>setStartupStatus(key,'pending'));
  ['live','series','anime','kids'].forEach(mode=>setStartupStatus(`catalogue:${mode}`,state.catalogueInitialized[mode]?'ready':'pending'));
  // These calls deliberately run in a stable order: the genre allocator and
  // top-rated rail consume the expanded core feeds, while the regional rails
  // consume verified detail metadata produced by their own discovery pass.
  const stages=[
   ['regional',()=>loadRegionalDramaCollections()],
   ['anime',()=>loadRecentAnime()],
   ['core',()=>loadHomeRailPages()],
   ['genres',()=>loadAdditionalHomeRails()],
   ['anime-best',()=>loadAnimeBest({renderLifecycle:false,force:true})]
  ];
  for(const [name,task] of stages){beginStartupStage(name);if(state.loading&&state.page==='home')render();try{await task();startupWarmup.stageCompleted=startupWarmup.stageExpected;publishReadyStartupRails();console.info('[SpiceXL warmup]',name,'complete');}catch(error){publishReadyStartupRails();console.warn('[SpiceXL warmup]',name,'failed',error);}}
  const request=++catalogueRequest;
  for(const mode of ['live','series','anime','kids']){
   const key=`catalogue:${mode}`;
   if(!state.catalogueInitialized[mode]){
    state.catalogueHydrating=true;
    try{await hydrateCatalogue(mode,request);}catch(error){console.warn('[SpiceXL warmup]',key,'failed',error);}
   }
   await waitForWarmupFlag(()=>state.catalogueHydrating&&state.catalogue===mode,12000);
   setStartupStatus(key,startupCatalogueReady(mode)?'ready':'failed-cached');
  }
  if(state.home){
   state.home=ensureHomeRails(state.home);
   refreshTopRatedRail();
   writeHomeSnapshot(window.localStorage,state.home);
  }
  for(const key of startupHomeRailKeys)setStartupStatus(key,startupRailReady(key)?'ready':(startupRailItems(key).length?'failed-cached':'empty'));
  try{await refreshFeaturedReleases({force:true});}catch(error){console.warn('[SpiceXL warmup] featured releases failed',error);}
  const verifiedNewReleases=unique(state.featuredReleases||[]).filter(item=>hasArtwork(item)&&(isFreshNewRelease(item)||item?.release_date));
  if(verifiedNewReleases.length&&state.home){state.home=ensureHomeRails({...state.home,rails:{...state.home.rails,new_releases:{...(state.home.rails.new_releases||{}),results:sortHomeShelfItems('new_releases',verifiedNewReleases).slice(0,homeRailLimit)}}});}
  startupWarmup.stage='artwork';if(state.loading&&state.page==='home')render();
  const warmItems=unique([
   state.home?.hero,...startupHomeRailKeys.flatMap(key=>startupRailItems(key)),
   ...state.kdramas,...state.cdramas,...state.animeBest,
   ...['live','series','anime','kids'].flatMap(mode=>displayCatalogueItems(mode))
  ]).filter(hasArtwork);
  // Validate every poster URL before reveal. Work is still bounded by the
  // Android queue, so this does not create thousands of simultaneous decodes;
  // it does ensure that a fast gesture cannot be the first moment a poster is
  // discovered or downloaded.
  const priorityArtwork=unique([
   state.home?.hero,
   ...startupHomeRailKeys.flatMap(key=>startupRailItems(key).slice(0,12)),
   ...['live','series','anime','kids'].flatMap(mode=>displayCatalogueItems(mode).slice(0,20))
  ]).filter(hasArtwork);
  posterWarmStats.expected=warmItems.length;
  await preloadPosters(priorityArtwork,priorityArtwork.length,isAndroid?3:6,{decode:true});
  await preloadPosters(warmItems,warmItems.length,isAndroid?3:6,{decode:false});
  const renderedArtwork=await warmRenderedHomeArtwork();
  window.__spicexlArtworkWarmup={...posterWarmStats,warmed:warmedPosterUrls.size,decoded:decodedPosterUrls.size,failed:[...failedPosterUrls]};
  window.__spicexlArtworkWarmup.renderedArtwork=renderedArtwork;
  buildPreparedCatalogueViewCaches();
  buildApplicationReadinessReport();
  startupWarmup.stage='complete';
  homeWarmupReady=true;
  startupPreparationActive=false;
  // The centralized warm-up has already performed the Home feed work. Do not
  // replay the old deferred batches after publishing the prepared snapshot:
  // those batches can race the final state and overwrite hydrated rails with
  // partial responses. Only non-Home preview work may be scheduled later.
  console.info('[SpiceXL warmup] ready',{elapsedMs:Date.now()-startupWarmup.startedAt,ready:[...startupWarmup.status].filter(([,status])=>status==='ready').length,total:startupWarmup.required.size,artwork:window.__spicexlArtworkWarmup});
 })().catch(error=>{
  console.error('[SpiceXL warmup] coordinator failed',error);
  // A coordinator exception must degrade the affected work, not publish a
  // half-written Home object. Keep the last valid snapshot (or the local
  // fallback), classify every unfinished task, and release the visual gate
  // only after the state has a coherent Home model.
  state.home=ensureHomeRails(state.home||offlineFallbackHome);
  for(const key of startupWarmup.required){
   if(!startupWarmup.status.has(key))setStartupStatus(key,'failed-cached',error?.message||String(error));
  }
  startupWarmup.stage='degraded';
  homeWarmupReady=true;
  startupPreparationActive=false;
 });
 return homeWarmupPromise;
}
async function loadHome(){
 if(homeLoadPending)return;
 homeLoadPending=true;
 const needsWarmup=!homeWarmupReady;
 const hadSnapshot=Boolean(cachedHome);
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(new Error('Home catalogue request timed out')),8500);
 try{
  const data=await api('/api/home',{signal:controller.signal,timeoutMs:8500,totalTimeoutMs:8500});
  const stampedRails=Object.fromEntries(Object.entries(data.rails||{}).map(([key,rail])=>[key,{...rail,results:stampCatalogueArrivals(rail?.results||[],state.home)}]));
  const freshRails={...stampedRails};
   for(const key of ['airing_anime','kdramas','cdramas']){
   const oldRail=state.home?.rails?.[key]||{};
   const enriched=key==='kdramas'?state.kdramas:key==='cdramas'?state.cdramas:withoutCachedUnavailable(oldRail.results||[]);
   const incoming=freshRails[key]?.results||[];
   if(enriched.length>incoming.length)freshRails[key]={...freshRails[key],...oldRail,results:enriched.slice(0,homeRailLimit)};
  }
  state.home=ensureHomeRails({...data,rails:freshRails});
  homeHasLiveFeed=true;
  writeHomeSnapshot(window.localStorage,state.home);
 }catch(error){
  if(!hadSnapshot)homeHasLiveFeed=false;
  state.home=ensureHomeRails(state.home||{hero:fallback[0],rails:{trending_movies:{results:fallback},popular_movies:{results:fallback},popular_tv:{results:fallback},new_releases:{results:fallback}}});
  if(!hadSnapshot)toast(error instanceof ApiError?'Live catalogue unavailable — showing the local demo signal.':serviceMessage(error));
 }finally{
  clearTimeout(timeout);
  homeLoadPending=false;
 }
 if(needsWarmup)await prepareStartupWarmup();
 homeLastLoadedAt=Date.now();
 // A revalidation response is a candidate snapshot while the app is already
 // warm. Do not reveal/render it immediately: that replaced the retained Home
 // DOM after navigation and exposed partially enriched rails. The next cold
 // reveal (or a future atomic snapshot commit) will consume the persisted
 // organized data; the currently visible view remains stable.
 if(needsWarmup)await revealPreparedHome();
 // A successful Home response is a new catalogue snapshot. Rebuild the featured
 // list against it immediately instead of letting the carousel's independent
 // 10-minute timer keep showing titles from the previous snapshot.
 if(!homeWarmupReady)void refreshFeaturedReleases({force:true});
 if(!startupIntroPending)void preloadPosters(unique([state.home.hero,...allHomeItems(state.home)]).filter(hasArtwork),12,3);
}
async function refreshFeaturedReleases({force=false}={}){
 if(activeHomeSnapshotLocked)return;
 if(featuredRefreshPromise){if(force)featuredRefreshPending=true;return featuredRefreshPromise;}
 if(!state.home||!homeHasLiveFeed||(!force&&Date.now()-state.featuredReleasesUpdatedAt<FEATURED_RELEASE_REFRESH_MS))return;
 featuredRefreshPromise=(async()=>{
 const currentYear=new Date().getFullYear();
 const recentTvPages=await Promise.allSettled([1,2].map(page=>homePrefetchApi(`/api/discover?page=${page}&type=tv&year=${currentYear}`)));
 const recentTv=recentTvPages.flatMap(result=>result.status==='fulfilled'?(result.value.results||[]).filter(item=>item.type==='tv'&&String(item.year||'').slice(0,4)===String(currentYear)):[]);
 let cached=[];
 try{const parsed=JSON.parse(window.localStorage.getItem(FEATURED_RELEASE_METADATA_KEY)||'[]');if(Array.isArray(parsed))cached=parsed;}catch{}
 const movieCandidates=unique([
  ...(state.home.rails?.new_releases?.results||[]),
  ...(state.home.rails?.trending_movies?.results||[]),
  ...(state.home.rails?.popular_movies?.results||[]),
 ]).filter(item=>item.type==='movie'&&!isProviderless(item));
 const cachedRecentTv=cached.filter(item=>['tv','series'].includes(String(item?.type||'').toLowerCase())&&releaseDay(item.first_air_date||item.release_date).startsWith(String(currentYear)))
  .sort((left,right)=>String(right.first_air_date||right.release_date||'').localeCompare(String(left.first_air_date||left.release_date||'')));
 const tvCandidates=unique([
  ...cachedRecentTv,
  ...recentTv,
  ...(state.home.rails?.airing_anime?.results||[]),
  ...(state.home.rails?.popular_tv?.results||[]),
 ]).filter(item=>['tv','series'].includes(item.type)&&!isProviderless(item)).map(item=>({...item,type:'tv'})).slice(0,40);
 const candidates=unique([...movieCandidates.slice(0,60),...tvCandidates.slice(0,40),state.home.hero])
  .filter(item=>['movie','tv'].includes(item.type)&&!isProviderless(item)).slice(0,100);
 if(!candidates.length)return;
  const releaseKey=(type,id)=>`${type==='series'?'tv':type}:${String(id)}`;
  const metadata=new Map(cached.filter(item=>item?.id&&(item.release_date||item.first_air_date)).map(item=>[releaseKey(item.type||'movie',item.id),item]));
  for(const candidate of candidates)if((candidate.release_date||candidate.first_air_date)&&!metadata.has(releaseKey(candidate.type,candidate.id)))metadata.set(releaseKey(candidate.type,candidate.id),{...candidate});
  let cursor=0, successful=0;
  const workers=Array.from({length:Math.min(4,candidates.length)},async()=>{
   while(cursor<candidates.length){
    const candidate=candidates[cursor++];
    if(metadata.has(releaseKey(candidate.type,candidate.id)))continue;
    try{
     const detail=await homePrefetchApi(`/api/details?id=${encodeURIComponent(candidate.id)}&type=${candidate.type}`);
     if(detail&&String(detail.type||candidate.type).toLowerCase()==candidate.type){
      successful++;
      if(detail.release_date||detail.first_air_date)metadata.set(releaseKey(candidate.type,candidate.id),{...detail,id:candidate.id,type:candidate.type});
     }
    }catch{}
   }
  });
  await Promise.all(workers);
  const selected=selectFeaturedReleases(candidates,[...metadata.values()]).filter(item=>!isProviderless(item)).map(normalize);
  if(successful||selected.length){
   state.featuredReleasesUpdatedAt=Date.now();
   try{window.localStorage.setItem(FEATURED_RELEASE_METADATA_KEY,JSON.stringify([...metadata.values()].slice(-240)));}catch{}
   if(selected.length){
    const previousId=state.featuredReleases[state.featuredReleaseIndex]?.id;
    const hadVerifiedSlides=state.featuredReleases.length>0;
    state.featuredReleases=selected;
    const preservedIndex=selected.findIndex(item=>String(item.id)===String(previousId));
    state.featuredReleaseIndex=preservedIndex>=0?preservedIndex:0;
    try{window.localStorage.setItem(FEATURED_RELEASE_CACHE_KEY,JSON.stringify({updatedAt:state.featuredReleasesUpdatedAt,items:selected}));}catch{}
    const stage=document.querySelector('[data-featured-carousel]');
    if(stage){if(!hadVerifiedSlides)render();else updateFeaturedCarouselDOM(selected[state.featuredReleaseIndex],state.featuredReleaseIndex,{rebuild:true});updateAmbientBackdrop();}
    void preloadFeaturedAround();
   }
  }
 })().finally(()=>{featuredRefreshPromise=null;if(featuredRefreshPending){featuredRefreshPending=false;void refreshFeaturedReleases({force:true});}});
 return featuredRefreshPromise;
}
function refreshHomeIfStale(){if(activeHomeSnapshotLocked||document.visibilityState!=='visible'||state.page!=='home'||homeLoadPending||homeRefreshPending)return;if(Date.now()-homeLastLoadedAt>=10*60*1000){homeRefreshPending=true;void loadHome().finally(()=>{homeRefreshPending=false;});return;}void refreshFeaturedReleases();}
function refreshTopRatedRail(){if(!state.home)return;const rated=unique(allHomeItems(state.home)).filter(item=>item?.type==='movie'&&Number.isFinite(Number(item.rating))).sort((a,b)=>Number(b.rating)-Number(a.rating)||String(a.id).localeCompare(String(b.id)));const rails={...state.home.rails,top_rated_movies:{...(state.home.rails.top_rated_movies||{}),results:rated.slice(0,homeRailLimit)}};state.home=ensureHomeRails({...state.home,rails});}
async function loadHomeRailPages(){
 if(activeHomeSnapshotLocked)return;
 if(homeRailsLoading||!homeHasLiveFeed||!state.home)return;
 homeRailsLoading=true;
 const currentYear=new Date().getFullYear();
 const feeds=[['trending_movies','movie'],['popular_movies','movie'],['popular_tv','tv'],['new_releases','movie',null,currentYear],['action_movies','movie',28],['scifi_movies','movie',878],['thriller_movies','movie',53],['comedy_movies','movie',35]];
 try{
  const updates={};
  for(const [key,type,genre,year] of feeds){
   await waitForHomeIdle();
   const base=state.home?.rails?.[key]?.results||[];
   // New in the catalogue is a freshness rail, not a popularity fallback.
   // Do not carry an old cached rail into the new-release candidate pool.
   const merged=key==='new_releases'?[]:[...base];
   const newest=[];
   const seen=new Set(unique(base).map(item=>`${item.type}:${item.id}`));
   if(key==='new_releases'){
    // This rail is about SpiceXL availability, not the provider's original
    // release date. The /api/home feed is the authoritative discovery seed;
    // only rows carrying a first-observed catalogue timestamp are eligible.
    const items=sortHomeShelfItems(key,base).slice(0,homeRailLimit);
    updates[key]=items;
    state.home=ensureHomeRails({...state.home,rails:{...state.home.rails,[key]:{...(state.home.rails[key]||{}),results:items}}});
    publishReadyStartupRails([key]);
    continue;
   }
   // The Home response is only a seed. Core rails must search a bounded,
   // multi-page candidate pool before the snapshot is published; pages 2–3
   // were the reason otherwise healthy rails stopped at 9–20 posters.
   const firstPage=1;
   for(let page=firstPage;page<=8&&(key==='new_releases'&&year?newest.length:merged.length)<homeRailLimit;page+=1){
    const params=new URLSearchParams({page:String(page),type});
    if(genre)params.set('genre',String(genre));
    if(year)params.set('year',String(year));
    let data;try{data=await homePrefetchApi(`/api/discover?${params}`);}catch{continue;}
    await waitForHomeIdle();
    for(const item of data.results||[]){
     if(item.type!==type||year&&String(item.year||'').slice(0,4)!==String(year))continue;
     const normalized=normalize(item);
     const id=`${normalized.type}:${normalized.id}`;
     if(!seen.has(id)&&hasArtwork(normalized)){seen.add(id);(key==='new_releases'&&year?newest:merged).push(normalized);if((key==='new_releases'&&year?newest:merged).length>=homeRailLimit)break;}
    }
   }
   const candidates=stampCatalogueArrivals(unique([...newest,...merged]),state.home);
   const items=sortHomeShelfItems(key,candidates).slice(0,homeRailLimit);
   updates[key]=items;
   state.home=ensureHomeRails({...state.home,rails:{...state.home.rails,[key]:{...(state.home.rails[key]||{}),results:items}}});
   publishReadyStartupRails([key]);
  }
  if(!Object.keys(updates).length)return;
  await waitForHomeIdle();
  const rails={...state.home.rails};
  for(const [key,items] of Object.entries(updates))rails[key]={...(rails[key]||{}),results:items};
  const rated=unique(Object.values(rails).flatMap(rail=>Array.isArray(rail?.results)?rail.results:[])).filter(item=>item?.type==='movie'&&Number.isFinite(Number(item.rating))).sort((a,b)=>Number(b.rating)-Number(a.rating)||String(a.id).localeCompare(String(b.id))).slice(0,homeRailLimit);
  rails.top_rated_movies={...(rails.top_rated_movies||{}),results:rated};
  state.home=ensureHomeRails({...state.home,rails});
  updateHomeShelves([...Object.keys(updates),'top_rated_movies']);
  writeHomeSnapshot(window.localStorage,state.home);
  // Deferred rail pages can contain releases that were absent from the first
  // Home response. Re-evaluate the carousel once this batch has merged.
  void refreshFeaturedReleases({force:true});
  void preloadPosters(feeds.flatMap(([key])=>state.home?.rails?.[key]?.results||[]).filter(hasArtwork),12,3);
 }finally{homeRailsLoading=false;}
}
async function loadAdditionalHomeRails(){
 if(activeHomeSnapshotLocked)return;
 if(!homeHasLiveFeed||!state.home)return;
 const feeds=HOME_GENRE_SHELVES.map(shelf=>[shelf.key,'movie',shelf.genre]);
 const updates={};
 for(const [key,type,genre] of feeds){
  await waitForHomeIdle();
  const pageNumbers=key==='family_animation'?[1,2,3,4,5,6]:[1,2,3];
  const requestedGenre=key==='family_animation'?'16,10751':genre;
  const pages=await Promise.allSettled(pageNumbers.map(async page=>{
   const data=await homePrefetchApi(`/api/discover?page=${page}&type=${type}&genre=${requestedGenre}`);
   return (data.results||[]).filter(item=>item.type===type);
  }));
  await waitForHomeIdle();
  let items=sortHomeShelfItems(key,unique(pages.flatMap(result=>result.status==='fulfilled'?result.value:[]))).slice(0,homeRailLimit);
  if(key==='family_animation'){
   const verified=[];
   for(let offset=0;offset<items.length&&verified.length<homeRailLimit;offset+=12){
    await waitForHomeIdle();
    const details=await Promise.allSettled(items.slice(offset,offset+12).map(item=>homePrefetchApi(`/api/details?id=${encodeURIComponent(item.id)}&type=movie`)));
    await waitForHomeIdle();
    verified.push(...details.flatMap(result=>result.status==='fulfilled'&&isVerifiedKidsItem(normalize(result.value))?[normalize(result.value)]:[]));
   }
   items=sortHomeShelfItems(key,unique(verified)).slice(0,homeRailLimit);
  }
  updates[key]=items;
  const liveRails={...state.home.rails,[key]:{...(state.home.rails[key]||{}),results:items}};
  state.home=ensureHomeRails({...state.home,rails:liveRails});
  publishReadyStartupRails([key]);
  if(state.page==='home')updateHomeShelves([key]);
 }
 if(!Object.keys(updates).length)return;
 await waitForHomeIdle();
 const rails={...state.home.rails};
 for(const [key,items] of Object.entries(updates))rails[key]={...(rails[key]||{}),results:items};
  const rated=unique(Object.values(rails).flatMap(rail=>Array.isArray(rail?.results)?rail.results:[])).filter(item=>item?.type==='movie'&&Number.isFinite(Number(item.rating))).sort((a,b)=>Number(b.rating)-Number(a.rating)||String(a.id).localeCompare(String(b.id))).slice(0,homeRailLimit);
 rails.top_rated_movies={...(rails.top_rated_movies||{}),results:rated};
 state.home=ensureHomeRails({...state.home,rails});
 updateHomeShelves([...Object.keys(updates),'top_rated_movies']);
 writeHomeSnapshot(window.localStorage,state.home);
 const firstPage=HOME_GENRE_SHELVES.flatMap(({key})=>state.home?.rails?.[key]?.results||[]).filter(hasArtwork);
 scheduleIdleWork(()=>void preloadPosters(firstPage,12,2));
}
// The original loader fetched one request set per shelf and silently left any
// shelf with no first-page result out of the rendered Home tree. Keep the
// existing provider and metadata pipeline, but stage shared genre/type pools
// first so all configured rails are evaluated from the same verified records.
const loadAdditionalHomeRailsLegacy=loadAdditionalHomeRails;
loadAdditionalHomeRails=async function(){
 if(!homeHasLiveFeed||!state.home)return;
 const sources=new Map();
 for(const shelf of HOME_GENRE_SHELVES){
  if(shelf.key==='international_releases')continue;
  const type=shelf.type==='tv'?'tv':'movie';
  const genre=shelf.sourceGenre||shelf.genre;
  if(genre!=null)sources.set(`${type}:${genre}`,{type,genre});
 }
 const pools=new Map();
 const sourceList=[...sources.entries()];
 for(let offset=0;offset<sourceList.length;offset+=6){
  const batch=sourceList.slice(offset,offset+6);
  const responses=await Promise.allSettled(batch.flatMap(([source,definition])=>[1,2,3].map(page=>homePrefetchApi(`/api/discover?page=${page}&type=${definition.type}&genre=${definition.genre}`).then(data=>({source,items:Array.isArray(data.results)?data.results:[]})))));
  for(const response of responses)if(response.status==='fulfilled'){const definition=sources.get(response.value.source);const tagged=response.value.items.map(item=>({...item,__homeSourceGenres:String(definition.genre).split(',').map(Number).filter(Number.isFinite)}));pools.set(response.value.source,unique([...(pools.get(response.value.source)||[]),...tagged]));}
  await waitForHomeIdle();
 }
 const existing=allHomeItems(state.home);
 const updates={};
 for(const shelf of HOME_GENRE_SHELVES){
  const sourceKey=`${shelf.type==='tv'?'tv':'movie'}:${shelf.sourceGenre||shelf.genre}`;
  const candidates=shelf.key==='international_releases'
   ? unique([...existing,...sourceList.flatMap(([source])=>pools.get(source)||[])])
   : unique([...(pools.get(sourceKey)||[]),...existing]);
  let items=candidates.filter(item=>homeCategoryMatches(item,shelf));
  if(shelf.key==='family_animation'){
   const verified=[];
   for(let offset=0;offset<items.length&&verified.length<homeRailLimit;offset+=12){
    const details=await Promise.allSettled(items.slice(offset,offset+12).map(item=>homePrefetchApi(`/api/details?id=${encodeURIComponent(item.id)}&type=movie`)));
    verified.push(...details.flatMap(result=>result.status==='fulfilled'&&isVerifiedKidsItem(normalize(result.value))?[normalize(result.value)]:[]));
   }
   items=verified;
  }
  updates[shelf.key]=sortHomeShelfItems(shelf.key,unique(items)).slice(0,homeRailLimit);
 }
 // Some provider genre endpoints return rows without embedded genre metadata,
 // and some TV genre endpoints are sparse. Enrich only rails that still have no
 // verified candidates, using the same canonical detail endpoint and a bounded
 // concurrency window. This keeps empty rails honest without guessing from
 // titles or posters.
 const detailCache=new Map();
 const enrich=async item=>{
  const cacheKey=`${item.type}:${item.id}`;if(detailCache.has(cacheKey))return detailCache.get(cacheKey);
  const result=await homePrefetchApi(`/api/details?id=${encodeURIComponent(item.id)}&type=${encodeURIComponent(item.type||'movie')}`).catch(()=>null);
  const enriched=result?normalize({...item,...result,__homeSourceGenres:item.__homeSourceGenres}):item;detailCache.set(cacheKey,enriched);return enriched;
 };
 const needsExpansion=HOME_GENRE_SHELVES.filter(shelf=>(updates[shelf.key]?.length||0)<homeRailLimit&&shelf.key!=='international_releases');
 const expansionSources=new Map();
 for(const shelf of needsExpansion){const type=shelf.type==='tv'?'tv':'movie';const genre=shelf.sourceGenre||shelf.genre;expansionSources.set(`${type}:${genre}`,{type,genre});if(type==='tv'&&!(pools.get(`tv:${genre}`)||[]).length)expansionSources.set('tv:any',{type:'tv',genre:''});}
 const expansionList=[...expansionSources.entries()];
 for(let offset=0;offset<expansionList.length;offset+=5){
  const batch=expansionList.slice(offset,offset+5);const responses=await Promise.allSettled(batch.flatMap(([source,definition])=>Array.from({length:5},(_,index)=>index+4).map(page=>{const params=new URLSearchParams({page:String(page),type:definition.type});if(definition.genre)params.set('genre',definition.genre);return homePrefetchApi(`/api/discover?${params}`).then(data=>({source,items:Array.isArray(data.results)?data.results:[]}));})));
  for(const response of responses)if(response.status==='fulfilled'){const definition=expansionSources.get(response.value.source);const tagged=response.value.items.map(item=>({...item,__homeSourceGenres:String(definition.genre||'').split(',').map(Number).filter(Number.isFinite)}));pools.set(response.value.source,unique([...(pools.get(response.value.source)||[]),...tagged]));}
  await waitForHomeIdle();
 }
 const emptyShelves=needsExpansion;
 const enrichmentSeeds=new Map();
 for(const shelf of emptyShelves){
  const sourceKey=`${shelf.type==='tv'?'tv':'movie'}:${shelf.sourceGenre||shelf.genre}`;
  const tvBackfill=shelf.type==='tv'?[...(pools.get('tv:any')||[]),...(state.dramas||[]),...(state.cataloguePinned?.series||[]),...(state.discovery?.series||[])]:[];
  const seed=unique([...(pools.get(sourceKey)||[]),...existing,...tvBackfill].filter(item=>shelf.type==='tv'?['tv','series'].includes(String(item.type||item.media_type).toLowerCase()):String(item.type||item.media_type).toLowerCase()==='movie')).slice(0,50);
  for(const item of seed)enrichmentSeeds.set(`${item.type}:${item.id}`,item);
 }
 const enrichedRecords=[];const seeds=[...enrichmentSeeds.values()];
 for(let offset=0;offset<seeds.length;offset+=12)enrichedRecords.push(...await Promise.all(seeds.slice(offset,offset+12).map(enrich)));
 for(const shelf of emptyShelves){
  const matches=enrichedRecords.filter(item=>homeCategoryMatches(item,shelf));
  if(matches.length)updates[shelf.key]=sortHomeShelfItems(shelf.key,unique(matches)).slice(0,homeRailLimit);
 }
 const rails={...state.home.rails};
 for(const [key,items] of Object.entries(updates))rails[key]={...(rails[key]||{}),results:items};
 const rated=unique(Object.values(rails).flatMap(rail=>Array.isArray(rail?.results)?rail.results:[])).filter(item=>item?.type==='movie'&&Number.isFinite(Number(item.rating))).sort((a,b)=>Number(b.rating)-Number(a.rating)||String(a.id).localeCompare(String(b.id))).slice(0,homeRailLimit);
 rails.top_rated_movies={...(rails.top_rated_movies||{}),results:rated};
 state.home=ensureHomeRails({...state.home,rails});
 publishReadyStartupRails(HOME_GENRE_SHELVES.map(shelf=>shelf.key).concat('top_rated_movies'));
 updateHomeShelves([...Object.keys(updates),'top_rated_movies']);
 writeHomeSnapshot(window.localStorage,state.home);
 scheduleIdleWork(()=>void preloadPosters(Object.values(updates).flat().filter(hasArtwork),12,2));
};
async function loadRecentAnime(){return refreshAiringAnime();}
const loadRecentAnimeLegacy=loadRecentAnime;
loadRecentAnime=async function(){if(activeHomeSnapshotLocked)return;return loadRecentAnimeLegacy();};
async function loadKidsCollection({renderLifecycle=true}={}){if(state.kidsLoading||state.kids.filter(hasArtwork).length>=KIDS_INITIAL_COUNT)return 0;return loadMoreKidsCollection({renderLifecycle,target:KIDS_INITIAL_COUNT});}
async function loadMoreKidsCollection({renderLifecycle=true,target=state.kids.length+50,pageWindowSize=4,priority=0}={}){
 if(state.kidsLoading)return 0;
 if(!state.discoveryHasMore.kids&&state.kids.filter(hasArtwork).length<target){state.discoveryHasMore.kids=true;state.kidsDiscoveryPage=1;state.kidsTotalPages=Infinity;state.kidsFeedTotalPages={movie:Infinity,tv:Infinity};}
 if(!state.discoveryHasMore.kids)return 0;
 state.kidsLoading=true;
 if(renderLifecycle)render();
 const before=state.kids.filter(hasArtwork).length;
 const staged=[];
 const seen=new Set(state.kids.map(item=>titleKey(item)));
 let pagesRead=0;
 try{
  while(before+staged.length<target&&pagesRead<24){
   const firstPage=state.kidsDiscoveryPage;
   const pageWindow=Array.from({length:Math.min(Math.max(1,Math.floor(pageWindowSize)||4),24-pagesRead)},(_,offset)=>firstPage+offset)
    .filter(page=>page<=Math.max(state.kidsFeedTotalPages.movie,state.kidsFeedTotalPages.tv));
   if(!pageWindow.length)break;
   pagesRead+=pageWindow.length;
   const feeds=await Promise.allSettled(pageWindow.flatMap(page=>['movie','tv']
    .filter(type=>page<=state.kidsFeedTotalPages[type])
    .map(async type=>{
     const data=await api(`/api/discover?${new URLSearchParams({page:String(page),type,genre:'16,10751'})}`,{priority});
     const reportedPages=Number(data.totalPages??data.total_pages);
     if(Number.isFinite(reportedPages)&&reportedPages>0)state.kidsFeedTotalPages[type]=reportedPages;
     const rows=Array.isArray(data.results)?data.results.filter(item=>item.type===type):[];
     if(!rows.length)state.kidsFeedTotalPages[type]=Math.min(state.kidsFeedTotalPages[type],page-1);
     return {page,rows};
    })));
   const candidates=uniqueTitles(feeds.flatMap(result=>result.status==='fulfilled'?result.value.rows:[]))
    .filter(item=>!seen.has(titleKey(item)));
   // The endpoint itself is genre-filtered to animation + family. Trust that source
   // classification so the first 50 do not require one detail request per poster.
   const verified=recentFirst(candidates.map(item=>({...normalize(item),__familyFeedVerified:true})))
    .filter(item=>isVerifiedKidsItem(item)&&hasArtwork(item))
    .filter(item=>{const key=titleKey(item);if(seen.has(key))return false;seen.add(key);return true;});
   staged.push(...verified);
   state.kidsDiscoveryPage=pageWindow.at(-1)+1;
   state.kidsTotalPages=Math.max(state.kidsFeedTotalPages.movie,state.kidsFeedTotalPages.tv);
   state.discoveryHasMore.kids=state.kidsDiscoveryPage<=state.kidsTotalPages;
  }
  if(staged.length){state.kids=recentFirst(unique([...state.kids,...staged]));pinCatalogueItems('kids');void preloadPosters(staged);}
  return state.kids.length-before;
 }catch(error){if(state.page==='movies'&&state.catalogue==='kids')toast(serviceMessage(error));return 0;}
 finally{state.kidsLoading=false;if(renderLifecycle)render();}
}
async function warmCataloguePreviews(){
 const minimum=12;
 for(const mode of ['live','series','anime','kids']){
  if(document.visibilityState!=='visible'||state.page!=='home')return;
  const loaded=displayCatalogueItems(mode).filter(hasArtwork).length;
  if(loaded>=minimum||state.catalogueInitialized[mode])continue;
  if(mode==='kids')await loadMoreKidsCollection({renderLifecycle:false,target:state.kids.filter(hasArtwork).length+minimum,pageWindowSize:1,priority:-20});
  else await loadDiscoveryCollection(mode,{renderLifecycle:false,limit:minimum-loaded,maxPages:1,priority:-20});
 }
}
const catalogueViewWarmups=new Set();
// Build the first usable catalogue views while the startup gate is still up.
// This uses the same renderer as navigation, so Movies/TV/Anime/Kids do not
// perform a second viewport-triggered construction on first open.
function buildPreparedCatalogueViewCaches(){
 if(!state.home)return;
 const prior={page:state.page,mode:state.catalogue,visible:state.catalogueVisible};
 try{
  for(const mode of ['live','series','anime','kids']){
   const items=displayCatalogueItems(mode).filter(hasArtwork).slice(0,50);
   if(!items.length)continue;
   state.page='movies';state.catalogue=mode;state.catalogueVisible=Math.min(50,items.length);
   const key=`catalogue:${mode}`;
   const template=document.createElement('template');
   template.innerHTML=cataloguePageView({initialCardCount:items.length,checkAvailability:false});
   const main=template.content.firstElementChild;
   if(main)viewCache.set(key,viewSignature(key),main);
  }
 }finally{Object.assign(state,{page:prior.page,catalogue:prior.mode,catalogueVisible:prior.visible});}
}
function buildApplicationReadinessReport(){
 const modes=['live','series','anime','kids'];
 const itemDateValue=(row,field)=>dateOnly(row.raw?.[field]);
 const releaseReport=(items,policy='release-quality')=>{
  const rows=uniqueTitles(items||[]).map(item=>({raw:item,id:item.id,type:item.type||item.media_type||'movie',title:item.title||item.name||'',release:releaseDateMetadata(item),catalogueAdded:catalogueAdditionMetadata(item)}));
  const dated=rows.filter(row=>row.release.verified);
  const ordered=dated.every((row,index)=>index===0||dated[index-1].release.score>=row.release.score);
  const conflicts=rows.filter(row=>{const values=[itemDateValue(row,'release_date'),itemDateValue(row,'releaseDate'),itemDateValue(row,'first_air_date'),itemDateValue(row,'firstAirDate')].filter(Boolean);return new Set(values).size>1;}).length;
  return {total:rows.length,releaseDatesVerified:dated.length,missingReleaseDates:rows.length-dated.length,conflictingRecords:conflicts,orderingPolicy:policy,orderedByVerifiedDate:policy==='release-quality'||policy==='catalogue-added'?ordered:true,latestRefresh:Date.now(),titles:rows.slice(0,50).map(({raw,...row})=>row)};
 };
 const catalogue=Object.fromEntries(modes.map(mode=>{
  const items=displayCatalogueItems(mode);
  return [mode,{discovered:items.length,verifiedArtwork:items.filter(hasArtwork).length,target:KIDS_INITIAL_COUNT,complete:Boolean(state.catalogueInitialized[mode]||!state.discoveryHasMore[mode]),paginationOpen:Boolean(state.discoveryHasMore[mode]),release:releaseReport(items,'section-current') }];
 }));
 const homeRails=Object.fromEntries(startupHomeRailKeys.map(key=>{
  const items=startupRailItems(key);
  return [key,{eligible:items.length,verifiedArtwork:items.filter(hasArtwork).length,target:homeRailLimit,complete:items.length>0,release:releaseReport(items,HOME_SHELF_SORT_POLICY[key]||'recentlyAdded')}];
 }));
 const artworkItems=unique([...allHomeItems(state.home||{}),...modes.flatMap(mode=>displayCatalogueItems(mode))]).filter(item=>item?.id);
 const report={generatedAt:Date.now(),sections:{home:{ready:Boolean(state.home?.hero?.id),rails:homeRails},movies:{ready:catalogue.live.complete,items:catalogue.live},tv:{ready:catalogue.series.complete,items:catalogue.series},anime:{ready:catalogue.anime.complete,items:catalogue.anime},kids:{ready:catalogue.kids.complete,items:catalogue.kids}},features:{search:{ready:true,localRecents:state.recentSearches.length},details:{ready:artworkItems.length>0,mode:'on-demand metadata with prepared catalogue identities'},playback:{ready:true,preferencesRestored:true},navigation:{ready:true},persistentState:{ready:Boolean(state.shelf&&state.recentSearches)},foregroundPreparation:{ready:true}},artwork:{discovered:artworkItems.length,verified:artworkItems.filter(hasArtwork).length},releaseDates:{generatedAt:Date.now(),collections:Object.fromEntries([...modes.map(mode=>[mode,catalogue[mode].release]),...Object.entries(homeRails).map(([key,value])=>[`home:${key}`,value.release])])},overallReady:Boolean(state.home?.hero?.id&&modes.every(mode=>catalogue[mode].complete))};
 window.__spicexlReadinessReport=report;
 window.__spicexlReleaseDateReport=report.releaseDates;
 return report;
}
function warmCatalogueViewCache(){
 if(document.visibilityState!=='visible'||state.page!=='home')return;
 for(const mode of ['live','series','anime','kids']){
  const target=state.catalogueVisibleByMode[mode]||50;
  if(target!==50)continue;
  const key=`catalogue:${mode}`;
  if(catalogueViewWarmups.has(mode))return;
  const items=displayCatalogueItems(mode).filter(hasArtwork).slice(0,target);
  if(items.length<50)continue;
  const prior={page:state.page,mode:state.catalogue,visible:state.catalogueVisible};
  state.page='movies';state.catalogue=mode;state.catalogueVisible=target;
  const signature=viewSignature(key);
  if(viewCache.signature(key)===signature){Object.assign(state,{page:prior.page,catalogue:prior.mode,catalogueVisible:prior.visible});continue;}
  catalogueViewWarmups.add(mode);
  state.catalogueVisible=0;
  const template=document.createElement('template');template.innerHTML=cataloguePageView({includeCards:false});
  const main=template.content.firstElementChild,grid=main?.querySelector('.catalogue-grid');
  Object.assign(state,{page:prior.page,catalogue:prior.mode,catalogueVisible:prior.visible});
  if(!main||!grid){catalogueViewWarmups.delete(mode);continue;}
  let index=0;
  const appendChunk=deadline=>{
   if(document.visibilityState!=='visible'||state.page!=='home'){catalogueViewWarmups.delete(mode);return;}
   const count=1;
   const saved={page:state.page,mode:state.catalogue,visible:state.catalogueVisible};
   state.page='movies';state.catalogue=mode;state.catalogueVisible=target;
   const markup=items.slice(index,index+count).map((item,offset)=>card(item,index+offset,'',{checkAvailability:false})).join('');
   Object.assign(state,{page:saved.page,catalogue:saved.mode,catalogueVisible:saved.visible});
   grid.insertAdjacentHTML('beforeend',markup);index=Math.min(items.length,index+count);
   if(index<items.length){scheduleIdleWork(appendChunk);return;}
   state.page='movies';state.catalogue=mode;state.catalogueVisible=target;
   const stillCurrent=viewSignature(key)===signature;
   Object.assign(state,{page:saved.page,catalogue:saved.mode,catalogueVisible:saved.visible});
   if(stillCurrent&&document.visibilityState==='visible'&&state.page==='home'){
    viewCache.set(key,signature,main);
    for(const item of items)queueProviderAvailability(item);
   }
   catalogueViewWarmups.delete(mode);
   if(state.page==='home')setTimeout(warmCatalogueViewCache,0);
  };
  scheduleIdleWork(appendChunk);
  return;
 }
}
async function loadDramaCollections({renderLifecycle=true}={}){if(state.dramasLoading||state.dramas.length)return;state.dramasLoading=true;if(renderLifecycle)render();const searches=await Promise.allSettled(WORLD_DRAMA_QUERIES.map(query=>api(`/api/search?q=${encodeURIComponent(query)}&page=1`).then(data=>({query,items:data.results||[]}))));const raw=uniqueTitles(searches.flatMap(result=>{if(result.status!=='fulfilled')return [];const {query,items}=result.value;const exact=items.find(item=>item.type==='tv'&&titleKey(item)===titleKey(query));return exact?[exact]:[]}));state.dramas=await resolveCatalogueItems('series',raw);pinCatalogueItems('series');state.dramasLoading=false;if(renderLifecycle)render();void preloadPosters(state.dramas,10,2);}
const CURATED_ANIME_MARKERS=['one piece','naruto','attack on titan','bleach','a silent voice'];
const hasCuratedAnimeSelection=items=>CURATED_ANIME_MARKERS.every(marker=>(items||[]).some(item=>titleKey(item)===marker||titleKey(item).startsWith(`${marker} `)));
async function loadAnimeBest({renderLifecycle=true,force=false}={}){if(state.animeBestLoading||!force&&hasCuratedAnimeSelection(state.animeBest)){scheduleAnimeEditorialRefresh();return;}state.animeBestLoading=true;if(renderLifecycle)render();const settled=[];const cycle=Math.floor(Date.now()/ANIME_EDITORIAL_REFRESH_MS);for(let index=0;index<ANIME_BEST_QUERIES.length;index+=8){await waitForForegroundIdle();const batch=await Promise.allSettled(ANIME_BEST_QUERIES.slice(index,index+8).map(query=>homePrefetchApi(`/api/search?q=${encodeURIComponent(query)}&page=1`).then(data=>({query,items:data.results||[]}))));await waitForForegroundIdle();settled.push(...batch);const early=uniqueTitles(batch.flatMap(result=>{if(result.status!=='fulfilled')return [];const {query,items}=result.value;const key=titleKey(query);const matches=items.filter(item=>['tv','movie'].includes(item.type));const exact=matches.find(item=>titleKey(item)===key);const close=matches.find(item=>titleKey(item).includes(key)||key.includes(titleKey(item)));return exact||close?[exact||close]:[]})).filter(isAnimeTitle);if(early.length){state.animeBest=seededAnimeShuffle(uniqueTitles([...state.animeBest,...early]),cycle);pinCatalogueItems('anime');writeAnimeEditorialCache(state.animeBest);if(state.page==='home')updateHomeShelves(['popular_anime']);scheduleIdleWork(()=>void preloadPosters(early,Math.min(12,early.length),2));}}await waitForForegroundIdle();const items=uniqueTitles(settled.flatMap(result=>{if(result.status!=='fulfilled')return [];const {query,items}=result.value;const key=titleKey(query);const matches=items.filter(item=>['tv','movie'].includes(item.type));const exact=matches.find(item=>titleKey(item)===key);const close=matches.find(item=>titleKey(item).includes(key)||key.includes(titleKey(item)));return exact||close?[exact||close]:[]})).filter(isAnimeTitle);if(items.length){state.animeBest=seededAnimeShuffle(uniqueTitles(items),cycle);writeAnimeEditorialCache(state.animeBest);pinCatalogueItems('anime');}state.animeBestLoading=false;scheduleAnimeEditorialRefresh();if(renderLifecycle)render();else if(state.page==='home')updateHomeShelves(['popular_anime']);scheduleIdleWork(()=>void preloadPosters(state.animeBest,12,2));}
function scheduleAnimeEditorialRefresh(){clearTimeout(animeEditorialRefreshTimer);let updatedAt=0;try{updatedAt=Number(JSON.parse(window.localStorage.getItem(ANIME_EDITORIAL_CACHE_KEY)||'null')?.updatedAt)||0}catch{}const delay=Math.max(60000,ANIME_EDITORIAL_REFRESH_MS-(Date.now()-updatedAt));animeEditorialRefreshTimer=setTimeout(()=>void loadAnimeBest({renderLifecycle:false,force:true}),delay);}
async function loadGlobalCollection(kind,{renderLifecycle=true}={}){if(!GLOBAL_COLLECTIONS[kind]||state.extrasLoading[kind]||state.extras[kind].length)return;state.extrasLoading[kind]=true;if(renderLifecycle)render();const searches=await Promise.allSettled(GLOBAL_COLLECTIONS[kind].map(query=>api(`/api/search?q=${encodeURIComponent(query)}&page=1`).then(data=>({query,items:data.results||[]}))));const raw=uniqueTitles(searches.flatMap(result=>{if(result.status!=='fulfilled')return [];const {query,items}=result.value;const exact=items.find(item=>titleKey(item)===titleKey(query)&&(kind==='live'?item.type==='movie':item.type==='tv'));return exact?[exact]:[]}));state.extras[kind]=await resolveCatalogueItems(kind,raw);pinCatalogueItems(kind);state.extrasLoading[kind]=false;if(renderLifecycle)render();void preloadPosters(state.extras[kind]);}
const preloadPosters=async (items,limit=Math.min(items.length,12),concurrency=3,{decode=true}={})=>{const urls=items.filter(hasArtwork).slice(0,limit).map(item=>normalize(item).poster).filter(Boolean);return Promise.all(urls.map((url,index)=>queuePosterWarm(url,{priority:Math.max(1,urls.length-index),decode})));};
const discoveryCollectionInFlight=new Map();
async function loadDiscoveryCollection(kind,options={}){
 if(!DISCOVERY_SEEDS[kind]||!state.discoveryHasMore[kind])return 0;
 const before=new Set([...(state.discovery[kind]||[]),...(state.cataloguePinned[kind]||[])].map(titleKey));
 const running=discoveryCollectionInFlight.get(kind);
 if(running){await running;return uniqueTitles([...(state.discovery[kind]||[]),...(state.cataloguePinned[kind]||[])].filter(item=>!before.has(titleKey(item)))).length;}
 const task=loadDiscoveryCollectionOnce(kind,options);
 discoveryCollectionInFlight.set(kind,task);
 try{return await task;}finally{if(discoveryCollectionInFlight.get(kind)===task)discoveryCollectionInFlight.delete(kind);}
}
async function loadDiscoveryCollectionOnce(kind,{renderLifecycle=true,limit=50,warmBeforeCommit=false,maxPages=48,priority=0}={}){
 if(!DISCOVERY_SEEDS[kind]||!state.discoveryHasMore[kind])return 0;
 state.discoveryLoading[kind]=true;
 if(renderLifecycle)render();
 try{
  const expected=kind==='live'?'movie':'tv';
  const collect=async items=>{
   const rows=items.filter(item=>item?.type===expected&&item.id&&!isSupplemental(item)&&!seen.has(titleKey(item)));
  const resolved=kind==='live'
    ?await resolveCatalogueItems(kind,rows.map(normalize),{limit:Math.max(0,limit-staged.length),accept:hasReleasedByToday})
    :await resolveCatalogueItems(kind,rows,{limit:Math.max(0,limit-staged.length)});
   // Details enrichment is valuable, but a single unavailable/slow details
   // response must not starve a catalogue batch. Discover responses already
   // contain the poster and display metadata needed for a stable card, so use
   // eligible raw rows as a safe fallback after enriched rows.
   const fallbackRows=rows.filter(item=>{
    if(!hasArtwork(item))return false;
    if(kind==='live')return !isFamilyAnimation(item)&&hasReleasedByToday(item);
    if(kind==='anime')return matchesCatalogueMode(item,'anime');
    // Never count a raw TV row toward the batch unless it passes the same
    // verified classifier used by the renderer. Otherwise rejected cartoons,
    // kids animation, and unknown rows consume the 50-title quota.
    return matchesCatalogueMode(item,'series');
   });
   for(const item of [...resolved,...fallbackRows]){const key=titleKey(item);if(!seen.has(key)){seen.add(key);staged.push(normalize(item));if(staged.length>=limit)break;}}
  };
  const staged=[];
  const seen=new Set([...state.discovery[kind],...(state.cataloguePinned[kind]||[]),...catalogueItems(kind)].map(item=>titleKey(item)));
  let receivedResults=0;
  let feedHadRows=true;
  let feedFailed=false;
  let pagesScanned=0;
  const pageWindowSize=kind==='anime'||kind==='series'?6:kind==='live'?4:1;
  const pageBudget=Math.max(1,Math.min(48,Math.floor(Number(maxPages)||48)));
  while(staged.length<limit&&kind!=='kids'&&feedHadRows&&pagesScanned<pageBudget&&state.catalogueFeedPage[kind]<=state.catalogueFeedTotalPages[kind]){
   const firstPage=state.catalogueFeedPage[kind];
   const remainingPages=Number.isFinite(state.catalogueFeedTotalPages[kind])?Math.max(1,state.catalogueFeedTotalPages[kind]-firstPage+1):pageWindowSize;
   const pageWindow=Array.from({length:Math.min(pageWindowSize,pageBudget-pagesScanned,remainingPages)},(_,offset)=>firstPage+offset);
   const pageResults=await Promise.allSettled(pageWindow.map(async page=>{
    const params=new URLSearchParams({page:String(page),type:expected});
    if(kind==='anime')params.set('genre','16');
    return {page,data:await api(`/api/discover?${params}`,{priority})};
   }));
   const windowRows=[];
   for(const result of pageResults){
    if(result.status!=='fulfilled'){feedFailed=true;continue;}
    const {page,data}=result.value;
    pagesScanned+=1;
    const total=Number(data?.totalPages??data?.total_pages);
    if(Number.isFinite(total)&&total>0)state.catalogueFeedTotalPages[kind]=total;
    state.catalogueFeedPage[kind]=Math.max(state.catalogueFeedPage[kind],page+1);
    const raw=Array.isArray(data?.results)?data.results:[];
    receivedResults+=raw.length;
    if(raw.length)windowRows.push(...raw);
   }
   feedHadRows=windowRows.length>0;
   if(windowRows.length)await collect(windowRows);
   if(feedFailed||!feedHadRows||staged.length>=limit)break;
  }
  state.discoveryHasMore[kind]=kind==='kids'?receivedResults>0:feedFailed||feedHadRows&&state.catalogueFeedPage[kind]<=state.catalogueFeedTotalPages[kind];
  if(warmBeforeCommit)await preloadPosters(staged);
  if(staged.length){state.discovery[kind]=uniqueTitles([...state.discovery[kind],...staged]);pinCatalogueItems(kind);if(!warmBeforeCommit){const posterLimit=isAndroid?Math.min(staged.length,8):kind==='live'?staged.length:undefined;const posterConcurrency=isAndroid?2:kind==='live'?8:3;void preloadPosters(staged,posterLimit,posterConcurrency);}}
  return staged.length;
 }catch(error){if(state.page==='movies'&&state.catalogue===kind)toast(serviceMessage(error));return 0;
 }finally{state.discoveryLoading[kind]=false;if(renderLifecycle)render();}
}
async function loadDiscoveryBatch(kind,target=50,{renderLifecycle=false}={}){let total=0,emptyPasses=0,attempts=0;while(total<target&&state.discoveryHasMore[kind]&&attempts<24&&emptyPasses<6){attempts+=1;const added=await loadDiscoveryCollection(kind,{renderLifecycle,limit:target-total,warmBeforeCommit:false});total+=added;if(added)emptyPasses=0;else{emptyPasses+=1;await new Promise(resolve=>setTimeout(resolve,Math.min(1500,250*emptyPasses)));}}if(emptyPasses>=6)state.discoveryHasMore[kind]=false;return total;}
let catalogueRequest=0;
function cancelCatalogueAppend(){if(!state.catalogueAppending)return;catalogueRequest+=1;state.catalogueAppending=false;state.catalogueAppendingMode=null;}
function catalogueItems(mode){const home=unique(allHomeItems(state.home));if(mode==='series')return recentFirst(uniqueTitles([...home.filter(isSeriesTitle),...state.dramas,...state.discovery.series])).filter(item=>isSeriesTitle(item)&&!isAnimeTitle(item));if(mode==='anime'){const animeBest=uniqueTitles(state.animeBest);const recent=uniqueTitles(state.home?.rails?.airing_anime?.results||[]).filter(item=>!animeBest.some(best=>String(best.id)===String(item.id)));return recentFirst(uniqueTitles([...animeBest,...recent,...state.discovery.anime])).filter(item=>isAnimeTitle(item)&&!isSupplemental(item));}if(mode==='kids')return recentFirst(uniqueTitles(state.kids)).filter(isVerifiedKidsItem);return recentFirst(uniqueTitles([...home.filter(isLiveActionMovie),...state.extras.live,...state.discovery.live])).filter(isLiveActionMovie);}
function persistCatalogueSnapshot(mode){const items=displayCatalogueItems(mode).filter(item=>item?.id&&hasArtwork(item)).slice(0,250);if(!items.length){contentCache.remove(`catalogue:${mode}`);return false;}return contentCache.write(`catalogue:${mode}`,{items,hasMore:state.discoveryHasMore[mode],feedPage:state.catalogueFeedPage[mode],catalogueFeedTotalPages:state.catalogueFeedTotalPages[mode],discoveryPage:state.kidsDiscoveryPage,totalPages:state.kidsTotalPages,kidsFeedTotalPages:state.kidsFeedTotalPages});}
function pinCatalogueItems(mode,items=catalogueItems(mode)){const pinned=state.cataloguePinned[mode]||[];const combined=uniqueTitles([...pinned,...items]);const next=mode==='live'?orderLiveCatalogue(combined):recentFirst(combined);state.cataloguePinned[mode]=next;if(next.length!==pinned.length||!hasCachedCatalogue(mode))persistCatalogueSnapshot(mode);return next;}
function matchesCatalogueMode(item,mode){
 if(mode==='kids')return isVerifiedKidsItem(item);
 if(mode==='anime')return (isAnimeTitle(item)||item.type==='tv'&&Array.isArray(item.genres)&&item.genres.some(genre=>String(typeof genre==='string'?genre:genre?.name||genre?.id||'').toLowerCase().includes('16')))&&!isSupplemental(item);
 if(mode==='live')return ['movie','film'].includes(String(item.type||item.media_type||'').toLowerCase())&&!isFamilyAnimation(item)&&!isSupplemental(item);
  return isSeriesTitle(item);
}
function displayCatalogueItems(mode){const items=uniqueTitles([...(state.cataloguePinned[mode]||[]),...catalogueItems(mode)]);return (mode==='live'?orderLiveCatalogue(items):recentFirst(items)).filter(item=>matchesCatalogueMode(item,mode)&&!isProviderless(item));}
const catalogueRefreshInFlight=new Set();
const catalogueRefreshLastRun=new Map();
async function refreshCatalogueSnapshot(mode){if(catalogueRefreshInFlight.has(mode))return;catalogueRefreshInFlight.add(mode);catalogueRefreshLastRun.set(mode,Date.now());try{const fresh=await loadRecentCatalogueReleases(mode,{priority:10,target:KIDS_INITIAL_COUNT});if(!fresh.length)return;const mergedByKey=new Map((state.cataloguePinned[mode]||[]).map(item=>[`${item.type||'movie'}:${item.id}`,item]));for(const item of fresh){const key=`${item.type||'movie'}:${item.id}`;mergedByKey.set(key,{...(mergedByKey.get(key)||{}),...item});}const merged=mode==='live'?orderLiveCatalogue([...mergedByKey.values()]):recentFirst([...mergedByKey.values()]);state.cataloguePinned[mode]=merged;if(mode==='kids')state.kids=merged;if(mode==='series')state.dramas=merged;state.catalogueInitialized[mode]=true;persistCatalogueSnapshot(mode);buildApplicationReadinessReport();if(state.page==='movies'&&state.catalogue===mode)renderCatalogueWhenIdle();void preloadPosters(fresh,Math.min(8,fresh.length),2);}catch{/* Keep the last good persistent catalogue when revalidation fails. */}finally{catalogueRefreshInFlight.delete(mode);}}
async function hydrateCatalogue(mode,request){try{let fresh,existing=[];if(mode==='kids'){const results=await Promise.all([loadRecentCatalogueReleases(mode,{target:20}),loadKidsCollection({renderLifecycle:false})]);fresh=results[0];}else if(mode==='live'){fresh=await loadRecentCatalogueReleases(mode,{target:KIDS_INITIAL_COUNT});}else{const results=await Promise.all([loadRecentCatalogueReleases(mode,{target:20}),resolveCatalogueItems(mode,catalogueCandidates(mode),{limit:KIDS_INITIAL_COUNT})]);fresh=results[0];existing=results[1];}if(request!==catalogueRequest)return;if(mode==='kids'&&fresh.length)state.kids=recentFirst(uniqueTitles([...fresh,...state.kids]));else if(mode==='live'&&fresh.length){state.cataloguePinned.live=orderLiveCatalogue(uniqueTitles([...fresh,...(state.cataloguePinned.live||[]),...catalogueItems('live')]));pinCatalogueItems('live',state.cataloguePinned.live);void preloadPosters(fresh,KIDS_INITIAL_COUNT,isAndroid?2:8);}else if(mode!=='kids'&&(fresh.length||existing.length))state.cataloguePinned[mode]=recentFirst(uniqueTitles([...fresh,...existing,...(state.cataloguePinned[mode]||[])]));pinCatalogueItems(mode,mode==='kids'?state.kids:state.cataloguePinned[mode]);let current=displayCatalogueItems(mode).filter(hasArtwork).length;if(current<KIDS_INITIAL_COUNT){if(mode==='kids')await loadMoreKidsCollection({renderLifecycle:false,target:KIDS_INITIAL_COUNT});else await loadDiscoveryBatch(mode,KIDS_INITIAL_COUNT-current,{renderLifecycle:false});}if(request!==catalogueRequest)return;pinCatalogueItems(mode,mode==='kids'?state.kids:state.cataloguePinned[mode]);state.catalogueInitialized[mode]=displayCatalogueItems(mode).filter(hasArtwork).length>=KIDS_INITIAL_COUNT||!state.discoveryHasMore[mode];persistCatalogueSnapshot(mode);if(mode==='series')void loadDramaCollections({renderLifecycle:false});if(mode==='anime')void loadAnimeBest({renderLifecycle:false});if(mode==='live')void loadGlobalCollection(mode,{renderLifecycle:false});}finally{if(request===catalogueRequest){state.catalogueHydrating=false;renderCatalogueWhenIdle();}}}
async function openCatalogue(mode){
 if(activeViewKey==='home')captureHomeRailPositions();
 const request=++catalogueRequest;
 state.catalogueAppending=false;
 state.catalogueAppendingMode=null;
 state.page='movies';
 state.catalogue=mode;
 state.catalogueVisible=state.catalogueVisibleByMode[mode]||50;
 // A persisted catalogue can be partial even when its old `initialized` flag
 // says otherwise. The first screenful is a product invariant: rehydrate any
 // mode that has fewer than 50 usable cards, without clearing its cache.
 const availableCount=displayCatalogueItems(mode).filter(hasArtwork).length;
 const needsFirstBatch=availableCount<KIDS_INITIAL_COUNT;
 if(needsFirstBatch){
  state.catalogueInitialized[mode]=false;
  if(!state.discoveryHasMore[mode]){
   state.discoveryHasMore[mode]=true;
   state.catalogueFeedPage[mode]=1;
   state.catalogueFeedTotalPages[mode]=Infinity;
  }
 }
 const alreadyInitialized=!needsFirstBatch&&state.catalogueInitialized[mode];
 state.catalogueHydrating=!alreadyInitialized;
 render();
 if(!alreadyInitialized)void hydrateCatalogue(mode,request);
 else if(Date.now()-(catalogueRefreshLastRun.get(mode)||0)>10*60*1000)void refreshCatalogueSnapshot(mode);
}
async function search(q,{page=1,append=false,requestId}={}){
  const typed=String(q||'');const query=typed.trim();const request=append?state.searchRequest:(requestId??(state.searchRequest=state.searchRequest+1));state.query=typed;state.page='search';
  const input=app.querySelector('#search');if(input&&document.activeElement!==input)input.value=typed;
  if(query.length<2){state.searching=false;state.searchError=null;if(!query){state.results=[];state.searchResultsQuery='';}render();return;}
  searchController?.abort();const controller=new AbortController();searchController=controller;
  if(append)state.searchLoadingMore=true;else{state.searching=true;state.searchError=null;state.searchVisible=24;render();}
  const path=`/api/search?q=${encodeURIComponent(query)}&page=${page}`;
  const applyResults=data=>{if(request!==state.searchRequest||state.page!=='search'||query!==state.query.trim())return;const items=(Array.isArray(data?.results)?data.results:[]).map(normalize);state.results=append?uniqueTitles([...state.results,...items]):items;state.searchResultsQuery=query;state.searchPage=page;state.searchTotalPages=Math.max(page,Number(data?.total_pages||data?.totalPages)||page);if(append)state.searchVisible+=24;state.searching=false;state.searchError=null;state.searchLoadingMore=false;state.recentSearches=rememberSearch(window.localStorage,query);render();void preloadPosters(items,24,3);};
  try{
    const cached=append?null:contentCache.read(cacheableApiKey(path));
    if(cached){applyResults(cached.value);if(!cached.stale)return;}
    const data=await apiClient.request(path,{signal:controller.signal});
    if(request!==state.searchRequest||controller.signal.aborted)return;
    contentCache.write(cacheableApiKey(path),data);applyResults(data);
  }catch(error){if(controller.signal.aborted||request!==state.searchRequest||state.page!=='search')return;state.searching=false;state.searchLoadingMore=false;state.searchError=navigator.onLine===false?'You appear to be offline. Reconnect and retry your search.':'The catalogue provider could not be reached. Please try again.';if(!append&&state.searchResultsQuery===query)state.results=[];render();}
  finally{if(searchController===controller)searchController=null;}
}
async function loadMoreSearchResults(){if(state.searchLoadingMore||state.query.trim().length<2)return;if(state.results.length>state.searchVisible){state.searchVisible+=24;render();return;}if(state.searchPage>=state.searchTotalPages)return;state.searchLoadingMore=true;render();await search(state.query,{page:state.searchPage+1,append:true});}
function applyDetailResponse(data,id,request){if(request!==detailRequest||state.page!=='detail'||String(state.modal?.id)!==String(id))return false;state.modal=normalize({...state.modal,...data,poster:data.poster||state.modal.poster,backdrop:data.backdrop||state.modal.backdrop});state.preferredEpisodeSourceKey='';state.detailLoading=false;warmDetailMedia(state.modal);const seasons=tvSeasons(state.modal);const context=state.shelf.playbackContext?.[id];const preferred=seasons.find(season=>Number(season.season_number??season.number)===Number(context?.season));const firstSeason=preferred||seasons[0];if(firstSeason){state.selectedSeason=Number(firstSeason.season_number??firstSeason.number);state.selectedEpisode=Math.max(1,Number(context?.episode)||1);render();void loadSeasonEpisodes(state.selectedSeason);}else render();return true;}
async function openDetail(id,type){sourceScanController?.abort();sourceScanController=null;sourceScanSequence+=1;state.sourceBusy=false;playbackLoadGuard.cancel();const shelfItems=Object.values(state.shelf||{}).filter(Array.isArray).flat();const pool=unique([...allHomeItems(state.home),...state.results,...state.kids,...state.dramas,...state.kdramas,...state.cdramas,...state.animeBest,...(state.modal?.similar||[]),...(state.modal?.recommendations||[]),...Object.values(state.extras).flat(),...Object.values(state.discovery).flat(),...Object.values(state.cataloguePinned).flat(),...shelfItems,...fallback]);const requestedType=String(type||'').toLowerCase();const item=pool.find(entry=>String(entry.id)===String(id)&&(!requestedType||String(entry.type||'movie').toLowerCase()===requestedType));if(!item){toast('This title could not be opened from the catalogue.');return;}const request=++detailRequest;const path=`/api/details?id=${encodeURIComponent(id)}&type=${encodeURIComponent(type||'movie')}`;const cached=contentCache.read(cacheableApiKey(path));const hasUsableCachedDetail=Boolean(cached?.value?.overview);state.modal=normalize({...item,...(cached?.value||{})});state.detailLoading=!hasUsableCachedDetail;state.sources=[];state.currentSource=null;state.playbackError=null;state.playbackStatus='idle';state.handoffPlaybackSnapshot=null;state.handoffPlaybackKey=null;state.subtitles=[];state.selectedLanguage='off';state.selectedSeason=1;state.selectedEpisode=1;state.episodeLoading=false;state.page='detail';render();try{const data=await api(path,{onCacheRefresh:fresh=>applyDetailResponse(fresh,id,request)});applyDetailResponse(data,id,request);}catch{if(request!==detailRequest||state.page!=='detail')return;state.detailLoading=false;render();toast('Full title details are temporarily unavailable.');}}
function subtitleLanguages(){return mergeSubtitleTracks(state.subtitles).map(track=>({...track,label:track.label||languageName(track.code)}))}
function activeSubtitle(){return subtitleLanguages().find(x=>x.id===state.selectedLanguage)}
let subtitleRequestId=0;
let subtitleObjectUrl='';
let subtitleLoadTimer=0;
let activeSubtitleReady=false;
let subtitleLoadErrorId='';
let activeHlsSubtitleIndex=-1;
const subtitleCueTimes=new WeakMap();
function activeSubtitleTimingKey(){const source=state.pendingSource||state.currentSource;const subtitle=activeSubtitle();if(!state.modal?.id||!source||!subtitle)return '';return subtitleTimingKey(playbackPositionKey(),source,subtitle.id);}
function activeSubtitleDelayMs(){const key=activeSubtitleTimingKey();return key?subtitleDelayFor(playbackPreferences,key):0;}
function saveActiveSubtitleDelay(milliseconds){const key=activeSubtitleTimingKey();if(!key)return;const next=updateSubtitleDelay(playbackPreferences,key,milliseconds);savePlaybackPreferences({subtitleDelays:next.subtitleDelays});}
function applySubtitleTiming(video=document.querySelector('.watch-frame video')){if(!video)return;const delay=activeSubtitleDelayMs();for(const track of video.textTracks||[]){if(track.mode==='disabled')continue;for(const cue of track.cues||[]){try{let base=subtitleCueTimes.get(cue);if(!base){base={start:cue.startTime,end:cue.endTime};subtitleCueTimes.set(cue,base);}const shifted=shiftSubtitleCueRange(base.start,base.end,delay);cue.startTime=shifted.start;cue.endTime=shifted.end;}catch{}}}}
function syncSubtitleControls(){const active=activeSubtitle();const control=document.querySelector('[data-menu-toggle="language-menu"]');const label=control?.querySelector('span, strong');if(label)label.textContent='CC';if(control)control.setAttribute('aria-label',active?`Subtitles: ${active.label}`:'Subtitles off');const status=document.querySelector('[data-player-caption-status]');if(status)status.textContent=active?(activeSubtitleReady?(active.cueCoverage?.status==='review'?`${active.label} captions · cue coverage differs from video runtime`:active.matchScope==='title'?`${active.label} captions on · source version unverified`:`${active.label} subtitles on`):subtitleLoadErrorId===active.id?`Couldn't load the ${active.label} caption track. Tap it to retry or turn captions off.`:`Loading ${active.label} subtitles…`):'';document.querySelectorAll('[data-language-choice]').forEach(button=>{const selected=button.dataset.languageChoice===state.selectedLanguage&&activeSubtitleReady;button.classList.toggle('selected',selected);button.setAttribute('aria-pressed',String(selected));if(button.dataset.languageChoice===subtitleLoadErrorId){const hint=button.querySelector('[data-subtitle-error]');if(hint)hint.textContent='Not loaded · tap to retry';}});}
function clearSubtitleAttachment(video=document.querySelector('.watch-frame video'),{invalidateRequest=true}={}){if(invalidateRequest)++subtitleRequestId;clearTimeout(subtitleLoadTimer);subtitleLoadTimer=0;if(subtitleObjectUrl){URL.revokeObjectURL(subtitleObjectUrl);subtitleObjectUrl='';}if(video){for(const track of video.textTracks||[])try{track.mode='disabled';}catch{}video.querySelectorAll('[data-runtime-subtitle]').forEach(track=>track.remove());}if(hlsInstance){hlsInstance.subtitleDisplay=false;hlsInstance.subtitleTrack=-1;}activeHlsSubtitleIndex=-1;activeSubtitleReady=false;subtitleLoadErrorId='';}
async function applySubtitle(id,attempted=new Set()){
  const video=document.querySelector('.watch-frame video');
  const request=++subtitleRequestId;
  clearTimeout(subtitleLoadTimer);
  state.selectedLanguage=id;
  subtitleLoadErrorId='';
  activeSubtitleReady=id==='off';
  if(subtitleObjectUrl){URL.revokeObjectURL(subtitleObjectUrl);subtitleObjectUrl='';}
  if(!video){syncSubtitleControls();return;}
  clearSubtitleAttachment(video,{invalidateRequest:false});
  if(id==='off'){savePlaybackPreferences({subtitleLanguage:''});syncSubtitleControls();return;}
  const subtitle=subtitleLanguages().find(entry=>entry.id===id||entry.code===id);
  if(!subtitle){state.selectedLanguage='off';activeSubtitleReady=true;syncSubtitleControls();return;}
  // The player menu historically persisted language codes (for example `en`)
  // while the merged runtime list uses stable URL-derived IDs. Normalize both
  // forms immediately so load/error callbacks compare the same identity.
  state.selectedLanguage=subtitle.id;
  savePlaybackPreferences({subtitleLanguage:subtitle.code});
  attempted.add(subtitle.id);
  const tryAlternate=()=>{
    if(request!==subtitleRequestId||state.selectedLanguage!==subtitle.id)return false;
    const alternate=subtitleLanguages().find(entry=>entry.code===subtitle.code&&!attempted.has(entry.id));
    if(alternate){void applySubtitle(alternate.id,attempted);return true;}
    subtitleLoadErrorId=subtitle.id;
    syncSubtitleControls();
    return false;
  };
  activeSubtitleReady=false;
  syncSubtitleControls();
  if(Number.isInteger(subtitle.hlsIndex)&&hlsInstance){
    activeHlsSubtitleIndex=subtitle.hlsIndex;
    hlsInstance.subtitleDisplay=true;
    hlsInstance.subtitleTrack=subtitle.hlsIndex;
    const cues=[...(video.textTracks||[])].some(track=>track.mode==='showing'&&track.cues?.length);
    if(cues){activeSubtitleReady=true;syncSubtitleControls();}
    playbackDiagnostics.record('subtitle-track-selected',{contentId:String(state.modal?.id||''),server:String((state.pendingSource||state.currentSource)?.server||(state.pendingSource||state.currentSource)?.provider||'unknown'),trackId:subtitle.id,language:subtitle.code,matchScope:subtitle.matchScope||'unclassified',currentTime:Number(video.currentTime.toFixed(3))});
    return;
  }
  const element=document.createElement('track');
  element.kind='subtitles';element.label=subtitle.label;element.srclang=subtitle.code;element.dataset.runtimeSubtitle='true';
  element.addEventListener('load',()=>{if(request!==subtitleRequestId||state.selectedLanguage!==subtitle.id||!element.track)return;clearTimeout(subtitleLoadTimer);try{element.track.mode='showing';applySubtitleTiming(video);applySubtitleAppearance(video);const cues=[...(element.track.cues||[])];const coverage=assessSubtitleCueCoverage(cues,video.duration);subtitle.cueCoverage=coverage;activeSubtitleReady=true;const source=state.pendingSource||state.currentSource;playbackDiagnostics.record('subtitle-track-ready',{contentId:String(state.modal?.id||''),server:String(source?.server||source?.provider||'unknown'),trackIdentity:subtitleTimingKey(playbackPositionKey(),source,subtitle.id),language:subtitle.code,format:subtitle.format,matchScope:subtitle.matchScope||'unclassified',cueCount:cues.length,firstCueStart:cues.length?Number(cues[0].startTime.toFixed(3)):null,firstCueEnd:cues.length?Number(cues[0].endTime.toFixed(3)):null,lastCueStart:cues.length?Number(cues[cues.length-1].startTime.toFixed(3)):null,lastCueEnd:cues.length?Number(cues[cues.length-1].endTime.toFixed(3)):null,mediaTime:Number(video.currentTime.toFixed(3)),duration:Number.isFinite(video.duration)?Number(video.duration.toFixed(3)):null,...coverage});syncSubtitleControls();if(playerSettingsPage==='subtitles')renderSettingsPage('subtitles');}catch{}},{once:true});
  element.addEventListener('error',()=>{if(request!==subtitleRequestId||state.selectedLanguage!==subtitle.id)return;clearTimeout(subtitleLoadTimer);activeSubtitleReady=false;tryAlternate();},{once:true});
  let source;
  let lastError;
  for(const requestUrl of subtitleRequestUrls(subtitle)){
    try{
      const response=await fetch(requestUrl,{credentials:'omit',signal:AbortSignal.timeout(runtimeConfig.requestTimeoutMs)});
      if(!response.ok)throw new Error(`Subtitle request returned ${response.status}`);
      const length=Number(response.headers.get('content-length')||0);
      if(length>5_000_000)throw new Error('Subtitle payload exceeds the safe size limit');
      const contentType=response.headers.get('content-type')||'';
      const payload=subtitlePayloadToVtt(await response.text(),{format:subtitle.format,contentType,url:requestUrl});
      if(request!==subtitleRequestId||state.selectedLanguage!==subtitle.id)return;
      subtitleObjectUrl=URL.createObjectURL(new Blob([payload],{type:'text/vtt'}));
      source=subtitleObjectUrl;
      break;
    }catch(error){
      lastError=error;
      if(request!==subtitleRequestId||state.selectedLanguage!==subtitle.id)return;
    }
  }
  if(!source){
    if(request!==subtitleRequestId||state.selectedLanguage!==subtitle.id)return;
    playbackDiagnostics.record('subtitle-load-failed',{language:subtitle.code,format:subtitle.format,error:String(lastError?.message||lastError||'No subtitle transport succeeded'),attempts:subtitleRequestUrls(subtitle).length});
    tryAlternate();
    return;
  }
  element.src=source;
  video.append(element);
  subtitleLoadTimer=setTimeout(()=>{if(request!==subtitleRequestId||state.selectedLanguage!==subtitle.id||activeSubtitleReady)return;element.remove();tryAlternate();},Math.max(5000,runtimeConfig.requestTimeoutMs));
  try{if(element.track)element.track.mode='hidden';}catch{}
  if(element.track?.readyState===2){try{element.track.mode='showing';activeSubtitleReady=true;applySubtitleAppearance(video);}catch{}}
  syncSubtitleControls();
}
async function scanServers(autoplay=false,recoverySnapshot=null,requestedProvider=''){
  if(!state.modal)return;
  clearNextEpisodePrompt();
  sourceScanController?.abort();
  const controller=new AbortController();
  sourceScanController=controller;
  const requestId=++sourceScanSequence;
  const requestedItem=state.modal;
  const requestedEpisode=`${state.selectedSeason}:${state.selectedEpisode}`;
   const episode=selectedEpisodeRecord(requestedItem);
   // A scheduled episode has valid catalogue metadata but no provider stream
   // until its air date. Treat it as an availability state instead of a
   // connection failure; retrying servers cannot make an unreleased episode
   // playable and only creates a misleading error loop for the user.
   if(episodeIsScheduledForFuture(episode)){
     state.sourceBusy=false;
     state.sources=[];
     state.currentSource=null;
     state.pendingSource=null;
     state.playbackStatus='failed';
     state.playbackError=scheduledEpisodeMessage(episode);
     render();
     return;
   }
  state.sourceBusy=true;state.sources=[];if(!recoverySnapshot)state.sourceFailures=new Set();state.subtitles=[];state.providerSubtitles=[];state.pendingSource=null;state.selectedLanguage='off';activeSubtitleReady=false;subtitleLoadErrorId='';state.playbackError=null;if(recoverySnapshot){state.currentSource=null;state.pendingPlayback={snapshot:recoverySnapshot,forcePlay:!recoverySnapshot.paused};state.playbackStatus='resolving';}render();
  try {
    const type=playbackApiType(requestedItem);
    const isAnime=type==='anime';
    const playbackId=isAnime?await resolveAnimePlaybackId(requestedItem,controller.signal):String(requestedItem.id);
    if(isAnime&&!playbackId)throw new Error('Anime playback mapping is unavailable for this title');
    const streamApiRoot=isAnime?'/anime/api':'/api';
    const episodeParams=type!=='movie'?`&season=${encodeURIComponent(state.selectedSeason)}&episode=${encodeURIComponent(state.selectedEpisode)}`:'';
    const animeParams=isAnime?`&sub_type=sub&title=${encodeURIComponent(requestedItem.title||'')}`:'';
    const streamPath=(provider='')=>`${streamApiRoot}/stream?type=${encodeURIComponent(type)}&id=${encodeURIComponent(playbackId)}${episodeParams}${animeParams}${provider?`&provider=${encodeURIComponent(provider)}`:''}`;
    const subtitlesPath=`${streamApiRoot}/subtitles?type=${encodeURIComponent(type)}&id=${encodeURIComponent(playbackId)}${episodeParams}${animeParams}`;
    const [data,subtitleData]=await Promise.all([
      api(streamPath(),{signal:controller.signal,timeoutMs:30000,totalTimeoutMs:45000}),
      api(subtitlesPath,{signal:controller.signal}).catch(()=>null)
    ]);
    if(requestId!==sourceScanSequence||String(state.modal?.id)!==String(requestedItem.id)||requestedEpisode!==`${state.selectedSeason}:${state.selectedEpisode}`)return;
    const explicitProvider=String(requestedProvider||'').trim().toLowerCase();
    let registryProviders=[];
    let alternateProviders=explicitProvider?[explicitProvider]:[...new Set((Array.isArray(data.alternates)?data.alternates:[]).filter(provider=>typeof provider==='string'&&/^[a-z0-9_-]{1,48}$/i.test(provider)))].slice(0,8);
    if(isAnime){
      try{
        const providerData=await api('/anime/api/providers',{signal:controller.signal,timeoutMs:15000,totalTimeoutMs:22000});
        const animeProviders=Array.isArray(providerData?.providers)?providerData.providers.filter(provider=>provider?.category==='anime'&&provider?.audio==='sub').map(provider=>provider.id):[];
        registryProviders=animeProviders;
        if(!explicitProvider)alternateProviders=[...new Set([...alternateProviders,...animeProviders])].filter(provider=>provider!==String(data.provider||'')).slice(0,10);
      }catch{}
    }else{
      registryProviders=await availablePlaybackProviders(controller.signal);
      // Every active provider is part of the selectable route set. Keep the
      // requests bounded below, but do not leave native-language providers as
      // passive "not checked" rows when the API advertises only one route.
      if(!explicitProvider)alternateProviders=[...new Set([...alternateProviders,...registryProviders])].filter(provider=>provider!==String(data.provider||'')).slice(0,16);
    }
    // Probe the complete provider set with bounded concurrency. This keeps
    // provider discovery responsive without silently omitting route families.
    let alternateResults=await resolvePlaybackProviders(
      alternateProviders,
      provider=>api(streamPath(provider),{signal:controller.signal,timeoutMs:30000,totalTimeoutMs:45000}),
      isAndroid?3:6
    );
    if(requestId!==sourceScanSequence||String(state.modal?.id)!==String(requestedItem.id)||requestedEpisode!==`${state.selectedSeason}:${state.selectedEpisode}`)return;
    let payloads=[data,...alternateResults.filter(result=>result.status==='fulfilled').map(result=>result.value)];
    const expectedEpisode=type==='tv'||type==='anime'?episodeResolver.resolve({},state.selectedSeason,state.selectedEpisode):{};
    const verifiedSubtitles=(subtitleData?.subtitles||[]).map(track=>({...track,matchScope:'title'}));
    const rawSources=payloads.flatMap(payload=>{const providerTracks=(payload.subtitles||payload.detail?.subtitles||[]).map(track=>({...track,matchScope:'provider'}));return playbackSourceEntries(payload).flatMap(source=>{const normalized=normalizePlaybackSourceUrl(source);const tracks=mergeSubtitleTracks((source.subtitles||source.tracks||source.audioTracks||[]).map(track=>({...track,matchScope:'source'})),providerTracks);return [{...normalized,__subtitleTracks:tracks},...(normalized.playbackFallbackUrl?[{...normalized,url:normalized.playbackFallbackUrl,transport:'direct-origin-fallback',routeName:`${normalized.routeName||normalized.server||'Playback route'} · direct fallback`,__subtitleTracks:tracks}]:[])];});});
    let uniqueSources=[...new Map(rawSources.map((source,index)=>[`${source.provider||source.server||`route-${index}`}|${source.url||index}`,source])).values()];
     // HLS preflight is diagnostic only. It can be slower than the media
     // loader (and can see a proxy challenge that hls.js does not), so it must
     // never delay the first playable connection. The player performs the
     // authoritative manifest/segment negotiation below and owns recovery.
     const mediaChecks=uniqueSources.map(source=>playbackMediaKind(source)==='hls'
       ? {status:'unknown',reason:'media-preflight-skipped'}
       : {status:'unknown',reason:'not-hls'});
    if(requestId!==sourceScanSequence||controller.signal.aborted||String(state.modal?.id)!==String(requestedItem.id)||requestedEpisode!==`${state.selectedSeason}:${state.selectedEpisode}`)return;
    let validations=uniqueSources.map((source,index)=>{
      const validation=sourceValidation(source,requestedItem,expectedEpisode);
      const media=playbackMediaKind(source);
      const probe=mediaChecks[index];
      if(media==='hls'&&hlsProbeIsDefinitivelyInvalid(probe))return {...validation,status:'rejected',reason:`hls-${probe.reason}`};
      return media?validation:{...validation,status:'rejected',reason:'unsupported-or-non-media-url'};
    });
    const routeCatalog=sourceRouteCatalog(validations,playbackMediaKind);
    const unavailableProviders=alternateResults.flatMap((result,index)=>{const payload=result.status==='fulfilled'?result.value:null;const resolved=(payload?.sources||payload?.detail?.sources||[]).length>0;const busy=Boolean(payload?.code==='busy'||/rate[- ]?limit|paused for \d+\s*s/i.test(String(payload?.error||'')));return resolved?[]:[{status:busy?'busy':'unavailable',reason:result.status==='rejected'?'provider-resolution-failed':busy?'provider-rate-limited':'provider-returned-no-routes',provider:alternateProviders[index],name:alternateProviders[index].replace(/[_-]+/g,' '),selectable:false,probeable:true}];});
    const checkedProviders=new Set(alternateProviders.map(provider=>String(provider).toLowerCase()));
    const uncheckedProviders=registryProviders.filter(provider=>!checkedProviders.has(String(provider).toLowerCase())&&String(provider).toLowerCase()!==String(data.provider||'').toLowerCase()).map(provider=>({status:'not-checked',reason:'tap-to-check',provider,name:String(provider).replace(/[_-]+/g,' '),selectable:false,probeable:true}));
    state.sourceDiagnostics=[...routeCatalog.filter(route=>!route.selectable).map(route=>({status:route.status,reason:route.reason,provider:route.source.provider||route.source.server||'unknown',name:route.source.server||route.source.provider||'Playback route',kind:route.kind,selectable:false,probeable:false})),...unavailableProviders,...uncheckedProviders];
    playbackDiagnostics.record('source-scan',{title:requestedItem.title,type,verified:validations.filter(result=>result.status==='verified').length,rejected:validations.filter(result=>result.status==='rejected').length,unverified:validations.filter(result=>result.status==='unverified').length});
    const preferred=sourceFallbackManager.select(validations);
    const sources=routeCatalog.filter(route=>route.selectable).map(route=>route.source);
    const orderedSources=preferred?[preferred.source,...sources.filter(source=>source!==preferred.source)]:sources;
    state.providerSubtitles=mergeSubtitleTracks(verifiedSubtitles);
    state.subtitles=mergeSubtitleTracks(orderedSources.flatMap(source=>source.__subtitleTracks||[]),state.providerSubtitles);
    // Restore the user's language preference by language metadata, never by
    // an episode-specific track id. Title/provider-wide tracks remain opt-in
    // at the transport layer, but the preference itself must survive scans.
    const preferredSubtitle=String(playbackPreferences.subtitleLanguage||'').trim().toLowerCase();
    const restoredSubtitle=preferredSubtitle
      ? subtitleLanguages().find(track=>String(track.code||'').toLowerCase()===preferredSubtitle)
        || subtitleLanguages().find(track=>String(track.label||'').toLowerCase()===preferredSubtitle)
      : null;
    state.selectedLanguage=restoredSubtitle?.id||'off';
    const apiLatency=Number(data.__latency)||0;
    state.sources=orderedSources.map((s,i)=>{const id=s.provider||s.server||`route-${i}`;const rawName=s.server||s.name||s.provider||id;const meta=PROVIDER_META[id]||[rawName,'adaptive source','medium'];const health=streamHealthMonitor.assess(s,apiLatency);const latency=health.latency;const quality=sourceLabel(s);const score=Math.max(48,Math.min(99,Math.round(84-(latency>900?12:latency>500?6:0)+(quality.includes('4K')?8:quality.includes('1080')?5:quality.includes('720')?2:0)-i*3)));return {...s,routeName:s.routeName||rawName,playbackKind:playbackMediaKind(s),name:meta[0],tagline:meta[1],latency,score,quality,health,__subtitleTracks:s.__subtitleTracks||[]}}).sort((a,b)=>Number(b.health.healthy)-Number(a.health.healthy)||b.score-a.score);
    const originalLanguageCode=String(requestedItem.original_language||requestedItem.originalLanguage||'').trim().toLowerCase();
    state.sources=rankSourcesByOriginalLanguage(state.sources,originalLanguageCode,sourceLanguages);
    if(autoplay&&state.sources.length){addPending(requestedItem);rememberPlaybackContext();const positionKey=playbackPositionKey(requestedItem);let saved=recoverySnapshot||restoreStoredPlaybackPosition(requestedItem);if(isCompletedPlayback(state.shelf,requestedItem.id,positionKey,saved))saved=null;const requestedAudioLanguage=playbackPreferences.audioLanguageExplicit?playbackPreferences.audioLanguage:originalLanguageCode;let eligibleSources=state.sources.filter(source=>streamHealthMonitor.isAvailable(source));if(!eligibleSources.length){state.sources.forEach(source=>streamHealthMonitor.clear(source));eligibleSources=state.sources;playbackDiagnostics.record('fresh-scan-health-reset',{title:requestedItem.title,type,reason:'all-fresh-routes-were-cooldown-blocked'});}const savedServer=String(saved?.server||'').toLowerCase();const savedSource=savedServer?eligibleSources.find(source=>sourcePreferenceKey(source)===savedServer)||eligibleSources.find(source=>[source.provider,source.server,source.routeName,source.name].some(value=>String(value||'').toLowerCase()===savedServer)):null;const preferredSource=selectAudioSource(eligibleSources,{preferredLanguage:playbackPreferences.audioLanguageExplicit?playbackPreferences.audioLanguage:'',originalLanguage:originalLanguageCode,languageOfSource:sourceLanguages});const savedConflictsWithRequested=Boolean(savedSource&&requestedAudioLanguage&&!sourceSupportsLanguage(savedSource,requestedAudioLanguage,sourceLanguages)&&sourceLanguages(savedSource).length>0);state.page='watch';if(!preferredSource){state.currentSource=null;state.playbackStatus='failed';state.playbackError=state.sources.length&&!eligibleSources.length?'All recently attempted sources failed. Retry shortly or choose another server.':`No source advertises ${languageName(originalLanguageCode||playbackPreferences.audioLanguage)} audio. Choose a matching server or change Audio preference.`;}else{state.currentSource=savedSource&&!savedConflictsWithRequested&&savedSource===preferredSource?savedSource:preferredSource;state.playbackStatus='resolving';state.pendingPlayback={snapshot:{...(saved||{}),time:Number(saved?.time)||0,paused:recoverySnapshot?Boolean(recoverySnapshot.paused):false},forcePlay:recoverySnapshot?!recoverySnapshot.paused:true};}}
    if(autoplay&&state.sources.length&&state.preferredEpisodeSourceKey){const preserved=selectPreferredPlaybackSource(state.sources,state.preferredEpisodeSourceKey,sourcePreferenceKey);if(preserved){state.currentSource=preserved;state.playbackStatus='resolving';state.pendingPlayback={snapshot:recoverySnapshot||restoreStoredPlaybackPosition(requestedItem)||{time:0,paused:false},forcePlay:true};}}
    // A previously successful route is a per-title/episode preference. Restore
    // it when it is still available, unless the user explicitly chose an audio
    // language that requires a different source.
    if(autoplay&&state.sources.length&&!playbackPreferences.audioLanguageExplicit){
      const positionKey=playbackPositionKey(requestedItem);
      const persistedKey=String(restoreStoredPlaybackPosition(requestedItem)?.server||state.shelf.sourcePreferences?.[positionKey]||preferredServerForSeries(playbackPreferences,seriesPreferenceKey(requestedItem))||'').toLowerCase();
      const persisted=selectPreferredPlaybackSource(state.sources,persistedKey,sourcePreferenceKey)||state.sources.find(source=>{
        const provider=String(persistedKey.split('|')[0]||'');
        return provider&&[source.provider,source.server,source.routeName,source.name].some(value=>String(value||'').trim().toLowerCase()===provider);
      });
      const persistedAudioCompatible=!playbackPreferences.audioLanguageExplicit||!playbackPreferences.audioLanguage||sourceSupportsLanguage(persisted,playbackPreferences.audioLanguage,sourceLanguages);
      if(persisted&&persistedAudioCompatible){state.currentSource=persisted;state.playbackStatus='resolving';state.pendingPlayback={snapshot:recoverySnapshot||restoreStoredPlaybackPosition(requestedItem)||{time:0,paused:false},forcePlay:true};}
    }
    if(autoplay&&state.currentSource){state.preferredEpisodeSourceKey=sourcePreferenceKey(state.currentSource);}
    else if(!state.sources.length){if(autoplay){state.page='watch';state.currentSource=null;state.pendingPlayback=null;state.playbackStatus='failed';state.playbackError='No verified stream matches this title or episode. Retry later or return to the title.';}else toast('No verified stream matched this title. Try another route later.');}
  }catch(error){if(requestId===sourceScanSequence&&!controller.signal.aborted){playbackDiagnostics.record('source-scan-failed',{message:String(error?.message||error)});if(autoplay&&state.page==='watch'){state.playbackStatus='failed';state.playbackError='Could not check playback sources. Check your connection, then retry.';}else toast(serviceMessage(error));}}
  finally{if(requestId===sourceScanSequence){state.sourceBusy=false;sourceScanController=null;render();if(autoplay&&state.page==='watch'&&state.playbackError)setPlayerError(state.playbackError);}}
}
const sourceKey=source=>String(source?.url||source?.provider||source?.server||'unknown');
function playbackDiagnosticMarkup(route){
  const label=route.status==='not-checked'?'Check provider':route.status==='busy'?'Retry after cooldown':route.status==='unavailable'?'Retry provider':'Unavailable';
  const detail=route.status==='not-checked'?'Not probed yet · tap to check this provider':route.status==='busy'?'Provider is temporarily rate-limited upstream · tap to retry':String(route.reason||'provider unavailable').replaceAll('-',' ');
  if(route.probeable&&route.provider)return `<button type="button" class="player-option player-option-diagnostic" data-provider-probe="${esc(route.provider)}"><span><b>${esc(route.name)}</b><small>${esc(detail)}</small></span><em>${esc(label)}</em></button>`;
  return `<div class="player-option player-option-disabled" aria-disabled="true"><span><b>${esc(route.name)}</b><small>${esc(detail)}</small></span><em>${esc(label)}</em></div>`;
}
function playbackSourceEntries(payload={}){
  const candidates=[payload.sources,payload.detail?.sources,payload.routes,payload.streams,payload.detail?.routes,payload.detail?.streams];
  return candidates.filter(Array.isArray).flat().filter(source=>source&&typeof source==='object');
}
const sourcePreferenceKey=source=>[source?.provider||'',source?.routeName||source?.server||source?.name||'',source?.quality||source?.resolution||'',sourceLanguages(source).join('+')].map(value=>String(value||'').trim().toLowerCase()).join('|');
function normalizePlaybackSourceUrl(source={}){
  const url=String(source.url||source.streamUrl||source.stream_url||source.playbackUrl||source.playback_url||source.file||source.src||source.source||'');
  if(url&&source.url!==url)source={...source,url};
  if(!source.skipProxy||!url)return source;
  try{
    const parsed=new URL(url);
    const inner=parsed.searchParams.get('url');
    const host=parsed.hostname.toLowerCase();
    if(!inner||!['frappe.hybrows.workers.dev','crap.hybrows.workers.dev'].includes(host))return source;
    const direct=decodeURIComponent(inner);
    const directUrl=new URL(direct);
    if(!['http:','https:'].includes(directUrl.protocol)||!/\.m3u8(?:$|\?)/i.test(directUrl.pathname+directUrl.search))return source;
    // Keep the provider worker as the primary URL. Some origins reject direct
    // browser requests even though the worker can fetch them with its required
    // upstream headers. The direct URL is retained only for controlled source
    // failover after the primary route actually fails.
    return {...source,proxyUrl:url,playbackFallbackUrl:direct,routeName:source.routeName||source.server,transport:'provider-worker'};
  }catch{return source;}
}
function playbackMediaKind(source){let url;try{url=new URL(playbackSourceUrl(source));}catch{return '';}if(!['https:','http:'].includes(url.protocol))return '';const type=String(source?.type||source?.mimeType||source?.mime_type||source?.format||'').toLowerCase();const path=url.pathname.toLowerCase();if(type.includes('mpegurl')||type.includes('m3u8')||type.includes('hls')||path.endsWith('.m3u8'))return 'hls';if(type.includes('dash')||type.includes('mpd')||type.includes('application/dash+xml')||path.endsWith('.mpd'))return 'dash';if(type.includes('mpeg')||type.includes('mp2t')||type.includes('mpegts')||path.endsWith('.ts'))return 'mpegts';if(type.includes('mp4')||type.includes('webm')||type.includes('video/')||/\.(mp4|m4v|webm|ogv|mov|mkv|avi)$/.test(path)||['file','direct','progressive','video'].includes(String(source?.transport||source?.kind||'').toLowerCase()))return 'file';return '';}
function setPlayerError(message){state.playbackStatus='failed';state.playbackError=message;if(state.pendingSource){playbackDiagnostics.record('server-switch-failed',{provider:state.pendingSource.provider||state.pendingSource.server||'unknown',message});state.pendingSource=null;if(playerSettingsPage==='main')renderSettingsPage('main');}const shell=document.querySelector('.watch-frame .video-shell');shell?.classList.remove('is-buffering','is-loading');shell?.removeAttribute('aria-busy');shell?.classList.add('has-playback-error');shell?.querySelector('video')?.pause();if(!shell)return;let error=shell.querySelector('.player-error-overlay');if(!error){error=document.createElement('div');error.className='player-error-overlay';error.setAttribute('role','alert');error.innerHTML='<strong>Playback could not start</strong><span data-player-error-message></span><div><button type="button" data-player-retry>Retry</button><button type="button" data-menu-toggle="settings-menu">Change server</button><button type="button" data-player-cancel>Cancel</button></div>';shell.append(error);}error.querySelector('[data-player-error-message]').textContent=message;error.setAttribute('aria-hidden','false');}
function handlePlaybackFailure(error,token=playbackAttemptId){if(!playbackLoadGuard.isCurrent(token)||playbackFailureHandled===token)return;playbackFailureHandled=token;playbackLoadGuard.cancel();playbackMediaEvents?.abort();playbackMediaEvents=null;const detail=String(error?.message||error?.code||'media source failed');playbackDiagnostics.record('media-start-failed',{provider:state.currentSource?.provider||state.currentSource?.server||'unknown',kind:state.currentSource?.playbackKind||playbackMediaKind(state.currentSource),error:detail});if(fallbackPlayback(error))return;setPlayerError('This source could not start. Retry it or choose another server.');}
function fallbackPlayback(error){const failed=state.pendingSource||state.currentSource;if(!failed)return false;const positionKey=playbackPositionKey();const snapshot=state.handoffPlaybackKey===positionKey&&state.handoffPlaybackSnapshot?{...state.handoffPlaybackSnapshot}:state.pendingPlayback?.snapshot||playbackSnapshot()||{time:0,paused:false};const key=sourceKey(failed);state.sourceFailures.add(key);streamHealthMonitor.reportFailure(failed,error);playbackDiagnostics.record('playback-failed',{provider:failed.provider||failed.server||'unknown',message:String(error?.message||error)});const requestedLanguage=playbackPreferences.audioLanguageExplicit?playbackPreferences.audioLanguage:(state.modal?.original_language||state.modal?.originalLanguage||'');const next=selectLanguageCompatibleFallback(state.sources,{failedSource:failed,failedKeys:state.sourceFailures,requestedLanguage,keyOf:sourceKey,isAvailable:source=>streamHealthMonitor.isAvailable(source),languageOfSource:sourceLanguages});if(!next){if(requestedLanguage)playbackDiagnostics.record('language-safe-fallback-unavailable',{requestedLanguage:languageName(requestedLanguage),failedProvider:failed.provider||failed.server||'unknown'});if(state.modal&&beginSourceRecovery(state.sourceRecoveryAttempts,positionKey)){const video=document.querySelector('.watch-frame video');persistPlaybackPosition(video,true);state.handoffPlaybackSnapshot=snapshot;state.handoffPlaybackKey=positionKey;state.currentSource=null;state.pendingSource=null;state.playbackStatus='resolving';state.playbackError=null;playbackDiagnostics.record('provider-source-refresh-start',{title:state.modal.title,type:state.modal.type,episode:`${state.selectedSeason}:${state.selectedEpisode}`,position:Math.round(Number(snapshot.time)||0)});void scanServers(true,snapshot);return true;}return false;}if(state.pendingSource)toast(`That server could not start. Trying another ${languageName(requestedLanguage)||'compatible'} source.`);state.playbackError=null;state.playbackStatus='recovering';state.pendingPlayback={snapshot,forcePlay:!snapshot.paused};selectPlaybackSource(state.sources.indexOf(next));return true;}
const automaticFallbackPlayback=fallbackPlayback;
fallbackPlayback=function(error){
  // A manually selected route must never be silently replaced by Giant or
  // another provider. Let that exact route finish its longer startup window,
  // then show a route-specific error and keep the user's selection intact.
  if(manualSourceSelection&&state.pendingSource){
    const selected=state.pendingSource;
    manualSourceSelection=false;
    manualSourceSelectionPending=false;
    setPlayerError(`${selected.server||selected.provider||'Selected server'} could not start. Choose Retry or another server.`);
    return true;
  }
  return automaticFallbackPlayback(error);
};
function playbackSnapshot(){const video=document.querySelector('.watch-frame video');const key=playbackPositionKey();if((state.pendingSource||state.playbackStatus==='failed'||state.playbackStatus==='recovering')&&state.handoffPlaybackKey===key&&state.handoffPlaybackSnapshot)return {...state.handoffPlaybackSnapshot};if(video&&video.currentTime>.25){const snapshot={time:video.currentTime,paused:video.paused,muted:video.muted,volume:video.volume,rate:video.playbackRate};state.handoffPlaybackSnapshot=snapshot;state.handoffPlaybackKey=key;return snapshot;}if(state.handoffPlaybackKey===key&&state.handoffPlaybackSnapshot)return {...state.handoffPlaybackSnapshot};return video?{time:video.currentTime,paused:video.paused,muted:video.muted,volume:video.volume,rate:video.playbackRate}:null;}
function setPlaybackState(status,message='',{visible=true}={}){state.playbackStatus=status;const shell=document.querySelector('.watch-frame .video-shell');if(!shell)return;const overlay=shell.querySelector('.player-buffering');const busy=['loading','connecting','switching','retrying','reconnecting','buffering','stalled','seeking'].includes(status);shell.dataset.playbackState=status;shell.setAttribute('aria-busy',String(busy));shell.classList.toggle('is-loading',busy&&visible&&['loading','connecting','switching','retrying','reconnecting'].includes(status));shell.classList.toggle('is-buffering',busy&&visible&&['buffering','stalled','seeking'].includes(status));if(overlay&&message){overlay.querySelector('b')?.replaceChildren(document.createTextNode(message));overlay.setAttribute('aria-label',message);}}
function clearPlayerLoadingState(status='playing'){clearTimeout(playerBufferingTimer);const shell=document.querySelector('.watch-frame .video-shell');if(!shell)return;setPlaybackState(status,'',{visible:false});shell.classList.remove('is-loading','is-buffering');shell.removeAttribute('aria-busy');shell.style.removeProperty('--player-still');shell.querySelector('.player-preserved-frame')?.remove();}
function preservePlayerFrame(video){const shell=video?.closest('.video-shell');if(!shell)return false;try{if(video.readyState<2||video.videoWidth===0||video.videoHeight===0)throw new Error('No decoded video frame is available');const canvas=document.createElement('canvas');canvas.width=Math.min(video.videoWidth,1280);canvas.height=Math.round(canvas.width*video.videoHeight/video.videoWidth);const context=canvas.getContext('2d',{alpha:false});if(!context)throw new Error('Canvas context unavailable');context.drawImage(video,0,0,canvas.width,canvas.height);const stillUrl=canvas.toDataURL('image/jpeg',.78);shell.style.setProperty('--player-still',`url("${stillUrl}")`);let still=shell.querySelector('.player-preserved-frame');if(!still){still=document.createElement('div');still.className='player-preserved-frame';still.setAttribute('aria-hidden','true');shell.append(still);}still.style.backgroundImage='var(--player-still)';return true;}catch{/* If WebView blocks frame capture (for example due to CORS), leave the live video surface exposed. Never cover it with the movie poster. */shell.style.removeProperty('--player-still');shell.querySelector('.player-preserved-frame')?.remove();return false;}}
let playerOrientationQueue=Promise.resolve();
let playerFullscreenTransition=Promise.resolve();
let playerFullscreenIntent=false;
function setPlaybackOrientation(orientation){
  playerOrientationQueue=playerOrientationQueue.catch(()=>{}).then(async()=>{
    // Electron owns the desktop window dimensions. Screen Orientation is not
    // meaningful there and Chromium may leave a lock promise pending, which
    // would block the serialized fullscreen-exit transition indefinitely.
    if(!isAndroid&&window.SpiceXLDesktop)return;
    // Capacitor's Activity owns orientation on Android. Calling the browser
    // Screen Orientation API as well creates two independent locks and causes
    // WebView to pass through stale intermediate viewports. Use the browser
    // API only when no native orientation bridge exists.
    if(!hasNativeOrientationBridge){
      try{
        if(orientation==='landscape'&&screen.orientation?.lock)await screen.orientation.lock('landscape');
        else if(orientation==='portrait'&&screen.orientation?.unlock)screen.orientation.unlock();
      }catch{}
    }
    try{await nativeOrientation.setOrientation({orientation});}catch{}
  });
  return playerOrientationQueue;
}
function playerFullscreenActive(){
  const frame=document.querySelector('.watch-frame');
  return Boolean(document.fullscreenElement||document.documentElement.classList.contains('player-fullscreen')||document.documentElement.classList.contains('player-fullscreen-fallback')||(frame&&document.fullscreenElement===frame));
}
async function enterPlayerFullscreen(){
  const frame=document.querySelector('.watch-frame');
  if(!frame||playerFullscreenIntent)return;
  playerFullscreenIntent=true;
  try{
    if(typeof frame.requestFullscreen==='function'){
      await frame.requestFullscreen({navigationUI:'hide'});
      // fullscreenchange is the single commit point for the fullscreen class
      // and orientation. This keeps the video element mounted and preserves
      // its decoded frame, time, tracks, audio, and current source.
    }else{
      document.documentElement.classList.add('player-fullscreen-fallback');
      await setPlaybackOrientation('landscape');
      revealPlayerControls();
    }
  }catch{
    document.documentElement.classList.add('player-fullscreen-fallback');
    await setPlaybackOrientation('landscape');
    revealPlayerControls();
  }
}
async function exitPlayerFullscreen(){
  const active=playerFullscreenActive()||playerFullscreenIntent;
  if(!active)return;
  playerFullscreenIntent=false;
  // Clear renderer-side fullscreen state immediately. The native/browser exit
  // event can arrive after the player is replaced by the detail view; leaving
  // these locks in place makes the desktop renderer appear frozen and blocks
  // pointer/scroll input even though the window is no longer fullscreen.
  document.documentElement.classList.remove('player-fullscreen','player-fullscreen-fallback');
  document.body?.style.removeProperty('overflow');
  try{
    if(document.fullscreenElement&&document.exitFullscreen)await document.exitFullscreen();
    else document.documentElement.classList.remove('player-fullscreen-fallback');
  }catch{
    document.documentElement.classList.remove('player-fullscreen','player-fullscreen-fallback');
  }
  // Treat fullscreen exit as a two-part commit. WebView can resolve
  // exitFullscreen() before the Android Activity has applied its new
  // orientation, so do not let the caller remount the detail page while the
  // old landscape request is still winning. Always enqueue the portrait
  // request after clearing both fullscreen states.
  document.documentElement.classList.remove('player-fullscreen','player-fullscreen-fallback');
  await setPlaybackOrientation('portrait');
}
function togglePlayerFullscreen(){
  playerFullscreenTransition=playerFullscreenTransition.catch(()=>{}).then(()=>playerFullscreenActive()||playerFullscreenIntent?exitPlayerFullscreen():enterPlayerFullscreen());
  return playerFullscreenTransition;
}
function playerTime(value){if(!Number.isFinite(value)||value<0)return '0:00';const seconds=Math.floor(value);return seconds>=3600?`${Math.floor(seconds/3600)}:${String(Math.floor(seconds%3600/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`:`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;}
function syncPlayerControls(video=document.querySelector('.watch-frame video')){if(!video)return;const shell=video.closest('.video-shell');shell?.classList.toggle('is-playing',!video.paused);shell?.classList.toggle('is-buffering',video.readyState<3&&!video.paused&&!shell.classList.contains('has-playback-error'));const current=document.querySelector('[data-player-current]');const duration=document.querySelector('[data-player-duration]');const seek=document.querySelector('[data-player-seek]');if(current&&!seek?.dataset.pendingTime)current.textContent=playerTime(video.currentTime);if(duration)duration.textContent=playerTime(video.duration);if(seek&&Number.isFinite(video.duration)&&video.duration>0&&!seek.matches(':active')&&!seek.dataset.pendingTime)seek.value=String(Math.round(video.currentTime/video.duration*1000));const volume=document.querySelector('[data-player-volume]');if(volume&&!volume.matches(':active'))volume.value=String(video.volume);document.querySelectorAll('[data-player-toggle]').forEach(button=>{button.innerHTML=video.paused?icon('play',button.classList.contains('player-play-main')?26:18):playerGlyph('pause',button.classList.contains('player-play-main')?26:18);button.setAttribute('aria-label',video.paused?'Play':'Pause');});const mute=document.querySelector('[data-player-mute]');if(mute){mute.innerHTML=playerGlyph(video.muted||video.volume===0?'mute':'volume',19);mute.setAttribute('aria-label',video.muted||video.volume===0?'Unmute':'Mute');}selectedPlayerRate=Number(video.playbackRate)||1;document.querySelectorAll('[data-player-rate]').forEach(option=>{const selected=Number(option.dataset.playerRate)===selectedPlayerRate;option.classList.toggle('selected',selected);option.setAttribute('aria-pressed',String(selected));});syncQualityStatus(video);updateNextEpisodePrompt(video);}
function revealPlayerControls(shell=document.querySelector('.video-shell')){if(!shell)return;shell.classList.add('controls-visible');clearTimeout(playerControlsTimer);const video=shell.querySelector('video');if(!video||video.paused||document.querySelector('.player-menu.open')||shell.querySelector('[data-player-seek]:active,[data-player-volume]:active'))return;playerControlsTimer=setTimeout(()=>{if(video.paused||document.querySelector('.player-menu.open')||shell.querySelector('[data-player-seek]:active,[data-player-volume]:active'))return;shell.classList.remove('controls-visible');},3000);}
document.addEventListener('player-menu-closed',()=>revealPlayerControls());
let playerControlsTimer=0;let playerBufferingTimer=0;let selectedPlayerRate=1;let nextEpisodeTransitioning=false;
const NEXT_EPISODE_SHOW_SECONDS=60;
const NEXT_EPISODE_NOTICE_SECONDS=60;
function nextEpisodeTarget(){const season=activeTvSeason(state.modal);const seasonNumber=Number(season?.season_number??season?.number);const current=Number(state.selectedEpisode)||1;return state.modal?.type==='tv'?adjacentEpisode(tvSeasons(state.modal),seasonNumber,current,1):null;}
function clearNextEpisodePrompt(){document.querySelector('.player-next-episode')?.remove();}
function updateNextEpisodePrompt(video=document.querySelector('.watch-frame video'),{force=false}={}){const target=nextEpisodeTarget(),duration=Number(video?.duration),current=Number(video?.currentTime);if(!target||!video||!Number.isFinite(duration)||duration<=0||!Number.isFinite(current)){clearNextEpisodePrompt();return;}const remaining=Math.max(0,duration-current);if(!force&&(video.paused||remaining> NEXT_EPISODE_SHOW_SECONDS||remaining<=0)){clearNextEpisodePrompt();return;}let prompt=document.querySelector('.player-next-episode');if(!prompt){const shell=video.closest('.video-shell');if(!shell)return;prompt=document.createElement('div');prompt.className='player-next-episode';prompt.setAttribute('role','status');prompt.setAttribute('aria-live','polite');prompt.innerHTML=`<button type="button" class="player-next-episode-action" data-next-episode="${target.episodeNumber}" data-next-season="${target.seasonNumber}" aria-label="Play next episode"><span class="player-next-episode-icon" aria-hidden="true">▶</span><span class="player-next-episode-label">Next Episode</span><span class="player-next-episode-count" aria-hidden="true"></span></button>`;shell.append(prompt);}const button=prompt.querySelector('[data-next-episode]');if(!button)return;button.dataset.nextEpisode=String(target.episodeNumber);button.dataset.nextSeason=String(target.seasonNumber);const progress=Math.max(0,Math.min(1,(NEXT_EPISODE_NOTICE_SECONDS-remaining)/NEXT_EPISODE_NOTICE_SECONDS));prompt.style.setProperty('--next-progress',`${progress*100}%`);const count=prompt.querySelector('.player-next-episode-count');if(count)count.textContent=remaining>0?`${Math.ceil(remaining)}s`:'';button.setAttribute('aria-label',`Play next episode${remaining>0?` in ${Math.ceil(remaining)} seconds`:''}`);}
function advanceNextEpisode(choice){if(nextEpisodeTransitioning||state.modal?.type!=='tv'||!choice)return;const target=nextEpisodeTarget();if(!target||Number(choice.dataset.nextEpisode)!==target.episodeNumber||Number(choice.dataset.nextSeason)!==target.seasonNumber)return;nextEpisodeTransitioning=true;clearNextEpisodePrompt();try{chooseEpisode(target.seasonNumber,target.episodeNumber);}finally{window.setTimeout(()=>{nextEpisodeTransitioning=false;},0);}}
function offerNextEpisode(){const video=document.querySelector('.watch-frame video');if(state.autoplayNext){clearNextEpisodePrompt();return;}updateNextEpisodePrompt(video,{force:true});}
function attachPlayerRuntime(video){if(!video||video.dataset.runtimeBound)return;video.dataset.runtimeBound='true';video.playbackRate=playbackPreferences.playbackRate;applyAspectRatio(video);applySubtitleAppearance(video);['timeupdate','durationchange','loadedmetadata','volumechange','play','pause','waiting','playing','canplay','ratechange','seeking','seeked','resize'].forEach(name=>video.addEventListener(name,()=>syncPlayerControls(video)));video.addEventListener('play',()=>revealPlayerControls(video.closest('.video-shell')));video.addEventListener('pause',()=>revealPlayerControls(video.closest('.video-shell')));video.addEventListener('loadedmetadata',()=>{if(state.selectedLanguage!=='off'&&!activeSubtitleReady)void applySubtitle(state.selectedLanguage);});video.textTracks?.addEventListener?.('addtrack',event=>{const track=event.track;if(!track)return;track.addEventListener('cuechange',()=>{applySubtitleTiming(video);applySubtitleAppearance(video);});queueMicrotask(()=>{applySubtitleTiming(video);applySubtitleAppearance(video);});});const shell=video.closest('.video-shell');const interactiveSurface='button,input,.player-menu-portal,.player-menu,.player-next-episode';const toggleSurfaceControls=()=>{if(!shell)return;clearTimeout(playerControlsTimer);shell.classList.toggle('controls-visible');};const isTimelineInput=target=>target.matches?.('[data-player-seek],[data-player-volume]');shell?.addEventListener('click',event=>{if(event.target.closest(interactiveSurface))return;const handledAt=Number(shell.dataset.surfaceTapAt)||0;if(Date.now()-handledAt<700){delete shell.dataset.surfaceTapAt;return;}toggleSurfaceControls();});shell?.addEventListener('pointerdown',event=>{if(isTimelineInput(event.target)){clearTimeout(playerControlsTimer);shell.classList.add('controls-visible');}},{passive:true});shell?.addEventListener('pointerup',event=>{if(isTimelineInput(event.target)){revealPlayerControls(shell);return;}if(event.pointerType==='mouse'||event.target.closest(interactiveSurface))return;event.preventDefault();event.stopPropagation();shell.dataset.surfaceTapAt=String(Date.now());toggleSurfaceControls();},{capture:true,passive:false});shell?.addEventListener('pointercancel',()=>revealPlayerControls(shell),{passive:true});shell?.addEventListener('pointermove',event=>{if(event.pointerType==='mouse')revealPlayerControls(shell);},{passive:true});syncPlayerControls(video);}
function completePendingSource(video,token){if(!playbackLoadGuard.isCurrent(token))return;const source=state.pendingSource;const selectedUrl=playbackSourceUrl(source);if(!source||!selectedUrl||video.dataset.streamUrl!==selectedUrl||video.dataset.streamProvider!==String(source.provider||source.server||source.routeName||''))return;state.currentSource=source;state.pendingSource=null;state.sourceFailures.delete(sourceKey(source));state.playbackStatus=video.paused?'paused':'playing';state.handoffPlaybackSnapshot={time:video.currentTime,paused:video.paused,muted:video.muted,volume:video.volume,rate:video.playbackRate};state.handoffPlaybackKey=playbackPositionKey();if(video.paused)clearPlayerLoadingState('paused');playbackDiagnostics.record('server-switch-ready',{provider:source.provider||source.server||'unknown',url:selectedUrl,position:Math.round(video.currentTime)});if(state.selectedLanguage!=='off'){const selected=activeSubtitle();if(selected)void applySubtitle(selected.id);}if(document.getElementById('settings-menu')?.classList.contains('open'))renderSettingsPage(playerSettingsPage);}
function restorePlayback(snapshot,forcePlay=false,token=playbackAttemptId,onRestored=()=>{}){if(!snapshot&&!forcePlay)return;const video=document.querySelector('.watch-frame video');if(!video)return;const target=Math.max(0,Number(snapshot?.time)||0);let restored=false;let started=false;let restoreTimer=0;const events=['loadedmetadata','durationchange','progress','canplay'];const valid=()=>playbackLoadGuard.isCurrent(token)&&document.querySelector('.watch-frame video')===video;const cleanup=()=>{clearTimeout(restoreTimer);for(const event of events)video.removeEventListener(event,seekAndResume);video.removeEventListener('seeked',onSeeked);};const resume=()=>{if(started||!valid())return;started=true;cleanup();const wantedMuted=Boolean(snapshot?.muted);const wantedVolume=Number.isFinite(snapshot?.volume)?snapshot.volume:1;if(snapshot){video.muted=wantedMuted;video.volume=wantedVolume;}video.playbackRate=playbackPreferences.playbackRate;const shouldPlay=forcePlay||!snapshot?.paused;const restoreAudioAfterStart=()=>{if(!valid())return;video.muted=wantedMuted;video.volume=wantedVolume;state.playbackStatus='playing';syncPlayerControls(video);};if(shouldPlay){video.play().then(restoreAudioAfterStart).catch(error=>{if(!valid())return;if(error?.name==='NotAllowedError'&&shouldPlay&&!wantedMuted){/* Android WebView may lose the original tap while sources are resolved. Start silently, then restore the user's audio preference once playback is admitted. */video.muted=true;video.play().then(restoreAudioAfterStart).catch(retryError=>{if(!valid())return;if(retryError?.name==='NotAllowedError'){playbackLoadGuard.progress(token);state.playbackStatus='paused';syncPlayerControls(video);}else handlePlaybackFailure(retryError,token);});}else if(error?.name==='NotAllowedError'){playbackLoadGuard.progress(token);state.playbackStatus='paused';syncPlayerControls(video);}else handlePlaybackFailure(error,token);});}syncPlayerControls(video);onRestored();};const onSeeked=()=>{if(restored)resume();};const seekAndResume=()=>{if(restored||!valid()||video.readyState<1)return;const duration=Number(video.duration);const bounded=Number.isFinite(duration)&&duration>0?Math.min(target,Math.max(0,duration-.25)):target;if(bounded<=.25){restored=true;resume();return;}let seekable=false;try{for(let i=0;i<video.seekable.length;i++){if(bounded>=video.seekable.start(i)-.5&&bounded<=video.seekable.end(i)+.5){seekable=true;break;}}}catch{}if(!seekable)return;restored=true;video.addEventListener('seeked',onSeeked);try{video.currentTime=bounded;if(!video.seeking&&Math.abs(video.currentTime-bounded)<=.5)resume();}catch{restored=false;video.removeEventListener('seeked',onSeeked);}};if(snapshot){video.muted=Boolean(snapshot.muted);video.volume=Number.isFinite(snapshot.volume)?snapshot.volume:1;}video.playbackRate=playbackPreferences.playbackRate;for(const event of events)video.addEventListener(event,seekAndResume);seekAndResume();if(target>.25){restoreTimer=window.setTimeout(()=>{if(restored||!valid()||video.readyState<1)return;/* A few Android/WebView HLS proxies never publish a seekable range even though decoded frames are ready. Do not turn that valid stream into a false source failure: attempt the saved position and release the startup gate. */const duration=Number(video.duration);const bounded=Number.isFinite(duration)&&duration>0?Math.min(target,Math.max(0,duration-.25)):target;try{video.currentTime=bounded;}catch{}restored=true;resume();},5000);}}
function renderWithPlayback(snapshot,forcePlay=false){state.pendingPlayback={snapshot,forcePlay};render();}
function playSource(index){const source=state.sources[Number(index)];if(!source)return;const snapshot=playbackSnapshot();const previousSource=state.currentSource;const selectedTrackId=activeSubtitle()?.id;state.currentSource=source;state.playbackError=null;state.subtitles=mergeSubtitleTracks(source.__subtitleTracks||[],state.providerSubtitles);const sameSource=previousSource&&subtitleSourceIdentity(previousSource)===subtitleSourceIdentity(source);const preserved=sameSource&&selectedTrackId&&subtitleLanguages().find(track=>track.id===selectedTrackId&&track.matchScope==='source');state.selectedLanguage=preserved?.id||'off';activeSubtitleReady=false;subtitleLoadErrorId='';addPending(state.modal);rememberPlaybackContext();state.pendingPlayback={snapshot,forcePlay:snapshot?!snapshot.paused:true};state.page='watch';render();document.documentElement.scrollTop=0;document.body.scrollTop=0;requestAnimationFrame(()=>requestAnimationFrame(()=>{document.documentElement.scrollTop=0;document.body.scrollTop=0;}));}
function selectPlaybackSource(index){const source=state.sources[Number(index)];if(!source)return;manualSourceSelectionPending=true;const routeLanguages=sourceLanguages(source);if(routeLanguages.length===1){savePlaybackPreferences({audioLanguage:routeLanguages[0]});source.audioLanguageStatus=`Requested ${routeLanguages[0]} from this server; HLS exposes no independent audio-track verification.`;}const video=document.querySelector('.watch-frame video');if(!video){playSource(index);return;}if(source===state.currentSource&&!state.pendingSource){rememberSourcePreference(source,{manual:true});manualSourceSelectionPending=false;if(playerSettingsPage==='audio'||playerSettingsPage==='server')renderSettingsPage(playerSettingsPage);playerMenuPortal.close();revealPlayerControls();return;}const snapshot=playbackSnapshot()||{time:0,paused:false,muted:video.muted,volume:video.volume,rate:video.playbackRate};state.handoffPlaybackSnapshot={...snapshot};state.handoffPlaybackKey=playbackPositionKey();const previousSource=state.currentSource;const selectedTrackId=activeSubtitle()?.id;clearSubtitleAttachment(video);state.pendingSource=source;state.playbackError=null;state.subtitles=mergeSubtitleTracks(source.__subtitleTracks||[],state.providerSubtitles);const sameSource=previousSource&&subtitleSourceIdentity(previousSource)===subtitleSourceIdentity(source);const nextTrack=sameSource&&selectedTrackId&&subtitleLanguages().find(track=>track.id===selectedTrackId&&track.matchScope==='source');state.selectedLanguage=nextTrack?.id||'off';video.dataset.streamUrl=playbackSourceUrl(source);video.dataset.streamProvider=String(source.provider||source.server||source.routeName||'');video.removeAttribute('data-stream-error');video.classList.remove('stream-error');playerMenuPortal.close();document.querySelectorAll('.player-menu.open').forEach(menu=>menu.classList.remove('open'));state.pendingPlayback={snapshot,forcePlay:!snapshot.paused};playbackDiagnostics.record('server-switch-start',{provider:source.provider||source.server||'unknown',url:playbackSourceUrl(source),position:Math.round(snapshot.time||0)});mountStream();}
function cancelPlayerRecovery(){playbackLoadGuard.cancel();clearTimeout(playerBufferingTimer);playbackMediaEvents?.abort();playbackMediaEvents=null;if(hlsInstance){hlsInstance.destroy();hlsInstance=null;}const video=document.querySelector('.watch-frame video');video?.pause();state.pendingSource=null;state.pendingPlayback=null;state.playbackError=null;state.playbackStatus='idle';state.page='detail';render();}
function retryPlaybackSource(){state.sourceRecoveryAttempts.delete(playbackPositionKey());for(const source of state.sources)streamHealthMonitor.clear(source);state.sourceFailures.delete(sourceKey(state.currentSource));if(!state.currentSource){void scanServers(true);return;}state.playbackError=null;state.playbackStatus='retrying';const video=document.querySelector('.watch-frame video');state.pendingPlayback={snapshot:playbackSnapshot()||{time:0,paused:false,muted:video?.muted,volume:video?.volume,rate:video?.playbackRate},forcePlay:true};if(video){video.dataset.streamUrl=playbackSourceUrl(state.currentSource);video.dataset.streamProvider=String(state.currentSource.provider||state.currentSource.server||state.currentSource.routeName||'');mountStream();}else render();}
function featuredImageUrl(item){return String(normalize(item).backdrop||normalize(item).poster||'');}
function preloadFeaturedImage(item){const url=featuredPreloadUrl(item,{android:document.documentElement.classList.contains('is-android')});if(!url||featuredImagePreloads.has(url))return featuredImagePreloads.get(url)||Promise.resolve();const promise=new Promise(resolve=>{const image=new Image();const finish=()=>{Promise.resolve(typeof image.decode==='function'?image.decode():undefined).catch(()=>{}).finally(resolve);};image.onload=finish;image.onerror=resolve;image.src=url;if(image.complete)finish();});featuredImagePreloads.set(url,promise);while(featuredImagePreloads.size>4)featuredImagePreloads.delete(featuredImagePreloads.keys().next().value);return promise;}
function preloadFeaturedAround(index=state.featuredReleaseIndex){const items=state.featuredReleases||[];if(items.length<2)return Promise.resolve();return Promise.all([items[(index+1)%items.length],items[(index-1+items.length)%items.length]].map(preloadFeaturedImage));}
function updateFeaturedCarouselDOM(item,index,{rebuild=false}={}){
 const stage=document.querySelector('[data-featured-carousel]');if(!stage||!item)return;
 const backdrop=featuredImageUrl(item),poster=String(normalize(item).poster||backdrop),title=String(item.title||'');
 stage.style.setProperty('--hero',`url("${backdrop.replace(/["\\]/g,'')}")`);
 stage.style.setProperty('--hero-poster',`url("${poster.replace(/["\\]/g,'')}")`);
 // Keep the Home ambient artwork stable during slide changes. It is a fixed,
 // blurred full-viewport layer; swapping its source here forces a large image
 // decode/raster across the whole screen on mobile for every carousel swipe.
 const heading=stage.querySelector('.stage-copy h1');if(heading)heading.textContent=title;
 const kicker=stage.querySelector('.stage-kicker');if(kicker)kicker.textContent='Latest release';
 const meta=stage.querySelectorAll('.stage-meta span');if(meta[0])meta[0].textContent=featuredMediaLabel(item);if(meta[1])meta[1].textContent=`${item.rating||'—'} rating`;if(meta[2])meta[2].textContent=String(item.year||item.release_date?.slice(0,4)||'');
 const play=stage.querySelector('.stage-play');if(play){play.dataset.open=String(item.id);play.dataset.type=String(item.type||'movie');}
 const add=stage.querySelector('.stage-add');if(add){const saved=shelfHas('watchlist',item.id);add.dataset.shelfToggle=String(item.id);add.dataset.type=String(item.type||'movie');add.classList.toggle('saved',saved);add.setAttribute('aria-label',`${saved?'Remove from':'Add to'} my list`);add.setAttribute('aria-pressed',String(saved));add.textContent=saved?'✓':'+';}
 const status=stage.querySelector('.stage-status');if(status)status.innerHTML=`<span class="signal"></span> Selected · ${esc(title)}`;
 if(rebuild){
  const scenes=state.featuredReleases||[];
  const rail=stage.querySelector('.scene-rail');if(rail)rail.innerHTML=scenes.slice(0,4).map((entry,sceneIndex)=>`<button class="scene-thumb ${String(entry.id)===String(item.id)?'active':''}" data-featured="true" data-open="${esc(entry.id)}" data-type="${esc(entry.type||'movie')}" aria-label="Feature ${esc(entry.title)}"><img loading="lazy" src="${esc(featuredImageUrl(entry))}" alt=""><span class="scene-thumb-copy"><b>${String(sceneIndex+1).padStart(2,'0')}</b><small>${esc(entry.title)}</small></span></button>`).join('');
  updateFeaturedDots(stage.querySelector('.pager-dots'),scenes,index);
 }else{
  stage.querySelectorAll('.scene-thumb').forEach(button=>button.classList.toggle('active',String(button.dataset.open)===String(item.id)));
  updateFeaturedDots(stage.querySelector('.pager-dots'),state.featuredReleases||[],index);
 }
 const copy=stage.querySelector('.stage-copy');if(copy&&!document.documentElement.classList.contains('is-android')&&!matchMedia('(prefers-reduced-motion: reduce)').matches&&copy.animate){copy.getAnimations().forEach(animation=>animation.cancel());copy.animate([{opacity:.72,transform:'translate3d(9px,0,0)'},{opacity:1,transform:'translate3d(0,0,0)'}],{duration:160,easing:'cubic-bezier(.2,.7,.25,1)'});}
 stage.dataset.featuredStateKey=`${(state.featuredReleases||[]).map(entry=>entry.id).join('|')}:${index}`;
}
function syncFeaturedCarouselFromState(){const stage=document.querySelector('[data-featured-carousel]');const items=state.featuredReleases||[];if(!stage||!items.length)return;const index=Math.max(0,Math.min(state.featuredReleaseIndex||0,items.length-1));if(!stage.querySelector('.stage-play')){render();return;}const key=`${items.map(entry=>entry.id).join('|')}:${index}`;if(stage.dataset.featuredStateKey!==key)updateFeaturedCarouselDOM(items[index],index,{rebuild:true});}
function selectFeatured(id){const items=state.featuredReleases||[];const index=items.findIndex(item=>String(item.id)===String(id));if(index<0||index===state.featuredReleaseIndex)return;const item=items[index];state.featuredReleaseIndex=index;updateFeaturedCarouselDOM(item,index);void preloadFeaturedAround(index);}
function stepFeatured(direction){const items=state.featuredReleases||[];if(items.length<2)return;void selectFeatured(items[(state.featuredReleaseIndex+direction+items.length)%items.length].id);}
let featuredPointerStart=null,featuredSwipeUntil=0;
document.addEventListener('pointerdown',event=>{const stage=event.target.closest('[data-featured-carousel]');if(!stage||event.pointerType==='mouse'||event.target.closest('button,a,input,[data-featured-index]'))return;const startedAt=performance.now();featuredPointerStart={stage,id:event.pointerId,x:event.clientX,y:event.clientY,lastX:event.clientX,startedAt,lastAt:startedAt};},{passive:true});
document.addEventListener('pointermove',event=>{const start=featuredPointerStart;if(!start||start.id!==event.pointerId)return;start.lastX=event.clientX;start.lastAt=performance.now();},{passive:true});
document.addEventListener('pointerup',event=>{const start=featuredPointerStart;featuredPointerStart=null;if(!start||start.id!==event.pointerId||!start.stage.isConnected)return;const dx=event.clientX-start.x,dy=event.clientY-start.y,elapsed=Math.max(1,performance.now()-start.startedAt),velocity=Math.abs(dx)/elapsed;const horizontal=Math.abs(dx)>Math.abs(dy)*1.2;const recognized=horizontal&&(Math.abs(dx)>=36||Math.abs(dx)>=14&&velocity>=.45);if(!recognized)return;featuredSwipeUntil=performance.now()+450;stepFeatured(dx<0?1:-1);},{passive:true});
document.addEventListener('pointercancel',()=>{featuredPointerStart=null;},{passive:true});
document.addEventListener('click',event=>{if(performance.now()<featuredSwipeUntil&&event.target.closest('[data-featured-carousel]')){event.preventDefault();event.stopImmediatePropagation();return;}const dot=event.target.closest('[data-featured-index]');if(dot){event.preventDefault();selectFeatured(state.featuredReleases?.[Number(dot.dataset.featuredIndex)]?.id);return;}const arrow=event.target.closest('[data-featured-step]');if(arrow){event.preventDefault();stepFeatured(Number(arrow.dataset.featuredStep)||0);}});
document.addEventListener('click',()=>setTimeout(()=>{if(state.page==='home'){syncFeaturedCarouselFromState();refreshHomeIfStale();}},0),{capture:true});
document.addEventListener('click',event=>{if(!state.catalogueAppending||event.target.closest('[data-see-more]'))return;if(event.target.closest('[data-nav],[data-catalogue],[data-open],[data-library-destination],[data-open-search],[data-back-modal],[data-back-home],[data-close-detail],.detail-nav-links button'))cancelCatalogueAppend();},true);
document.addEventListener('click',event=>{const control=event.target.closest('[data-catalogue]');if(!control)return;event.preventDefault();event.stopImmediatePropagation();openCatalogue(control.dataset.catalogue);},true);
document.addEventListener('click',event=>{const navigation=event.target.closest('[data-nav]');if(navigation){event.preventDefault();event.stopImmediatePropagation();pauseSearch();state.page=navigation.dataset.nav;render();return;}const library=event.target.closest('[data-library-destination]');if(!library)return;event.preventDefault();event.stopImmediatePropagation();pauseSearch();state.page='library';state.libraryMode=library.dataset.libraryDestination==='watched'?'history':'list';state.libraryTab=library.dataset.libraryDestination==='watched'?'pending':'watchlist';render();},true);
function bind(){document.querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>{if(state.page==='search'&&state.searching){state.searchRequest+=1;state.searching=false;}state.page=b.dataset.nav;render()});document.querySelectorAll('[data-catalogue]').forEach(b=>b.onclick=()=>{const mode=b.dataset.catalogue;if(state.page==='search'&&state.searching){state.searchRequest+=1;state.searching=false;}state.page='movies';state.catalogue=mode;state.catalogueVisible=50;openCatalogue(mode)});document.querySelectorAll('[data-library-destination]').forEach(b=>b.onclick=()=>{if(state.page==='search'&&state.searching){state.searchRequest+=1;state.searching=false;}state.page='library';state.libraryMode=b.dataset.libraryDestination==='watched'?'history':'list';state.libraryTab=b.dataset.libraryDestination==='watched'?'pending':'watchlist';render()});document.querySelectorAll('[data-close-modal]').forEach(b=>b.onclick=()=>{state.modal=null;state.sources=[];render()});document.querySelectorAll('[data-shelf-remove]').forEach(b=>b.onclick=e=>{e.stopPropagation();removeShelfItem(b.dataset.shelfBucket,b.dataset.shelfRemove)});document.querySelectorAll('[data-library-tab]').forEach(b=>b.onclick=()=>{state.libraryTab=b.dataset.libraryTab;state.libraryMode=['pending','watched'].includes(state.libraryTab)?'history':'list';render()});document.querySelector('[data-scan-server]')?.addEventListener('click',()=>state.sources.length?playSource(0):scanServers());document.querySelectorAll('[data-back-modal]').forEach(b=>b.onclick=()=>{state.page='home';render()});document.querySelectorAll('[data-play-source]').forEach(b=>b.onclick=()=>playSource(b.dataset.playSource));document.querySelectorAll('[data-menu-toggle]').forEach(b=>b.onclick=e=>{e.stopPropagation();const menu=document.getElementById(b.dataset.menuToggle);if(menu?.classList.contains('open'))playerMenuPortal.close();else playerMenuPortal.open(menu)});document.querySelectorAll('[data-language-choice]').forEach(b=>b.onclick=()=>{const snapshot=playbackSnapshot();state.selectedLanguage=b.dataset.languageChoice;renderWithPlayback(snapshot)});document.querySelector('[data-scroll]')?.addEventListener('click',()=>document.querySelector(`#${document.querySelector('[data-scroll]').dataset.scroll}`)?.scrollIntoView({behavior:'smooth'}));const input=document.querySelector('#search');input?.addEventListener('keydown',e=>{if(e.key==='Enter'&&input.value.trim()){clearTimeout(searchTimer);void search(input.value)}});}
document.addEventListener('click',event=>{if(!event.target.closest('[data-open-search]'))return;cancelCatalogueAppend();if(state.page!=='search'){const resumePending=state.searching;if(resumePending){state.searchRequest+=1;state.searching=false;}state.page='search';render();scheduleSearchRecommendations();if(state.query.trim().length>=2&&(resumePending||state.searchResultsQuery!==state.query.trim())&&!state.searchError)requestAnimationFrame(()=>void search(state.query));}requestAnimationFrame(()=>document.querySelector('#search')?.focus({preventScroll:true}));});
document.addEventListener('click',event=>{const button=event.target.closest('.movie-detail [data-scan-server]');if(!button)return;event.preventDefault();event.stopImmediatePropagation();if(state.sourceBusy)return;if(state.sources.length)playSource(0);else void scanServers(true);},true);
document.addEventListener('timeupdate',event=>{if(event.target.matches?.('.watch-frame video'))persistPlaybackPosition(event.target);},true);
document.addEventListener('pause',event=>{if(event.target.matches?.('.watch-frame video'))persistPlaybackPosition(event.target,true);},true);
document.addEventListener('ended',event=>{if(!event.target.matches?.('.watch-frame video')||!state.modal?.id)return;persistPlaybackPosition(event.target,true);if(state.modal.type==='tv'){const key=playbackPositionKey();state.shelf.watchedEpisodes={...(state.shelf.watchedEpisodes||{}),[key]:Date.now()};state.shelf.episodeProgress={...(state.shelf.episodeProgress||{}),[key]:100};writeShelf();if(state.autoplayNext){const button=document.querySelector('.player-next-episode [data-next-episode]');if(button)advanceNextEpisode(button);else{const target=nextEpisodeTarget();if(target){const fallback=document.createElement('button');fallback.dataset.nextEpisode=String(target.episodeNumber);fallback.dataset.nextSeason=String(target.seasonNumber);advanceNextEpisode(fallback);}}}else offerNextEpisode();}else completePending(state.modal);},true);
document.addEventListener('change',event=>{const toggle=event.target.closest('[data-autoplay-next]');if(!toggle)return;state.autoplayNext=toggle.checked;try{window.localStorage.setItem('spicexl:autoplay-next-v1',String(state.autoplayNext))}catch{};});
document.addEventListener('input',event=>{const input=event.target.closest('[data-episode-search]');if(!input)return;const section=input.closest('[data-episode-browser]');if(!section)return;const query=input.value.trim().toLocaleLowerCase();const clear=section.querySelector('[data-episode-search-clear]');if(clear)clear.hidden=!input.value;let visible=0;section.querySelectorAll('[data-episode-choice]').forEach(row=>{const show=episodeMatchesQuery({name:row.querySelector('.episode-copy b')?.textContent,overview:row.querySelector('.episode-copy em')?.textContent},row.dataset.episodeChoice,query);row.hidden=!show;if(show)visible+=1;});const empty=section.querySelector('[data-episode-empty]');if(empty)empty.hidden=visible>0;});
document.addEventListener('click',event=>{const clear=event.target.closest('[data-episode-search-clear]');if(clear){const input=clear.closest('[data-episode-browser]')?.querySelector('[data-episode-search]');if(input){input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();}return;}const view=event.target.closest('[data-episode-view-choice]');if(view){const section=view.closest('[data-episode-browser]');if(!section)return;section.dataset.episodeView=view.dataset.episodeViewChoice;section.querySelectorAll('[data-episode-view-choice]').forEach(button=>button.setAttribute('aria-pressed',String(button===view)));try{localStorage.setItem('spicexl:episode-view-v1',view.dataset.episodeViewChoice)}catch{}return;}const step=event.target.closest('[data-episode-step]');if(step){const direction=Number(step.dataset.episodeStep),season=activeTvSeason(state.modal);const next=adjacentEpisode(tvSeasons(state.modal),Number(season?.season_number??season?.number),Number(state.selectedEpisode)||1,direction);if(next)chooseEpisode(next.seasonNumber,next.episodeNumber);}});
document.addEventListener('click',event=>{const row=event.target.closest('[data-episode-choice]');if(!row||state.modal?.type!=='tv')return;chooseEpisode(Number(row.dataset.episodeSeasonNumber??state.selectedSeason),Number(row.dataset.episodeChoice));});
document.addEventListener('change',event=>{const select=event.target.closest('[data-episode-season]');if(!select||state.modal?.type!=='tv')return;const season=tvSeasons(state.modal).find(entry=>Number(entry.season_number??entry.number)===Number(select.value));if(!season)return;state.selectedSeason=Number(season.season_number??season.number);state.selectedEpisode=1;state.currentSource=null;clearNextEpisodePrompt();if(state.page==='detail')render();else{refreshEpisodeBrowser();void scanServers(true);}void loadSeasonEpisodes(state.selectedSeason,{renderLifecycle:false}).then(refreshEpisodeBrowser);});
document.addEventListener('change',event=>{const select=event.target.closest('[data-episode-select]');if(!select||state.modal?.type!=='tv')return;chooseEpisode(Number(state.selectedSeason),Number(select.value));});
window.addEventListener('pagehide',()=>persistPlaybackPosition(document.querySelector('.watch-frame video'),true));
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')persistPlaybackPosition(document.querySelector('.watch-frame video'),true);});
document.addEventListener('pointerdown',event=>{if(event.target.closest('.search-page-field [data-search-clear]'))event.preventDefault();},true);
document.addEventListener('click',event=>{const remove=event.target.closest('[data-remove-recent-search]');if(remove){state.recentSearches=removeRecentSearch(window.localStorage,remove.dataset.removeRecentSearch);render();return;}const recent=event.target.closest('[data-recent-search]');if(recent){void search(recent.dataset.recentSearch);return;}if(event.target.closest('[data-clear-recent-searches]')){if(!window.confirm('Clear all recent searches?'))return;state.recentSearches=[];try{window.localStorage.removeItem('spicexl:recent-searches-v1')}catch{}render();return;}if(event.target.closest('[data-search-clear]')){clearTimeout(searchTimer);searchController?.abort();searchController=null;state.searchRequest+=1;state.query='';state.results=[];state.searchResultsQuery='';state.searching=false;state.searchError=null;state.searchPage=1;state.searchTotalPages=1;const input=app.querySelector('#search');if(input){input.value='';input.setSelectionRange(0,0);}render();return;}if(event.target.closest('[data-search-retry]')){void search(state.query);return;}if(event.target.closest('[data-search-more]'))void loadMoreSearchResults();});
document.addEventListener('click',event=>{const chip=event.target.closest('[data-genre-toggle]');if(!chip)return;const genre=normalizeGenre(chip.dataset.genreToggle);const selected=new Set(state.favoriteGenres);if(selected.has(genre))selected.delete(genre);else selected.add(genre);state.favoriteGenres=writeFavoriteGenres(window.localStorage,[...selected]);render();});
document.addEventListener('click',event=>{const page=event.target.closest('[data-setting-page]');if(page){event.preventDefault();event.stopImmediatePropagation();renderSettingsPage(page.dataset.settingPage);return;}if(event.target.closest('[data-settings-back]')){event.preventDefault();event.stopImmediatePropagation();renderSettingsPage('main');return;}const pref=event.target.closest('[data-subtitle-choice]');if(pref){event.preventDefault();event.stopImmediatePropagation();const key=pref.dataset.subtitleChoice,value=pref.dataset.value;const normalized=key==='subtitle-outline'?{outline:value!=='false'}:key==='subtitle-weight'?{weight:value}:{[{'subtitle-size':'size','subtitle-position':'position','subtitle-color':'color','subtitle-background':'background'}[key]]:value};updateSubtitlePreference(Object.keys(normalized)[0],Object.values(normalized)[0]);renderSettingsPage('appearance');return;}const aspect=event.target.closest('[data-aspect-choice]');if(aspect){event.preventDefault();event.stopImmediatePropagation();savePlaybackPreferences({aspectRatio:aspect.dataset.aspectChoice});applyAspectRatio();renderSettingsPage('aspect');return;}const autoplay=event.target.closest('[data-autoplay-setting]');if(autoplay&&state.modal?.type==='tv'){event.preventDefault();event.stopImmediatePropagation();state.autoplayNext=!state.autoplayNext;try{window.localStorage.setItem('spicexl:autoplay-next-v1',String(state.autoplayNext));}catch{}renderSettingsPage('main');return;}const probe=event.target.closest('[data-provider-probe]');if(probe){event.preventDefault();event.stopImmediatePropagation();if(state.sourceBusy)return;playerMenuPortal.close();const resumePlayback=state.page==='watch'&&!state.currentSource;void scanServers(resumePlayback,null,probe.dataset.provider);return;}const source=event.target.closest('[data-server-select]');if(source){event.preventDefault();event.stopImmediatePropagation();selectPlaybackSource(source.dataset.serverSelect);revealPlayerControls();return;}const quality=event.target.closest('[data-quality-level]');if(quality){event.preventDefault();event.stopImmediatePropagation();const level=Number(quality.dataset.qualityLevel);if(!hlsInstance||!Number.isInteger(level)||level < -1||level>=hlsInstance.levels.length)return;state.requestedQualityLevel=level;hlsInstance.currentLevel=level;refreshQualityOptions();savePlaybackPreferences({qualityHeight:level<0?0:Number(hlsInstance.levels[level]?.height)||0});renderSettingsPage('quality');const status=document.querySelector('[data-quality-status]');if(status)status.textContent=level<0?'Adaptive quality selected.':`Switching to ${Number(hlsInstance.levels[level]?.height)||'source'}p…`;revealPlayerControls();return;}const choice=event.target.closest('[data-language-choice]');if(!choice)return;event.preventDefault();event.stopImmediatePropagation();void applySubtitle(choice.dataset.languageChoice).then(()=>renderSettingsPage('subtitles'));},true);
document.addEventListener('click',event=>{const close=event.target.closest('[data-menu-close]');if(close){event.preventDefault();event.stopImmediatePropagation();playerMenuPortal.close();revealPlayerControls();return;}const fullscreen=event.target.closest('[data-player-fullscreen]');if(fullscreen){event.preventDefault();event.stopImmediatePropagation();void togglePlayerFullscreen();return;}const skip=event.target.closest('[data-player-skip]');if(skip){event.preventDefault();event.stopImmediatePropagation();const video=document.querySelector('.watch-frame video');if(video){const target=Math.max(0,Math.min(Number.isFinite(video.duration)?Math.max(0,video.duration-.05):Infinity,video.currentTime+Number(skip.dataset.playerSkip||0)));playerUserSeekUntil=Date.now()+4000;try{video.currentTime=target;}catch{}revealPlayerControls();}return;}const toggle=event.target.closest('[data-player-toggle]');if(toggle){event.preventDefault();event.stopImmediatePropagation();const video=document.querySelector('.watch-frame video');if(video){if(video.paused)video.play().catch(error=>{if(error?.name!=='NotAllowedError')handlePlaybackFailure(error);});else video.pause();revealPlayerControls();}return;}const mute=event.target.closest('[data-player-mute]');if(mute){event.preventDefault();event.stopImmediatePropagation();const video=document.querySelector('.watch-frame video');if(video){video.muted=!video.muted;syncPlayerControls(video);revealPlayerControls();}return;}const rate=event.target.closest('[data-player-rate]');if(rate){event.preventDefault();event.stopImmediatePropagation();const video=document.querySelector('.watch-frame video');if(video){video.playbackRate=Number(rate.dataset.playerRate)||1;selectedPlayerRate=video.playbackRate;savePlaybackPreferences({playbackRate:selectedPlayerRate});renderSettingsPage('speed');revealPlayerControls();}}},true);
document.addEventListener('input',event=>{if(!event.target.matches('[data-player-seek]'))return;const seek=event.target;const video=document.querySelector('.watch-frame video');if(video&&Number.isFinite(video.duration)){const preview=video.duration*Number(seek.value)/1000;seek.dataset.pendingTime=String(preview);document.querySelectorAll('[data-player-current]').forEach(label=>label.textContent=playerTime(preview));}revealPlayerControls();});
document.addEventListener('input',event=>{const input=event.target.closest('[data-subtitle-opacity]');if(!input)return;const opacity=Number(input.value)/100;updateSubtitlePreference('opacity',opacity);const label=document.querySelector('[data-opacity-label]');if(label)label.textContent=`${input.value}%`;});
document.addEventListener('input',event=>{const input=event.target.closest('[data-subtitle-delay]');if(!input)return;const delay=Math.max(-10000,Math.min(10000,Math.round(Number(input.value)/250)*250));saveActiveSubtitleDelay(delay);applySubtitleTiming();const label=document.querySelector('[data-subtitle-delay-label]');if(label)label.textContent=formatSubtitleDelay(delay);const row=document.querySelector('[data-setting-page="sync"] .player-setting-value');if(row)row.firstChild.textContent=formatSubtitleDelay(delay);});
document.addEventListener('click',event=>{const reset=event.target.closest('[data-subtitle-delay-reset]');if(reset){event.preventDefault();event.stopImmediatePropagation();saveActiveSubtitleDelay(0);applySubtitleTiming();renderSettingsPage('sync');return;}const choice=event.target.closest('[data-audio-track]');if(!choice)return;event.preventDefault();event.stopImmediatePropagation();const index=Number(choice.dataset.audioTrack);const track=hlsInstance?.audioTracks?.[index];if(!track)return;audioTrackManuallySelected=true;hlsInstance.audioTrack=index;const language=detectedAudioLanguage(track);if(language)savePlaybackPreferences({audioLanguage:language});if(state.currentSource)state.currentSource.audioLanguageStatus=`Selected rendition metadata: ${language||track.name||'language unknown'} · audible content not independently verified`;playbackDiagnostics.record('audio-rendition-manual-selection',{contentId:String(state.modal?.id||''),server:String(state.currentSource?.server||state.currentSource?.provider||'unknown'),index,language});renderSettingsPage('audio');revealPlayerControls();},true);
document.addEventListener('change',event=>{if(!event.target.matches('[data-player-seek]'))return;const seek=event.target;const video=document.querySelector('.watch-frame video');const target=Number(seek.dataset.pendingTime);delete seek.dataset.pendingTime;if(video&&Number.isFinite(target)&&Number.isFinite(video.duration)){playerUserSeekUntil=Date.now()+4000;try{video.currentTime=Math.max(0,Math.min(Math.max(0,video.duration-.05),target));}catch{}syncPlayerControls(video);}revealPlayerControls();});
document.addEventListener('click',event=>{const button=event.target.closest('[data-menu-toggle]');if(!button)return;event.preventDefault();event.stopImmediatePropagation();const menu=document.getElementById(button.dataset.menuToggle);if(menu?.classList.contains('open')){playerMenuPortal.close();revealPlayerControls();return;}if(menu?.id==='settings-menu')renderSettingsPage('main');playerMenuPortal.open(menu);clearTimeout(playerControlsTimer);document.querySelector('.video-shell')?.classList.add('controls-visible');},true);
document.addEventListener('click',event=>{if(!document.querySelector('.player-menu.open')||event.target.closest('.player-menu,[data-menu-toggle]'))return;playerMenuPortal.close();revealPlayerControls();},true);
document.addEventListener('click',event=>{const retry=event.target.closest('[data-player-retry]');if(!retry)return;event.preventDefault();event.stopImmediatePropagation();retryPlaybackSource();},true);
document.addEventListener('click',event=>{const cancel=event.target.closest('[data-player-cancel]');if(!cancel)return;event.preventDefault();event.stopImmediatePropagation();cancelPlayerRecovery();},true);
document.addEventListener('click',event=>{const link=event.target.closest('.detail-nav-links button');if(!link||link.classList.contains('active'))return;const label=link.textContent.trim().toLowerCase();state.page=label==='home'?'home':label==='library'?'library':'movies';resetSearch();render();});
function updateCatalogueMoreButton(mode){const button=document.querySelector('[data-see-more]');if(!button)return;const loaded=displayCatalogueItems(mode).filter(hasArtwork).length;const canContinue=loaded>state.catalogueVisible||state.discoveryHasMore[mode]&&loaded>0;if(!canContinue){button.remove();return;}const busy=state.catalogueAppending&&state.catalogueAppendingMode===mode;button.disabled=Boolean(busy);button.classList.toggle('is-loading',Boolean(busy));if(busy)button.setAttribute('aria-busy','true');else button.removeAttribute('aria-busy');button.textContent='Show More';}
async function loadMoreCatalogue(){const mode=state.catalogue;if(state.catalogueAppending&&state.catalogueAppendingMode===mode||!state.catalogueInitialized[mode]&&state.catalogueHydrating)return;const request=catalogueRequest;const grid=document.querySelector('.catalogue-grid');const currentlyLoaded=displayCatalogueItems(mode).filter(hasArtwork).length;const{start,target}=catalogueBatchRange(currentlyLoaded,state.catalogueVisible,KIDS_INITIAL_COUNT);state.catalogueAppending=true;state.catalogueAppendingMode=mode;const button=document.querySelector('[data-see-more]');if(button){button.disabled=true;button.classList.add('is-loading');button.setAttribute('aria-busy','true');button.textContent='Show More';}try{let available=displayCatalogueItems(mode).filter(hasArtwork);const missing=Math.max(0,target-available.length);if(missing&&state.discoveryHasMore[mode]){if(mode==='kids')await loadMoreKidsCollection({renderLifecycle:false,target:state.kids.length+missing});else await loadDiscoveryBatch(mode,missing,{renderLifecycle:false});}if(request!==catalogueRequest||state.page!=='movies'||state.catalogue!==mode)return;available=displayCatalogueItems(mode).filter(hasArtwork);const exhausted=!state.discoveryHasMore[mode];if(available.length>=target||exhausted){const visibleKeys=new Set([...(grid?.querySelectorAll('.card[data-card-key]')||[])].map(node=>node.dataset.cardKey));const batch=catalogueAppendCandidates(available,visibleKeys,Math.max(0,target-start));const end=Math.min(target,start+batch.length);if(batch.length&&grid?.isConnected)grid.insertAdjacentHTML('beforeend',batch.map((item,index)=>card(item,start+index)).join(''));state.catalogueVisible=end;state.catalogueVisibleByMode[mode]=end;if(batch.length&&!grid?.isConnected)render();else updateCatalogueMoreButton(mode);}else updateCatalogueMoreButton(mode);}catch(error){if(request===catalogueRequest)toast(serviceMessage(error));}finally{if(request===catalogueRequest&&state.page==='movies'&&state.catalogue===mode&&state.catalogueAppendingMode===mode){state.catalogueAppending=false;state.catalogueAppendingMode=null;updateCatalogueMoreButton(mode);}}}
document.addEventListener('click',event=>{if(!event.target.closest('[data-see-more]'))return;loadMoreCatalogue();});
document.addEventListener('fullscreenchange',()=>{
 const inPlayer=document.fullscreenElement===document.querySelector('.watch-frame');
 document.documentElement.classList.toggle('player-fullscreen',inPlayer);
 if(inPlayer){playerFullscreenIntent=true;void setPlaybackOrientation('landscape');revealPlayerControls();}
 else if(!document.documentElement.classList.contains('player-fullscreen-fallback')){playerFullscreenIntent=false;void setPlaybackOrientation('portrait');clearTimeout(playerControlsTimer);}
});
window.addEventListener('spicexlback',event=>{
 if(playerFullscreenActive()||playerFullscreenIntent){event.preventDefault?.();event.stopImmediatePropagation();void exitPlayerFullscreen();return;}
 if(state.page==='watch'){state.page='detail';render();return;}
 if(state.page==='detail')leaveDetail();
});
window.addEventListener('pageshow',()=>{if(!app.firstElementChild||!app.querySelector('main'))render();if(!document.fullscreenElement)void setPlaybackOrientation('portrait');refreshHomeIfStale();if(state.page==='home')warmCatalogueViewCache();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!document.fullscreenElement)void setPlaybackOrientation('portrait');refreshHomeIfStale();if(document.visibilityState==='visible'&&state.page==='home')warmCatalogueViewCache();});
setInterval(refreshHomeIfStale,60_000);
document.addEventListener('canplay',event=>{if(event.target.matches?.('.watch-frame video')&&state.currentSource)streamHealthMonitor.reportSuccess(state.currentSource);},true);
document.addEventListener('click',event=>{if(state.page==='watch'&&event.target.closest('[data-nav],[data-library-destination],[data-back-modal],[data-back-home],[data-close-modal]'))persistPlaybackPosition(document.querySelector('.watch-frame video'),true);},true);
document.addEventListener('click',event=>{const resume=event.target.closest('[data-resume-open]');if(!resume)return;resumeTitle(resume.dataset.resumeOpen,resume.dataset.type);});
document.addEventListener('click',event=>{
 const control=event.target.closest('[data-close-modal]');
 if(!control)return;
 // The backdrop carries the same data attribute for outside-tap dismissal,
 // but a tap anywhere inside the dialog must never be mistaken for a close.
 if(control.classList.contains('modal-layer')&&event.target.closest('.modal'))return;
 event.preventDefault();
 event.stopImmediatePropagation();
 state.modal=null;
 state.sources=[];
 state.sourceFailures.clear();
 state.sourceRecoveryAttempts.clear();
 state.sourceBusy=false;
 render();
},true);
document.addEventListener('click',event=>{const control=event.target.closest('[data-shelf-toggle]');if(!control)return;event.preventDefault();event.stopPropagation();toggleWatchlist(control.dataset.shelfToggle,control.dataset.type);});
window.addEventListener('scroll',()=>{scheduleAdaptivePosterPrefetch();if(state.page==='movies'){clearTimeout(catalogueScrollIdleTimer);catalogueScrollIdleTimer=setTimeout(()=>{catalogueScrollIdleTimer=null;if(catalogueRenderPending){catalogueRenderPending=false;renderCatalogueWhenIdle();}},180)}if(scrollPositionFrame)return;scrollPositionFrame=requestAnimationFrame(()=>{scrollPositionFrame=0;if(activeViewKey)state.scrollPositions[activeViewKey]=window.scrollY;});},{passive:true});
document.addEventListener('click',event=>{if(!event.target.closest('[data-nav="home"],[data-back-home],[data-back-modal],[data-close-detail]'))return;if(state.page!=='search'&&state.returnPage!=='search')resetSearch();},true);
 let pendingDetailTap=null;
document.addEventListener('pointerdown',event=>{
 const control=event.target.closest('[data-open]');
  if(!control||state.page==='watch')return;
  pendingDetailTap={control,pointerId:event.pointerId,x:event.clientX,y:event.clientY,moved:false};
},{capture:true,passive:true});
 document.addEventListener('pointermove',event=>{
  const candidate=pendingDetailTap;
  if(!candidate||candidate.pointerId!==event.pointerId||candidate.moved)return;
  if(Math.hypot(event.clientX-candidate.x,event.clientY-candidate.y)>8)candidate.moved=true;
 },{capture:true,passive:true});
 document.addEventListener('pointercancel',event=>{if(pendingDetailTap?.pointerId===event.pointerId)pendingDetailTap=null;},{capture:true,passive:true});
document.addEventListener('click',event=>{
 const control=event.target.closest('[data-open]');
 if(!control||state.page==='watch')return;
  const tap=pendingDetailTap;
  pendingDetailTap=null;
  if(tap?.control===control&&tap.moved)return;
 if(state.detailOriginControl!==control)detailOriginForControl(control);
 event.preventDefault();
 event.stopImmediatePropagation();
 void openDetail(control.dataset.open,control.dataset.type);
},{capture:true});
document.addEventListener('pointerdown',noteForegroundInput,{capture:true,passive:true});
document.addEventListener('keydown',noteForegroundInput,{capture:true,passive:true});
// Android WebView can delay or omit the synthetic click after a touch while
// the page is busy painting a large catalogue. Route primary navigation from
// the completed touch gesture itself so the existing click handlers remain the
// single source of truth, but the destination starts opening immediately.
document.addEventListener('pointerdown',event=>{
 const control=event.target.closest?.('[data-open-search],[data-nav],[data-catalogue],[data-library-destination]');
 if(!control||event.pointerType==='mouse'||control.disabled)return;
 control.classList.add('is-pressing');
},{capture:true,passive:true});
document.addEventListener('pointerup',event=>{
 const control=event.target.closest?.('[data-open-search],[data-nav],[data-catalogue],[data-library-destination]');
 if(!control||event.pointerType==='mouse'||control.disabled)return;
 control.classList.remove('is-pressing');
 event.preventDefault();
 event.stopImmediatePropagation();
 // Dispatch through the existing delegated click flow immediately. Preventing
 // the native follow-up click avoids duplicate navigation on WebView.
 control.click();
},{capture:true,passive:false});
document.addEventListener('pointercancel',event=>{
 event.target.closest?.('[data-open-search],[data-nav],[data-catalogue],[data-library-destination]')?.classList.remove('is-pressing');
},{capture:true,passive:true});
let activeRailTouch=null;
document.addEventListener('pointerdown',event=>{if(event.pointerType==='mouse')return;const rail=event.target.closest('.rail');if(!rail)return;activeRailTouch={rail,x:event.clientX,y:event.clientY,moved:false};},{passive:true});
document.addEventListener('pointermove',event=>{const gesture=activeRailTouch;if(!gesture||gesture.moved)return;if(Math.abs(event.clientX-gesture.x)>8||Math.abs(event.clientY-gesture.y)>8){gesture.moved=true;gesture.rail.classList.add('is-scrolling');}},{passive:true});
function finishRailTouch(){if(!activeRailTouch)return;const {rail}=activeRailTouch;activeRailTouch=null;rail.classList.remove('is-scrolling');}
document.addEventListener('pointerup',finishRailTouch,{passive:true});
document.addEventListener('pointercancel',finishRailTouch,{passive:true});
// Android WebView can occasionally omit the synthetic click after a touch on
// a fixed/animated header control. Route the completed pointer gesture through
// the same click handlers so Close/Back never appears visually dead.
document.addEventListener('pointerup',event=>{const control=event.target.closest('[data-back-home],[data-back-modal],[data-close-modal],[data-close-detail]');
 if(!control)return;
 // Do not resolve the modal backdrop from a child inside the dialog. Android
 // WebView may deliver the completed pointer to the child rather than the X.
 if(control.classList.contains('modal-layer')&&event.target.closest('.modal'))return;
 event.preventDefault();
 event.stopImmediatePropagation();
 // Modal controls are rendered dynamically and Android WebView can drop the
 // follow-up click after a touch. Close the title signal directly on pointer
 // release instead of depending on that synthetic click.
 if(control.matches('[data-close-modal]')){
  state.modal=null;
  state.sources=[];
  state.sourceFailures.clear();
  state.sourceRecoveryAttempts.clear();
  state.sourceBusy=false;
  render();
  return;
 }
 if(control.matches('[data-back-home],[data-close-detail]')){
  // Do not depend on WebView's follow-up click for the title-detail close.
  // The detail page is rendered with a live backdrop layer, and Android can
  // lose the synthetic click when that layer is touched near the edge.
  state.detailCloseAt=performance.now();
  // The WebView may dispatch a follow-up click after leaveDetail() has
  // replaced the DOM. Without this guard, that click is retargeted to the
  // control underneath the old X coordinate (the History button in the
  // recording), causing an unintended second navigation.
  suppressPostDetailClickUntil=performance.now()+900;
  triggerDetailCloseGlitch(control);
  return;
 }
 control.click();
},true);
document.addEventListener('click',event=>{const control=event.target.closest('[data-back-home],[data-close-detail]');if(!control)return;event.preventDefault();event.stopImmediatePropagation();if(performance.now()-state.detailCloseAt<1000){state.detailCloseAt=0;return;}leaveDetail();},true);
document.addEventListener('click',event=>{
  const close=event.target.closest('[data-back-modal]');
  if(!close)return;
  event.preventDefault();
  event.stopImmediatePropagation();
  // Never replace the element that owns fullscreen while it is still active.
  // Android WebView can retain the detached fullscreen surface and orientation,
  // which makes the detail page look frozen in landscape after Close.
  const finish=async()=>{
    // Exit fullscreen through the same serialized transition used by the
    // fullscreen button. The player remains mounted until the orientation and
    // fullscreen surface have both settled, preventing a frozen landscape view.
    await exitPlayerFullscreen();
    state.page='detail';
    render();
  };
  void finish();
},true);
document.addEventListener('click',event=>{const choice=event.target.closest('[data-next-episode]');if(!choice||state.modal?.type!=='tv')return;if(choice.closest('.player-next-episode')){advanceNextEpisode(choice);return;}chooseEpisode(Number(choice.dataset.nextSeason??state.selectedSeason),Number(choice.dataset.nextEpisode));});
document.addEventListener('click',event=>{const choice=event.target.closest('[data-season-button]');if(!choice||state.modal?.type!=='tv')return;const season=tvSeasons(state.modal).find(entry=>Number(entry.season_number??entry.number)===Number(choice.dataset.seasonButton));if(!season)return;state.selectedSeason=Number(season.season_number??season.number);state.selectedEpisode=1;state.currentSource=null;render();void loadSeasonEpisodes(state.selectedSeason);});
document.addEventListener('change',event=>{const select=event.target.closest('[data-season-choice]');if(!select||state.modal?.type!=='tv')return;const season=tvSeasons(state.modal).find(entry=>Number(entry.season_number??entry.number)===Number(select.value));if(!season)return;state.selectedSeason=Number(season.season_number??season.number);state.selectedEpisode=1;state.currentSource=null;scanServers(true);});
document.addEventListener('input',event=>{const input=event.target.closest('#search');if(!input)return;const query=input.value;const searchable=query.trim();const enteringSearch=state.page!=='search';clearTimeout(searchTimer);if(searchable!==state.query.trim()){searchController?.abort();searchController=null;state.searchRequest+=1;state.searchError=null;}state.query=query;if(enteringSearch){state.page='search';render();}if(!searchable){searchController?.abort();searchController=null;state.searchRequest+=1;state.results=[];state.searchResultsQuery='';state.searching=false;state.searchError=null;state.searchPage=1;state.searchTotalPages=1;render();return;}if(searchable.length<2){state.searching=false;state.searchError=null;render();return;}state.searching=true;state.searchError=null;render();const requestId=state.searchRequest;searchTimer=setTimeout(()=>void search(query,{requestId}),300);});
let catalogueResizeTimer;
window.addEventListener('resize',()=>{if(state.page!=='movies')return;clearTimeout(catalogueResizeTimer);catalogueResizeTimer=setTimeout(render,120);},{passive:true});

document.addEventListener('click',event=>{const choice=event.target.closest('[data-quality-source]');if(!choice)return;event.preventDefault();event.stopImmediatePropagation();selectPlaybackSource(choice.dataset.qualitySource);revealPlayerControls();},true);
function qualityOptionsMarkup(){
  const levels=hlsInstance?.levels||[];
  const routesByHeight=new Map();state.sources.forEach((source,index)=>{const height=sourceQualityHeight(source);if(!height||!source.url)return;const prior=routesByHeight.get(height);if(!prior||source===state.currentSource||prior.source!==state.currentSource&&Number(source.score||0)>Number(prior.source.score||0))routesByHeight.set(height,{source,index,height});});const sourceOptions=routesByHeight.size>1?[...routesByHeight.values()].sort((a,b)=>b.height-a.height).map(({source,index,height})=>`<button type="button" data-quality-source="${index}" class="player-option ${source===state.currentSource?'selected':''}" aria-pressed="${source===state.currentSource}"><span><b>${height}p</b><small>${esc(sourceDisplayName(source))} · separate playback source</small></span>${source===state.currentSource?'<span>✓</span>':''}</button>`).join(''):'';
  if(levels.length>1){const options=levels.map((level,index)=>{const height=Number(level.height)||0;const bitrate=Number(level.bitrate)||0;const rate=bitrate>=1_000_000?`${(bitrate/1_000_000).toFixed(1)} Mbps`:bitrate?`${Math.round(bitrate/1000)} kbps`:'';const label=[height?`${height}p`:'Adaptive',rate].filter(Boolean).join(' · ');const selected=state.requestedQualityLevel===index;return `<button type="button" data-quality-level="${index}" class="player-option ${selected?'selected':''}" aria-pressed="${selected}"><span><b>${esc(label)}</b><small>Variant in current HLS stream</small></span></button>`;}).join('');return `<div class="player-menu-group">Adaptive variants · current stream</div><button type="button" data-quality-level="-1" class="player-option ${state.requestedQualityLevel<0?'selected':''}" aria-pressed="${state.requestedQualityLevel<0}"><span><b>Auto</b><small>Adaptive selection</small></span></button>${options}${sourceOptions?`<div class="player-menu-group">Other verified source qualities</div>${sourceOptions}`:''}<p class="player-menu-status" data-quality-status aria-live="polite"></p>`;}
  if(sourceOptions)return `<div class="player-menu-group">Available source qualities</div><p class="player-menu-status">Choices below are separately resolved sources. Switching preserves your playback position.</p>${sourceOptions}`;
  if(levels.length===1){const height=Number(levels[0]?.height)||0;return `<div class="player-menu-group">Video quality</div><p class="player-menu-empty">This stream provides one${height?` ${height}p`:''} rendition, and no other source advertises a verified resolution.</p>`;}
  return `<div class="player-menu-group">Video quality</div><p class="player-menu-empty">No selectable quality variants or verified alternate resolutions are available for this source.</p>`;
}
function refreshQualityOptions(){const container=document.querySelector('#quality-options');if(container)container.innerHTML=qualityOptionsMarkup();}
function syncQualityStatus(video=document.querySelector('.watch-frame video')){const status=document.querySelector('[data-quality-status]');const height=Number(video?.videoHeight)||0;if(!status||!height)return;const requested=Number(hlsInstance?.levels?.[state.requestedQualityLevel]?.height)||0;status.textContent=state.requestedQualityLevel<0?`Auto · playing ${height}p`:requested&&requested!==height?`Playing ${height}p · ${requested}p requested`:`Playing ${height}p`;}
const playbackPreferences=readPlayerPreferences(window.localStorage);
function savePlaybackPreferences(patch){const next={...playbackPreferences,...patch,subtitle:{...playbackPreferences.subtitle,...(patch.subtitle||{})}};const saved=writePlayerPreferences(window.localStorage,next);Object.assign(playbackPreferences,saved);return saved;}
const savePlaybackPreferencesOriginal=savePlaybackPreferences;
savePlaybackPreferences=function(patch={}){return savePlaybackPreferencesOriginal(Object.prototype.hasOwnProperty.call(patch,'audioLanguage')?{...patch,audioLanguageExplicit:true}:patch);};
function applyAspectRatio(video=document.querySelector('.watch-frame video')){if(!video)return;const shell=video.closest('.video-shell');const mode=playbackPreferences.aspectRatio||'auto';shell?.setAttribute('data-aspect-ratio',mode);video.style.objectFit=mode==='fill'?'cover':'contain';video.style.transform=mode==='zoom'?'scale(1.2)':'';video.style.aspectRatio=['16:9','4:3','21:9'].includes(mode)?mode.replace(':',' / '):'';video.classList.toggle('player-video-fixed-ratio',['16:9','4:3','21:9'].includes(mode));}
function applySubtitleAppearance(video=document.querySelector('.watch-frame video')){if(!video)return;const prefs=playbackPreferences.subtitle;const sizes={small:'14px',medium:'18px',large:'23px',xlarge:'28px'};const style=video.style;style.setProperty('--cue-size',sizes[prefs.size]||sizes.medium);style.setProperty('--cue-color',prefs.color);style.setProperty('--cue-background',prefs.background==='transparent'?'transparent':prefs.background);style.setProperty('--cue-opacity',String(prefs.opacity));style.setProperty('--cue-weight',prefs.weight==='bold'?'700':'500');style.setProperty('--cue-outline',prefs.outline?'0 1px 2px #000,1px 0 2px #000,-1px 0 2px #000,0 -1px 2px #000':'none');const cueLine={top:10,middle:50,bottom:90}[prefs.position]??90;for(const textTrack of video.textTracks||[]){if(textTrack.mode!=='showing')continue;try{for(const cue of textTrack.cues||[])if('line'in cue)cue.line=cueLine;}catch{}}
}
function updateSubtitlePreference(key,value){const patch={subtitle:{[key]:value}};savePlaybackPreferences(patch);applySubtitleAppearance();const preview=document.querySelector('[data-subtitle-preview]');if(preview){preview.style.fontSize={small:'12px',medium:'15px',large:'19px',xlarge:'23px'}[playbackPreferences.subtitle.size]||'15px';preview.style.color=playbackPreferences.subtitle.color;preview.style.backgroundColor=playbackPreferences.subtitle.background==='transparent'?'transparent':`color-mix(in srgb,${playbackPreferences.subtitle.background} ${Math.round(playbackPreferences.subtitle.opacity*100)}%,transparent)`;preview.style.fontWeight=playbackPreferences.subtitle.weight==='bold'?'700':'500';preview.style.textShadow=playbackPreferences.subtitle.outline?'0 1px 2px #000,1px 0 2px #000,-1px 0 2px #000':'none';preview.dataset.position=playbackPreferences.subtitle.position;}}
let playerSettingsPage='main';
const settingIcon=name=>({server:'<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="8" rx="2"/><rect x="4" y="13" width="16" height="8" rx="2"/><path d="M8 7h.01M8 17h.01M12 7h4M12 17h4"/></svg>',quality:'<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4"/></svg>',speed:'<svg viewBox="0 0 24 24"><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1m-8.6 8.6-2.1-2.1M12 8v4l3 2"/></svg>',audio:'<svg viewBox="0 0 24 24"><path d="M4 10v4h4l5 4V6l-5 4H4zm13-1a5 5 0 0 1 0 6m2-9a9 9 0 0 1 0 12"/></svg>',sync:'<svg viewBox="0 0 24 24"><path d="M4 7h10m4 0h2M4 17h2m4 0h10M14 5v4M8 15v4"/></svg>',subtitles:'<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 10h4m2 0h4M7 14h2m2 0h6"/></svg>',appearance:'<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16M9 4v4m6 2v4m-3 2v4"/></svg>',aspect:'<svg viewBox="0 0 24 24"><path d="M4 8V4h4m8 0h4v4m0 8v4h-4M8 20H4v-4"/></svg>',autoplay:'<svg viewBox="0 0 24 24"><path d="m5 4 14 8-14 8zM19 5v14"/></svg>'}[name]||'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>');
function settingRow(key,label,value,detail=''){return `<button type="button" class="player-setting-row" data-setting-page="${key}"><span class="player-setting-icon">${settingIcon(key)}</span><span class="player-setting-copy"><b>${label}</b>${detail?`<small>${detail}</small>`:''}</span><span class="player-setting-value">${value}<i>›</i></span></button>`;}
function formatSubtitleDelay(value=activeSubtitleDelayMs()){const ms=Number(value)||0;if(ms===0)return '0 ms';return `${ms>0?'+':''}${(ms/1000).toFixed(2).replace(/0+$/,'').replace(/\.$/,'')} s`;}
function subtitleCoverageNote(track){const coverage=track?.cueCoverage;if(coverage?.status==='review')return `Cue coverage differs from runtime (${Math.round(coverage.coverage*100)}%); verify this version.`;if(coverage?.status==='plausible')return 'Cue span is close to runtime; synchronization is not verified.';return '';}
function settingsPageMarkup(page=playerSettingsPage){
 const video=document.querySelector('.watch-frame video');
 const activeHlsLevels=hlsInstance?.levels||[];const currentQuality=activeHlsLevels.length>1?(state.requestedQualityLevel<0?'Auto':`${Number(activeHlsLevels[state.requestedQualityLevel]?.height)||Number(playbackPreferences.qualityHeight)||'Source'}p`):sourceQualityHeight(state.currentSource)?`${sourceQualityHeight(state.currentSource)}p`:'Auto';
 const audioTracks=hlsInstance?.audioTracks||[];const activeAudioIndex=Number(hlsInstance?.audioTrack);const activeAudio=audioTracks[activeAudioIndex]||null;const activeAudioLanguage=activeAudio?(detectedAudioLanguage(activeAudio)||activeAudio.name||`Audio track ${activeAudioIndex+1}`):'Language not exposed';const audioStatus=activeAudio?'Selected stream rendition. Audible language is only shown when the stream exposes track metadata.':state.currentSource?.audioLanguageStatus||'This source exposes no selectable audio language tracks';
 const languageSources=state.sources.map((source,index)=>({source,index,languages:sourceLanguages(source)})).filter(entry=>entry.languages.length);
 const speed=Number(video?.playbackRate)||playbackPreferences.playbackRate||1;
 const subtitle=activeSubtitle()?.label||'Off';
 const aspect=playbackPreferences.aspectRatio==='auto'?'Auto / Original':playbackPreferences.aspectRatio==='fit'?'Fit':playbackPreferences.aspectRatio==='fill'?'Fill · crops':playbackPreferences.aspectRatio==='zoom'?'Zoom · crops':playbackPreferences.aspectRatio;
 const episode=state.modal?.type==='tv';
 const currentIndex=state.sources.indexOf(state.currentSource);
 const sourceMenu=[...state.sources.map((source,index)=>{const current=source===state.currentSource;const pending=source===state.pendingSource;const languages=sourceLanguages(source);const advertised=languages.length?languages.join(', '):'Not advertised';const audioStatus=source.detectedAudioLanguage?`Stream metadata: ${source.detectedAudioLanguage} · not independently verified`:source.audioLanguageStatus||'Actual audio language not exposed by this source';const kind=String(source.playbackKind||playbackMediaKind(source)||'stream').toUpperCase();return `<button type="button" data-server-select="${index}" class="player-option ${current?'selected':''} ${pending?'is-pending':''}" aria-pressed="${current}"><span><b>${esc(sourceDisplayName(source))}</b><small>Advertised language: ${esc(advertised)} · not proof of audio language</small><small>Source rendition: ${esc(sourceRenditionLabel(source))} · ${esc(kind)}</small><small>${esc(audioStatus)}</small></span><em>${current?'Active':pending?'Connecting…':`${source.score||'—'}/100`}</em></button>`}),...state.sourceDiagnostics.map(playbackDiagnosticMarkup)].join('');
 const head=`<div class="player-menu-head"><button type="button" data-settings-back ${page==='main'?'hidden':''} aria-label="Back to playback settings">‹</button><b>${page==='main'?'Playback settings':({quality:'Quality',speed:'Speed',subtitles:'Subtitles',appearance:'Subtitle appearance',sync:'Subtitle sync',audio:'Audio track',aspect:'Aspect ratio'}[page]||'Playback settings')}</b><button type="button" data-menu-close aria-label="Close playback settings">Done</button></div>`;
  if(page==='main'){const activeTrack=activeSubtitle();const subtitleDetail=activeTrack?.matchScope==='title'?'Movie-wide track · match to this server not verified':activeTrack?.matchScope==='provider'?'Provider track · exact source version not verified':'';return `${head}<div class="player-settings-list">${settingRow('server','Playback server',state.pendingSource?`Switching to ${sourceDisplayName(state.pendingSource)}…`:sourceDisplayName(state.currentSource)||'Auto')}${settingRow('quality','Quality',currentQuality)}${settingRow('speed','Speed',`${speed===1?'Normal':`${speed}×`}`)}${settingRow('audio','Audio track',activeAudioLanguage,activeAudio?`${audioTracks.length} selectable ${audioTracks.length===1?'track':'tracks'} · current rendition`:'No selectable language tracks exposed by this source')}${settingRow('subtitles','Subtitles',subtitle,subtitleDetail)}${settingRow('sync','Subtitle sync',formatSubtitleDelay(),activeTrack?'Adjustment saved for this title, source, and track':'Choose a subtitle track to adjust timing')}${settingRow('appearance','Appearance',`${pTitle(playbackPreferences.subtitle.size)} · ${pTitle(playbackPreferences.subtitle.position)}`)}${settingRow('aspect','Aspect ratio',aspect)}${episode?`<button type="button" class="player-setting-row" data-autoplay-setting><span class="player-setting-icon">${settingIcon('autoplay')}</span><span class="player-setting-copy"><b>Autoplay Next</b><small>Continue to the next episode</small></span><span class="player-setting-value"><span class="player-switch ${state.autoplayNext?'is-on':''}" role="switch" aria-checked="${state.autoplayNext}" aria-label="Autoplay next episode"></span></span></button>`:''}</div>`;}
 if(page==='server')return `${head}<div class="player-settings-list"><div class="player-menu-group">Available playback sources</div>${sourceMenu||'<p class="player-menu-empty">No playable servers are available.</p>'}</div>`;
 if(page==='quality')return `${head}<div class="player-settings-list">${qualityOptionsMarkup()}</div>`;
 if(page==='speed')return `${head}<div class="player-settings-list"><div class="player-menu-group">Playback rate</div>${[0.5,0.75,1,1.25,1.5,1.75,2].map(rate=>`<button type="button" data-player-rate="${rate}" class="player-option ${rate===speed?'selected':''}" aria-pressed="${rate===speed}"><span><b>${rate===1?'Normal':`${rate}×`}</b></span>${rate===speed?'<span aria-hidden="true">✓</span>':''}</button>`).join('')}</div>`;
 if(page==='subtitles')return `${head}<div class="player-settings-list"><div class="player-menu-group">Available tracks</div><button type="button" data-setting-page="sync" class="player-option"><span><b>Subtitle Timing</b><small>${formatSubtitleDelay()} · saved for this episode, source, and track</small></span><span>›</span></button><button type="button" data-language-choice="off" class="player-option ${state.selectedLanguage==='off'?'selected':''}" aria-pressed="${state.selectedLanguage==='off'}"><span><b>Off</b><small>No subtitles</small></span></button>${langsForSettings().map(track=>{const selected=state.selectedLanguage===track.id&&activeSubtitleReady;const matchStatus=track.matchScope==='title'?'Movie-wide · source version not verified':track.matchScope==='provider'?'Provider track · exact source version not verified':track.matchScope==='source'?'Attached to this source':'Source match unknown';const coverageNote=subtitleCoverageNote(track);const retry=subtitleLoadErrorId===track.id?'<small data-subtitle-error>Not loaded · tap to retry</small>':'';return `<button type="button" data-language-choice="${esc(track.id)}" class="player-option ${selected?'selected':''}" aria-pressed="${selected}"><span><b>${esc(track.label)}</b><small>${esc(track.code.toUpperCase())} · ${esc(track.format.toUpperCase())} · ${matchStatus}</small>${coverageNote?`<small>${esc(coverageNote)}</small>`:''}${retry}</span>${selected?'<span>✓</span>':''}</button>`}).join('')||'<p class="player-menu-empty">No subtitle tracks are available for this source.</p>'}</div>`;
  if(page==='audio')return `${head}<div class="player-settings-list"><div class="player-menu-group">Currently playing</div><div class="player-audio-current" data-current-audio aria-live="polite"><b>${esc(activeAudioLanguage)}</b><small>${esc(audioStatus)}</small></div><div class="player-menu-group">Available language tracks · ${audioTracks.length}</div>${audioTracks.length?audioTracks.map((track,index)=>{const active=activeAudioIndex===index;const language=detectedAudioLanguage(track);const label=language||track.name||`Audio track ${index+1}`;return `<button type="button" class="player-option ${active?'selected':''}" data-audio-track="${index}" aria-pressed="${active}"><span><b>${esc(label)}</b><small>${track.name&&language&&track.name!==language?`Track label: ${esc(track.name)}`:language?'Language reported by stream metadata':'Language not identified by the stream'}</small></span>${active?'<span>Playing</span>':''}</button>`}).join(''):'<p class="player-menu-empty">This stream exposes no selectable audio language tracks. Its server label is not proof of the audible language.</p>'}${languageSources.length?`<div class="player-menu-group">Language-labelled playback servers</div><p class="player-menu-empty">These options switch sources; advertised languages are not proof of the audible track.</p>${languageSources.map(({source,index,languages})=>{const active=source===state.currentSource;return `<button type="button" data-server-select="${index}" class="player-option ${active?'selected':''}" aria-pressed="${active}"><span><b>${esc(sourceDisplayName(source))}</b><small>Server-advertised: ${esc(languages.join(', '))} · not audio-verified</small></span><em>${active?'Current':'Switch'}</em></button>`}).join('')}`:`<button type="button" class="player-option" data-setting-page="server"><span><b>View playback servers</b><small>A different source may provide other audio options</small></span><span>›</span></button>`}</div>`;
 if(page==='sync'){const delay=activeSubtitleDelayMs();const hasTrack=Boolean(activeSubtitle())&&activeSubtitleReady&&Boolean(activeSubtitleTimingKey());return `${head}<div class="player-settings-list"><div class="player-menu-group">Subtitle timing</div><p class="player-menu-empty">Positive values delay captions; negative values advance them. Adjustments are saved only for this title/episode, playback source, and selected subtitle track; they do not correct a mismatched subtitle version.</p><label class="player-setting-range"><span><span>Delay</span><b data-subtitle-delay-label>${formatSubtitleDelay(delay)}</b></span><input type="range" min="-10000" max="10000" step="250" value="${delay}" data-subtitle-delay aria-label="Subtitle timing offset" ${hasTrack?'':'disabled'}></label><button type="button" class="player-option" data-subtitle-delay-reset ${hasTrack?'':'disabled'}><span><b>Reset timing</b><small>Restore original timestamps for this subtitle track</small></span>${delay===0?'<span>✓</span>':''}</button></div>`;}
 if(page==='appearance'){const p=playbackPreferences.subtitle;const previewBackground=p.background==='transparent'?'transparent':`color-mix(in srgb,${p.background} ${Math.round(p.opacity*100)}%,transparent)`;return `${head}<div class="player-settings-list"><div class="player-menu-group">Subtitle preview</div><div class="subtitle-style-preview" data-subtitle-preview style="font-size:${{small:12,medium:15,large:19,xlarge:23}[p.size]}px;color:${p.color};background:${previewBackground};font-weight:${p.weight==='bold'?700:500};text-shadow:${p.outline?'0 1px 2px #000,1px 0 2px #000,-1px 0 2px #000':'none'}">The quick brown fox · 00:12</div><div class="player-menu-group">Text size</div>${[['small','Small'],['medium','Medium'],['large','Large'],['xlarge','Extra large']].map(([value,label])=>choiceButton('subtitle-size',value,label,p.size===value)).join('')}<div class="player-menu-group">Position</div>${[['bottom','Bottom'],['middle','Middle'],['top','Top']].map(([value,label])=>choiceButton('subtitle-position',value,label,p.position===value)).join('')}<div class="player-menu-group">Text color</div>${[['#ffffff','White'],['#f4d35e','Warm yellow'],['#8ee9ff','Cyan']].map(([value,label])=>choiceButton('subtitle-color',value,label,p.color===value)).join('')}<div class="player-menu-group">Background</div>${[['#000000','Black'],['#07131f','Navy'],['transparent','Transparent']].map(([value,label])=>choiceButton('subtitle-background',value,label,p.background===value)).join('')}<label class="player-setting-range"><span>Background opacity <b data-opacity-label>${Math.round(p.opacity*100)}%</b></span><input type="range" min="0" max="100" value="${Math.round(p.opacity*100)}" data-subtitle-opacity aria-label="Subtitle background opacity"></label>${choiceButton('subtitle-outline',String(!p.outline),p.outline?'Disable text outline':'Enable text outline',false)}${choiceButton('subtitle-weight',p.weight==='bold'?'normal':'bold',p.weight==='bold'?'Use normal text weight':'Use bold text',false)}</div>`;}
 if(page==='aspect')return `${head}<div class="player-settings-list"><div class="player-menu-group">Video fitting</div>${[['auto','Auto / Original','Preserve source proportions'],['fit','Fit','Show the complete picture'],['fill','Fill','Fill frame · crops edges'],['zoom','Zoom','Enlarged · crops edges'],['16:9','16:9','Widescreen frame'],['4:3','4:3','Classic frame'],['21:9','21:9','Ultrawide frame']].map(([value,label,detail])=>`<button type="button" class="player-option ${playbackPreferences.aspectRatio===value?'selected':''}" data-aspect-choice="${value}" aria-pressed="${playbackPreferences.aspectRatio===value}"><span><b>${label}</b><small>${detail}</small></span>${playbackPreferences.aspectRatio===value?'<span>✓</span>':''}</button>`).join('')}</div>`;
 return '';
}
function langsForSettings(){return subtitleLanguages();}
function pTitle(value){return String(value||'').replace(/^./,letter=>letter.toUpperCase());}
function choiceButton(key,value,label,selected){return `<button type="button" class="player-option ${selected?'selected':''}" data-subtitle-choice="${key}" data-value="${value}" aria-pressed="${selected}"><span><b>${label}</b></span>${selected?'<span>✓</span>':''}</button>`;}
function renderSettingsPage(page=playerSettingsPage){playerSettingsPage=page;const panel=document.getElementById('settings-menu');if(!panel)return;panel.innerHTML=settingsPageMarkup(page);panel.scrollTop=0;}
function correctedWatchView(){
  const item=state.modal;
  const currentIndex=Math.max(0,state.sources.indexOf(state.currentSource));
  const current=state.currentSource||{};
  const langs=subtitleLanguages();
  const track=activeSubtitle();
  const genres=Array.isArray(item?.genres)?item.genres:(item?.category||'').split(' / ').slice(1,-1);
  const cast=Array.isArray(item?.cast)?item.cast:(Array.isArray(item?.credits?.cast)?item.credits.cast:[]);
  const castNames=cast.map(x=>typeof x==='string'?x:x.name).filter(Boolean).slice(0,8);
  const sourceMenu=[...state.sources.map((source,index)=>`<button type="button" data-server-select="${index}" class="player-option ${index===currentIndex?'selected':''}" aria-pressed="${index===currentIndex}"><span><b>${esc(source.name||source.provider||source.server||`Server ${index+1}`)}</b><small>${esc(sourceLabel(source)||'Available source')} · API ${source.latency||'--'}ms · ${source.health?.failures?'previous attempt failed':'available'}</small></span><em>${source.score||'—'}/100</em></button>`),...state.sourceDiagnostics.map(playbackDiagnosticMarkup)].join('');
  const languageMenu=`<div class="player-menu-head"><b>Subtitles</b><button data-menu-close aria-label="Close subtitles">Done</button></div><button data-language-choice="off" class="player-option ${state.selectedLanguage==='off'?'selected':''}"><span><b>Off</b><small>No subtitles</small></span></button>${langs.length?langs.map(s=>`<button data-language-choice="${esc(s.id)}" class="player-option ${state.selectedLanguage===s.id?'selected':''}"><span><b>${esc(s.label)}</b><small>${esc(s.code.toUpperCase())} · ${esc(s.format.toUpperCase())}</small></span></button>`).join(''):'<p class="player-menu-empty">No caption tracks were returned for this title.</p>'}`;
  const settingsMenu=settingsPageMarkup('main');
  const title=esc(item?.title||'Untitled signal');
  const serverGlyph='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="8" rx="2"/><rect x="4" y="13" width="16" height="8" rx="2"/><path d="M8 7h.01M8 17h.01M12 7h4M12 17h4"/></svg>';
  const rewindGlyph='<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11a9 9 0 1 1 .8 5M3 4v7h7"/><path d="M12 8v8m0-8-2 2m2-2 2 2"/><text x="12" y="19" text-anchor="middle" font-size="5" stroke="none" fill="currentColor">10</text></svg>';
  const forwardGlyph=rewindGlyph.replace('M3 11a9 9 0 1 1 .8 5M3 4v7h7','M21 11a9 9 0 1 0-.8 5M21 4v7h-7');
  return `<main class="watch"><div class="watch-frame"><div class="video-shell controls-visible" style="--poster:url('${esc(item?.backdrop||item?.poster||'')}')">${current.url&&!state.playbackError?`<video autoplay playsinline crossorigin="anonymous" poster="${esc(item?.backdrop||item?.poster||'')}" data-stream-url="${esc(current.url)}">${track?`<track kind="subtitles" label="${esc(track.label)}" srclang="${esc(track.code)}" src="${esc(track.url)}" default>`:''}</video>`:`<div class="video-placeholder">${state.playbackError?'':`<div class="spinner"></div><strong>Preparing your signal</strong><span class="mono">Waiting for an available source</span>`}</div>`}<div class="player-overlay player-overlay-top"><button type="button" class="player-icon-button player-server-control" data-menu-toggle="settings-menu" aria-label="Choose playback server">${serverGlyph}</button><div class="player-now-playing"><strong title="${title}">${title}</strong><small class="player-caption-status" data-player-caption-status aria-live="polite"></small></div><button type="button" class="player-icon-button" aria-label="Close player" data-back-modal>${icon('close',18)}</button></div><div class="player-center" role="group" aria-label="Playback controls"><button type="button" class="player-skip-button" data-player-skip="-10" aria-label="Rewind 10 seconds">${rewindGlyph}</button><button type="button" class="player-play-main" data-player-toggle aria-label="Play">${icon('play',26)}</button><button type="button" class="player-skip-button" data-player-skip="10" aria-label="Forward 10 seconds">${forwardGlyph}</button></div><div class="player-buffering" aria-live="polite"><span class="spinner"></span><b>Loading video…</b></div><div class="player-overlay player-overlay-bottom"><div class="player-timeline"><span data-player-current>0:00</span><input data-player-seek type="range" min="0" max="1000" value="0" aria-label="Seek video"><span data-player-duration>--:--</span></div><div class="player-control-row"><button type="button" class="player-icon-button" data-player-mute aria-label="Mute">${playerGlyph('volume',19)}</button><div class="player-popover player-settings"><button type="button" class="player-tool-button" data-menu-toggle="settings-menu" aria-label="Playback settings">${playerGlyph('settings',18)}<span>Settings</span></button><div class="player-menu" id="settings-menu">${settingsMenu}</div></div><div class="player-popover player-subtitles"><button type="button" class="player-tool-button" data-menu-toggle="language-menu" aria-label="Subtitles">${icon('cc',18)}</button><div class="player-menu player-menu-wide" id="language-menu">${languageMenu}</div></div><button type="button" class="player-icon-button player-fullscreen-control" data-player-fullscreen aria-label="Enter fullscreen">${icon('fullscreen',19)}</button></div></div></div></div><section class="movie-info"><div class="info-heading"><div><div class="eyebrow">About the film</div><h3>${title}</h3><div class="info-meta"><span>${esc(item?.year||'')}</span><span>${esc(item?.rating||'—')} rating</span><span>${esc(item?.type||'movie')}</span></div></div><div class="genre-list">${(genres.length?genres:['Genre unavailable']).map(genre=>`<span>${esc(genre)}</span>`).join('')}</div></div><div class="info-grid"><article><span class="info-label">Synopsis</span><p>${esc(item?.overview||'Synopsis information is not available for this title yet.')}</p></article><article><span class="info-label">Cast</span><div class="cast-list">${(castNames.length?castNames:['Cast credits unavailable']).map(name=>`<span>${esc(name)}</span>`).join('')}</div></article></div></section></main>`;
}
const renderCorrectedWatchView=correctedWatchView;
correctedWatchView=function(){
  let markup=renderCorrectedWatchView().replace('current.url&&!state.playbackError?`<video','current.url?`<video');
  if(!state.playbackError)return markup;
  const message=esc(state.playbackError);
  const recovery=`<div class="player-error-overlay" role="alert"><strong>Playback could not start</strong><span data-player-error-message>${message}</span><div><button type="button" data-player-retry>Retry</button><button type="button" data-menu-toggle="settings-menu">Change server</button><button type="button" data-player-cancel>Cancel</button></div></div>`;
  return markup.replace('<div class="player-overlay player-overlay-top">',`${recovery}<div class="player-overlay player-overlay-top">`);
};
watchView=correctedWatchView;
function triggerDetailCloseGlitch(control){
  if(!control||state.page!=='detail')return;
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  state.detailCloseAt=performance.now();
  suppressPostDetailClickUntil=performance.now()+900;
  if(reduced){leaveDetail();return;}
  control.classList.remove('is-close-glitch');void control.offsetWidth;control.classList.add('is-close-glitch');
  window.setTimeout(()=>{if(state.page==='detail')leaveDetail();},150);
}
// Catalogue entry now renders its complete first batch synchronously. Guard
// the older idle append hook so it cannot duplicate cards after navigation.
const appendCatalogueCardsWhenIdleOriginal=appendCatalogueCardsWhenIdle;
appendCatalogueCardsWhenIdle=function(main,mode,key,items,startIndex,signature){
  const grid=main?.querySelector('.catalogue-grid');
  if(grid&&grid.children.length>=Math.min(items.length,state.catalogueVisible))return;
  return appendCatalogueCardsWhenIdleOriginal(main,mode,key,items,startIndex,signature);
};
const renderWithDetailBackdrop=render;
const detailBackdropSource=value=>String(value||'').trim().replace(/\/t\/p\/w(?:300|500|780|1280|1920)\//i,'/t/p/original/');
render=function(){
  renderWithDetailBackdrop();
  if(state.page!=='detail'||state.detailLoading)return;
  const main=document.querySelector('.movie-detail');
  const stage=main?.querySelector('.detail-stage');
  const source=detailBackdropSource(state.modal?.backdrop||state.modal?.poster);
  if(!stage||!source||stage.querySelector('.detail-backdrop-media'))return;
  const image=document.createElement('img');
  image.className='detail-backdrop-media';
  image.src=source;
  image.alt='';
  image.setAttribute('aria-hidden','true');
  stage.prepend(image);
};
/*
 * The first implementation used one infinite repeating timeline per label.
 * That was visually predictable and made every element hit the same kind of
 * burst forever. Keep the GSAP ownership model, but schedule finite bursts
 * independently so clean frames become part of the composition.
 */
function arcadeRandom(min,max){return min+Math.random()*(max-min);}
function arcadeKillGlitchMotion(){arcadeGlitchTimelines.forEach(animation=>animation?.kill?.());arcadeGlitchTimelines=[];}
function arcadeScheduleGlitchBurst(target,index,gsap,root){
  const desktopGlitch=!isAndroid&&window.matchMedia?.('(min-width:1100px)').matches;
  // Desktop needs the same visible text language as Android, but its larger
  // canvas makes the short mobile bursts easy to miss. Increase presence only
  // on desktop; mobile timing remains unchanged.
  const wait=desktopGlitch
    ? arcadeRandom(index===0?1.15:1.45,index===0?3.4:4.8)
    : arcadeRandom(index===0?2.4:3.1,index===0?7.2:10.5);
  const delayed=gsap.delayedCall(wait,()=>{
    if(!target.isConnected||arcadeLoadingRoot!==root)return;
    const variants=['registration','tear','flash','registration','micro'];
    const variant=variants[Math.floor(Math.random()*variants.length)];
    const intensity=arcadeRandom(.72,1.18);
    const cyan=Math.round(3*intensity);
    const red=Math.round(4*intensity);
    const top=Math.round(arcadeRandom(8,68));
    const bottom=Math.round(arcadeRandom(8,68));
    target.classList.add('is-glitching',`glitch-${variant}`);
    gsap.set(target,{
      '--glitch-cyan-x':`${-cyan}px`,'--glitch-red-x':`${red}px`,
      '--glitch-y':`${Math.round(arcadeRandom(-2,2))}px`,
      '--glitch-top':`${top}%`,'--glitch-bottom':`${bottom}%`,
      '--glitch-skew':`${arcadeRandom(-4,4).toFixed(2)}deg`
    });
    const sign=Math.random()>.5?1:-1;
    const timeline=gsap.timeline({onComplete:()=>{
      target.classList.remove('is-glitching','glitch-registration','glitch-tear','glitch-flash','glitch-micro');
      gsap.set(target,{clearProps:'transform,filter,textShadow,--glitch-cyan-x,--glitch-red-x,--glitch-y,--glitch-top,--glitch-bottom,--glitch-skew'});
      arcadeScheduleGlitchBurst(target,index,gsap,root);
    }});
    const base={ease:'steps(1)',duration:desktopGlitch?arcadeRandom(.04,.075):arcadeRandom(.025,.055)};
    if(variant==='micro'){
      timeline.to(target,{...base,x:sign*2,skewX:sign*1.5,filter:'drop-shadow(2px 0 rgba(255,42,86,.82)) drop-shadow(-2px 0 rgba(46,218,255,.8))'})
        .to(target,{...base,x:sign*-1,skewX:0})
        .to(target,{x:0,skewX:0,filter:'none',duration:desktopGlitch ? .14 : .08,ease:'power2.out'});
    }else if(variant==='flash'){
      timeline.to(target,{...base,x:sign*red,skewX:sign*2,filter:'brightness(1.75) drop-shadow(4px 0 rgba(255,44,92,.95)) drop-shadow(-4px 0 rgba(46,218,255,.95))',textShadow:'4px 0 rgba(255,44,92,.95),-4px 0 rgba(46,218,255,.95),0 0 14px rgba(255,255,255,.95)'})
        .to(target,{...base,x:sign*-red,skewX:sign*-2,filter:'brightness(1.35) drop-shadow(-3px 0 rgba(255,44,92,.85)) drop-shadow(3px 0 rgba(46,218,255,.85))'})
        .to(target,{x:0,skewX:0,filter:'none',textShadow:'none',duration:desktopGlitch ? .18 : .11,ease:'power3.out'});
    }else{
      timeline.to(target,{...base,x:sign*red,skewX:sign*2.5,filter:'drop-shadow(3px 0 rgba(255,44,92,.92)) drop-shadow(-3px 0 rgba(46,218,255,.92))',textShadow:'3px 0 rgba(255,44,92,.88),-3px 0 rgba(46,218,255,.88)'})
        .to(target,{...base,x:sign*-red*1.35,skewX:sign*-1.8,filter:'drop-shadow(-4px 0 rgba(255,44,92,.88)) drop-shadow(4px 0 rgba(46,218,255,.88))'})
        .to(target,{...base,x:sign*2,skewX:sign*.6,filter:'drop-shadow(1px 0 rgba(255,44,92,.58)) drop-shadow(-1px 0 rgba(46,218,255,.58))'})
        .to(target,{x:0,skewX:0,filter:'none',textShadow:'none',duration:desktopGlitch?arcadeRandom(.14,.24):arcadeRandom(.09,.16),ease:'power3.out'});
    }
    arcadeGlitchTimelines.push(timeline);
  });
  arcadeGlitchTimelines.push(delayed);
  return delayed;
}
function syncArcadeLoadingMotionV2(){
  const root=app.querySelector('.arcade-loading');
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if(!root){arcadeLoadingContext?.revert();arcadeLoadingContext=null;arcadeLoadingTimeline?.kill();arcadeKillGlitchMotion();arcadeProgressTween?.kill();arcadeLoadingTimeline=null;arcadeProgressTween=null;arcadeLoadingRoot=null;arcadeLoadingHasEntered=false;return;}
  const gsap=window.gsap;if(!gsap)return;
  const firstMount=arcadeLoadingRoot!==root;
  if(firstMount){
    arcadeLoadingRoot=root;arcadeLoadingContext?.revert();arcadeLoadingContext=null;arcadeLoadingTimeline?.kill();arcadeKillGlitchMotion();arcadeLoadingTimeline=null;
    arcadeLoadingContext=gsap.context(()=>{
      const brand=root.querySelector('.arcade-brand');const status=root.querySelector('.arcade-status');const title=root.querySelector('h1');
      if(!arcadeLoadingHasEntered){gsap.fromTo(brand,{autoAlpha:0,y:12},{autoAlpha:1,y:0,duration:.42,ease:'power3.out'});gsap.fromTo(status,{autoAlpha:0},{autoAlpha:1,duration:.2,delay:.12,ease:'steps(3)'});gsap.fromTo(title,{autoAlpha:0,y:8},{autoAlpha:1,y:0,duration:.28,delay:.18,ease:'power3.out'});arcadeLoadingHasEntered=true;}else gsap.set([brand,status,title],{autoAlpha:1,clearProps:'transform'});
      arcadeLoadingTimeline=gsap.timeline({repeat:-1,yoyo:true});
      arcadeLoadingTimeline.to(root.querySelector('.arcade-halftone'),{x:'1.2%',y:'0.6%',rotation:-2,duration:4.2,ease:'sine.inOut'}).to(root.querySelector('.arcade-noise'),{autoAlpha:.16,duration:.8,ease:'sine.inOut'},0);
      if(!reduced)root.querySelectorAll('.arcade-glitchable').forEach((target,index)=>arcadeScheduleGlitchBurst(target,index,gsap,root));
    },root);
    if(reduced){arcadeLoadingContext.revert();arcadeLoadingContext=null;gsap.set(root.querySelectorAll('.arcade-brand,.arcade-status,h1'),{clearProps:'all'});}
  }
  const {progress}=arcadeProgress();const fill=root.querySelector('.arcade-progress i');const percent=root.querySelector('.arcade-progress b');syncSlowNetworkIndicator();
  if(reduced){gsap.set(fill,{width:`${progress}%`});if(percent)percent.textContent=`${progress}%`;return;}
  arcadeProgressTween?.kill();const counter={value:Number(percent?.textContent?.replace('%',''))||0};arcadeProgressTween=gsap.to(counter,{value:progress,duration:.55,ease:'power2.out',onUpdate:()=>{const value=Math.round(counter.value);gsap.set(fill,{width:`${value}%`});if(percent)percent.textContent=`${value}%`;}});
}
syncArcadeLoadingMotion=syncArcadeLoadingMotionV2;
if(state.home)state.home=ensureHomeRails(state.home);
const renderWithDynamicFeatures=render;
render=function(){const result=renderWithDynamicFeatures();dynamicFeatures.afterRender();return result;};
dynamicFeatures.start();
render();
loadHome();if(state.featuredReleases.length)void preloadFeaturedAround();

// Persist the route only after the media pipeline confirms it is ready. This
// keeps failed probes from becoming sticky preferences while still restoring a
// working user-selected source on the next play.
const completePendingSourceForPreference=completePendingSource;
completePendingSource=function(video,token){completePendingSourceForPreference(video,token);if(playbackLoadGuard.isCurrent(token)&&state.currentSource&&!state.pendingSource){rememberSourcePreference(state.currentSource,{manual:manualSourceSelectionPending});manualSourceSelectionPending=false;}};

function updateArcadeLoadingView(){
  const root=app.querySelector('.arcade-loading');
  if(!root)return false;
const messages={startup:'INITIALIZING SPICEXL',regional:'DISCOVERING INTERNATIONAL RELEASES',anime:'DISCOVERING MOVIES AND SERIES',core:'VERIFYING TITLES, LANGUAGES AND DATES',genres:'ORGANIZING COLLECTIONS','anime-best':'FINDING STORIES WORTH YOUR TIME',artwork:'PREPARING CINEMATIC ARTWORK',surfaces:'PREPARING MOVIES, TV, ANIME, KIDS AND SEARCH',complete:'FINALIZING THE CATALOGUE'};
  const message=messages[startupWarmup.stage]||messages.startup;
  const status=root.querySelector('.arcade-status');
  const corner=root.querySelector('.arcade-corner-right');
  const progress=root.querySelector('.arcade-progress');
  const count=root.querySelector('.arcade-task-count');
  const {ready,total,progress:value}=arcadeProgress();
  if(status){status.textContent=message;status.dataset.glitch=message;}
  if(corner)corner.textContent=String(startupWarmup.stage||'STARTUP').toUpperCase();
  if(progress){
    progress.setAttribute('aria-label',`${value}% complete`);
    // Desktop keeps the real progress value painted immediately while the
    // GSAP tween interpolates the visual transition. This prevents the
    // collection counter and the fill from briefly disagreeing after a live
    // warm-up update. Android retains its existing animation path unchanged.
    if(!isAndroid){
      const fill=progress.querySelector('i');
      const percent=progress.querySelector('b');
      if(fill)fill.style.width=`${value}%`;
      if(percent)percent.textContent=`${value}%`;
    }
  }
  if(count)count.textContent=`${ready} / ${total||'—'} COLLECTIONS READY`;
  return true;
}

