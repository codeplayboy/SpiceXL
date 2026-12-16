import test from 'node:test';
import assert from 'node:assert/strict';
import { adjacentEpisode, episodeMatchesQuery, episodeNumber, episodeSeriesFacts, findSeasonEpisode, seasonEpisodes } from '../episode-browser.js';

test('episode metadata is ordered and matched by episode number even when API items are unordered', () => {
  const season = { episodes: [{ episode_number: 2, name: 'Second', overview: 'A storm' }, { episode_number: 1, name: 'First' }] };
  assert.deepEqual(seasonEpisodes(season).map(item => item.name), ['First', 'Second']);
  assert.equal(episodeNumber({}, 3), 4);
  assert.equal(findSeasonEpisode(season, 2).name, 'Second');
  assert.equal(episodeMatchesQuery(findSeasonEpisode(season, 2), 2, 'storm'), true);
  assert.equal(episodeMatchesQuery(findSeasonEpisode(season, 2), 2, 'episode 02'), true);
  assert.equal(episodeMatchesQuery(findSeasonEpisode(season, 2), 2, 'missing'), false);
});

test('episode navigation crosses available season boundaries and stops at series ends', () => {
  const seasons = [
    { season_number: 2, episode_count: 2 },
    { season_number: 1, episode_count: 3 },
  ];
  assert.deepEqual(adjacentEpisode(seasons, 1, 3, 1), { seasonNumber: 2, episodeNumber: 1 });
  assert.deepEqual(adjacentEpisode(seasons, 2, 1, -1), { seasonNumber: 1, episodeNumber: 3 });
  assert.equal(adjacentEpisode(seasons, 1, 1, -1), null);
  assert.equal(adjacentEpisode(seasons, 2, 2, 1), null);
});

test('show facts include only values actually present in the returned metadata', () => {
  const facts = episodeSeriesFacts({ first_air_date: '2021-06-01', episode_run_time: [42], original_language: 'ko', status: 'Ended', type: 'tv' }, [{ episode_count: 3 }, { episode_count: 4 }], { episode_count: 3 });
  assert.deepEqual(facts.map(({ label }) => label), ['Total seasons', 'Episodes in selected season', 'Total episodes', 'First aired', 'Typical episode duration', 'Original language', 'Series status', 'Content type']);
  assert.equal(facts.find(({ label }) => label === 'Total episodes').value, '7');
  assert.deepEqual(episodeSeriesFacts({}, [], {}), []);
});
