import * as canonical from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { readPublicStandingsConfig } from '@/lib/standings/public-positions';
import { getHeadToHeadGames } from '@/lib/standings/head-to-head-games';
import type { League, Season, TeamStanding, UnifiedGoalieStatsRow, UnifiedSkaterStatsRow } from '@/lib/types';
import { loadCore } from '../core';

jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/data', () => ({
  getStandings: jest.fn(),
  getUnifiedSkaterStatsRows: jest.fn(),
  getUnifiedGoalieStatsRows: jest.fn(),
}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/standings/public-positions', () => ({ readPublicStandingsConfig: jest.fn() }));
jest.mock('@/lib/standings/head-to-head-games', () => ({ getHeadToHeadGames: jest.fn() }));

const leagueId = 'd6e55507-6eae-4d94-978c-47c6c30a36f1';
const league = { id: leagueId, slug: 'hockey-life' } as League;
const season = { id: 'season', league_id: leagueId, name: 'Winter', status: 'active' } as Season;
const home = { id: 'home', name: 'Home', primary_color: '#133', logo_url: null, league_id: leagueId, team_type: 'standard' };
const away = { ...home, id: 'away', name: 'Away' };
const game = { id: 'game', league_id: leagueId, season_id: season.id, scheduled_at: '2025-01-02T00:00:00Z', location: 'Arena',
  home_team_id: home.id, away_team_id: away.id, home_team: home, away_team: away, home_score: 4, away_score: 2, status: 'pending_verification', game_type: 'regular' };
const stats = { player_id: 'player', player_name: 'Player', team_id: home.id, team_name: home.name, avatar_url: '/avatar.png', games_played: 2 };
const standing = { team_id: home.id, team_name: home.name, games_played: 2, wins: 1, losses: 1, ties: 0, goals_for: 4, goals_against: 3,
  points: 2, goal_differential: 1 } as TeamStanding;
const story = { id: 'story', league_id: leagueId, season_id: season.id, slug: 'weekly-wrap', title: 'Weekly wrap',
  excerpt: '<p>Recap</p>', image_url: 'https://media.example/storage/v1/object/sign/private/a.png?token=secret',
  published: true, published_at: '2025-01-02T00:00:00Z', type: 'weekly_wrap' };
const album = { id: 'album', title: 'Game night', league_id: leagueId, season_id: season.id,
  is_published: true, created_at: '2025-01-02T00:00:00Z' };
const photo = { id: 'photo', url: '/photo.jpg', caption: null, gallery_id: album.id,
  created_at: '2025-01-03T00:00:00Z', league_gallery: album };

type QueryResult = { data: unknown[] | null; error: unknown; count: number | null };
type QueryStub = { table: string; filters: [string, string, unknown][]; ranges: [number, number][] };
const queries: QueryStub[] = [];
let rows: Record<string, QueryResult>;
let leaguePhotos: QueryResult | undefined;
const result = (data: unknown[], count = data.length): QueryResult => ({ data, count, error: null });
const zone = 'America/Toronto';

const load = () => loadCore(league, season, zone);

beforeEach(() => {
  jest.resetAllMocks();
  queries.length = 0;
  leaguePhotos = undefined;
  rows = {
    games: result([
      game,
      { ...game, id: 'synthetic', location: '[aggregate-only] stat import' },
      { ...game, id: 'final', scheduled_at: '2025-01-01T00:00:00Z', status: 'completed' },
    ]),
    teams: result([home, away]),
    articles: result([story]),
    gallery_photos: result([photo]),
  };
  jest.mocked(createClient).mockResolvedValue({
    from(table: string) {
      const query: QueryStub = { table, filters: [], ranges: [] };
      queries.push(query);
      const builder = {
        select: () => builder,
        eq: (key: string, value: unknown) => { query.filters.push(['eq', key, value]); return builder; },
        lte: (key: string, value: unknown) => { query.filters.push(['lte', key, value]); return builder; },
        in: (key: string, value: unknown) => { query.filters.push(['in', key, value]); return builder; },
        not: () => builder,
        order: () => builder,
        limit: () => builder,
        range: (start: number, end: number) => { query.ranges.push([start, end]); return builder; },
        then: (resolve: (value: QueryResult) => unknown) => {
          const page = table === 'gallery_photos' && !query.filters.some(([, key]) => key === 'league_gallery.season_id')
            ? leaguePhotos ?? rows[table] : rows[table];
          const [start, end] = query.ranges[0] ?? [0, Number.MAX_SAFE_INTEGER];
          return Promise.resolve({ ...page, data: page.data?.slice(start, end + 1) ?? null }).then(resolve);
        },
      };
      return builder;
    },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest.mocked(canonical.getStandings).mockResolvedValue([standing]);
  jest.mocked(readPublicStandingsConfig).mockResolvedValue(null);
  jest.mocked(getHeadToHeadGames).mockResolvedValue([]);
  jest.mocked(canonical.getUnifiedSkaterStatsRows).mockResolvedValue([{ ...stats, goals: 2, assists: 1, points: 3 } as UnifiedSkaterStatsRow]);
  jest.mocked(canonical.getUnifiedGoalieStatsRows).mockResolvedValue([{ ...stats, goals_against: 4, goals_against_average: null } as UnifiedGoalieStatsRow]);
});

test('projects only eligible, scoped season data and merges player roles by ID', async () => {
  await expect(load()).resolves.toMatchObject({
    games: [{ id: 'final', status: 'final' }, { id: 'game', status: 'pending', awayScore: 2, homeScore: 4 }],
    standings: [{ rank: 1, team: { id: 'home' }, pts: 2 }],
    players: [{ id: 'player', skater: true, goalie: true, gp: 2, pts: 3, ggp: 2, ga: 4, gaa: null,
      avatar: 'https://hockey-life.beerleaguehockey.ca/avatar.png', teams: [{ id: 'home' }] }],
    stories: [{ id: 'story', url: 'https://hockey-life.beerleaguehockey.ca/hockey-life/news/weekly-wrap', excerpt: 'Recap', image: null }],
    photos: [{ id: 'photo', url: 'https://hockey-life.beerleaguehockey.ca/photo.jpg', alt: 'Game night' }],
    unavailable: [],
  });
  expect(canonical.getUnifiedSkaterStatsRows).toHaveBeenCalledWith(leagueId, season.id, undefined, league.slug, season.name, { strict: true });
  expect(canonical.getUnifiedGoalieStatsRows).toHaveBeenCalledWith(leagueId, season.id, undefined, league.slug, season.name, { strict: true });
  expect(canonical.getStandings).toHaveBeenCalledWith(leagueId, season.id, { strict: true });
  for (const [table, prefix] of [['games', ''], ['articles', ''], ['gallery_photos', 'league_gallery.']]) {
    expect(queries.find(query => query.table === table)?.filters).toEqual(expect.arrayContaining([
      ['eq', prefix + 'league_id', leagueId], ['eq', prefix + 'season_id', season.id],
    ]));
  }
  expect(queries.filter(query => query.table === 'gallery_photos')).toHaveLength(1);
});

test('filters hidden roles before merging and keeps public roster players and participating subs', async () => {
  const hidden = { ...home, id: 'hidden', name: 'Free Agents', team_type: 'free_agents' };
  const hiddenRole = { ...stats, team_id: hidden.id, team_name: hidden.name,
    player_name: 'Hidden name', avatar_url: '/hidden.png' };
  rows.teams = result([home, away, hidden]);
  rows.games = result([...(rows.games.data ?? []), { ...game, id: 'hidden-game', away_team_id: hidden.id, away_team: hidden }]);
  jest.mocked(canonical.getUnifiedSkaterStatsRows).mockResolvedValue([
    { ...hiddenRole, points: 20 },
    { ...hiddenRole, player_id: 'hidden-only', games_played: 0 },
    { ...stats, player_id: 'rostered', games_played: 0 },
    { ...stats, player_id: 'unassigned', team_id: '', team_name: '', games_played: 0 },
    { ...stats, player_id: 'sub', team_id: '', team_name: '', games_played: 1 },
  ] as UnifiedSkaterStatsRow[]);
  jest.mocked(canonical.getUnifiedGoalieStatsRows).mockResolvedValue([
    { ...stats, avatar_url: null, goals_against: 4 },
    { ...hiddenRole, player_id: 'rostered', games_played: 0 },
  ] as UnifiedGoalieStatsRow[]);

  await expect(load()).resolves.toMatchObject({
    games: [{ id: 'final' }, { id: 'game' }],
    standings: [{ team: { id: 'home' }, pts: 2 }],
    players: [
      { id: 'player', name: 'Player', avatar: null, teams: [{ id: 'home' }], skater: false, goalie: true, pts: null },
      { id: 'rostered', teams: [{ id: 'home' }], skater: true, goalie: false, gp: 0 },
      { id: 'sub', teams: [], skater: true, gp: 1 },
    ],
    unavailable: [],
  });
});

test('publishes only approved public image locations and trims valid URLs', async () => {
  const auth = 'https://auth.beerleaguehockey.ca/storage/v1/object/public/';
  const storage = 'https://ntplczcmhvfkijjxavdl.supabase.co/storage/v1/object/public/';
  const wp = 'https://hockeylifehl.com/wp-content/uploads/';
  const allowed = [
    auth + 'player-avatars/player.png',
    storage + 'newspaper-media-public/news.jpg',
    auth + 'news-images/recap.webp',
    storage + 'team-logos/team.png',
    storage + 'player-artwork/approved/player.png',
    wp + '2026/04/Game%20Night.jpg',
    'https://hockey-life.beerleaguehockey.ca/command-center/mark.webp',
  ];
  const rejected = [
    'https://media.example/photo.jpg', 'https://hockeylifehl.com/photo.jpg',
    auth + 'registration-uploads/player.jpg', auth + 'other/player.jpg',
    auth + 'player-avatars/avatar.jpg?size=2', auth + 'player-avatars/avatar.jpg?',
    auth + 'player-avatars/avatar.jpg#', '/photo.jpg#crop', '//hockeylifehl.com/wp-content/uploads/p.jpg',
    'https://user:pass@hockeylifehl.com/wp-content/uploads/p.jpg',
    'https://@hockeylifehl.com/wp-content/uploads/p.jpg',
    wp + '../uploads/p.jpg', wp + '%2e%2e/uploads/p.jpg',
    wp + '2026%2f04/p.jpg', wp + '%252e%252e/p.jpg', wp + '2026\\p.jpg',
    '/api/registration/photo.jpg', '/storage/v1/object/public/player-avatars/p.jpg',
  ];
  rows.gallery_photos = result([
    ...allowed.map((url, index) => ({ ...photo, id: String(index), url: `  ${url}  ` })),
  ]);
  rows.articles = result([story, { ...story, id: 'public-story', slug: 'public-story', image_url: ` ${allowed[1]} ` }]);
  rows.games = result([{ ...game, home_team: { ...home, logo_url: ` ${allowed[3]} ` } }]);
  jest.mocked(canonical.getUnifiedSkaterStatsRows).mockResolvedValue([
    { ...stats, avatar_url: ` ${allowed[0]} ` } as UnifiedSkaterStatsRow,
  ]);

  const board = await load();
  expect(board.photos.map(({ url }) => url)).toEqual(allowed);
  expect(board.stories).toMatchObject([{ id: 'public-story', image: allowed[1] }, { id: 'story', image: null }]);
  expect(board.games).toMatchObject([{ home: { logo: allowed[3] } }]);
  expect(board.players).toMatchObject([{ avatar: allowed[0] }]);

  rows.gallery_photos = result(rejected.map((url, index) => ({ ...photo, id: String(index), url })));
  await expect(load()).resolves.toMatchObject({ photos: [], unavailable: [] });
});

test.each([false, true])('falls back to eligible league photos (ineligible season photo: %s)', async hasIneligiblePhoto => {
  const springPhoto = { ...photo, url: 'https://hockeylifehl.com/wp-content/uploads/2026/04/sample.jpg',
    league_gallery: { ...album, season_id: 'spring' } };
  const future = '2999-01-01T00:00:00Z';
  rows.gallery_photos = result(hasIneligiblePhoto ? [{ ...photo, url: '/photo.jpg?token=example' }] : []);
  leaguePhotos = result([
    springPhoto,
    { ...springPhoto, id: 'foreign', league_gallery: { ...springPhoto.league_gallery, league_id: 'foreign' } },
    { ...springPhoto, id: 'draft', league_gallery: { ...springPhoto.league_gallery, is_published: false } },
    { ...springPhoto, id: 'future-album', league_gallery: { ...springPhoto.league_gallery, created_at: future } },
    { ...springPhoto, id: 'future-photo', created_at: future },
    { ...springPhoto, id: 'wrong-album', gallery_id: 'other' },
    { ...springPhoto, id: 'private', url: '/storage/v1/object/authenticated/example.jpg' },
    { ...springPhoto, id: 'signed', url: '/photo.jpg?X-Amz-Signature=example' },
  ]);

  const board = await load();
  expect(board.photos).toEqual([{ id: photo.id, url: springPhoto.url, alt: album.title }]);
  expect(board.unavailable).toHaveLength(0);
  const galleryQueries = queries.filter(query => query.table === 'gallery_photos');
  const [, , now] = galleryQueries[0].filters.find(([, key]) => key === 'created_at') ?? [];
  expect(now).toEqual(expect.any(String));
  const publicFilters = [
    ['eq', 'league_gallery.league_id', leagueId], ['eq', 'league_gallery.is_published', true],
    ['lte', 'league_gallery.created_at', now], ['lte', 'created_at', now],
  ];
  expect(galleryQueries.map(query => query.filters)).toEqual([
    expect.arrayContaining([...publicFilters, ['eq', 'league_gallery.season_id', season.id]]),
    expect.arrayContaining(publicFilters),
  ]);
  expect(galleryQueries[1].filters).toHaveLength(publicFilters.length);
});

test('marks photos unavailable when the season query fails, without falling back', async () => {
  rows.gallery_photos = { data: null, count: null, error: new Error('read failed') };
  leaguePhotos = result([photo]);

  await expect(load()).resolves.toMatchObject({ photos: [], unavailable: ['photos'] });
  expect(queries.filter(query => query.table === 'gallery_photos')).toHaveLength(1);
});

test('can load the recap sources without issuing any photo queries', async () => {
  rows.gallery_photos = { data: null, count: null, error: new Error('read failed') };

  await expect(loadCore(league, season, zone, true)).resolves.toMatchObject({
    games: [{ id: 'final' }, { id: 'game' }], standings: [{ pts: 2 }], players: [{ id: 'player' }],
    stories: [{ id: 'story' }], photos: [], unavailable: [],
  });
  expect(queries.some(query => query.table === 'gallery_photos')).toBe(false);
});

test.each(['../other', 'weekly-wrap?preview=true', 'weekly-wrap%2Fother'])('rejects an unsafe article slug: %s', async slug => {
  rows.articles = result([{ ...story, slug }]);
  await expect(load()).resolves.toMatchObject({ stories: [], unavailable: ['stories'] });
});

test('isolates incomplete schedules and one failed stats source without exposing partial sections', async () => {
  rows.games.count = 4;
  jest.mocked(canonical.getUnifiedGoalieStatsRows).mockRejectedValue(new Error('partial stats'));
  await expect(load()).resolves.toMatchObject({
    games: [], players: [], standings: [{ pts: 2 }], stories: [{ id: 'story' }], photos: [{ id: 'photo' }],
    unavailable: ['games', 'players'],
  });
});

test('excludes unavailable media and faults on foreign matches in the schedule', async () => {
  rows.games = result([{ ...game, season_id: 'foreign' }]);
  rows.articles = result([story, { ...story, id: 'foreign', season_id: 'foreign' },
    { ...story, id: 'draft', published: false }, { ...story, id: 'future', published_at: '2999-01-01T00:00:00Z' }]);
  rows.gallery_photos = result([{ id: 'foreign', gallery_id: album.id, url: '/private.jpg', league_gallery: { ...album, is_published: false } }]);
  await expect(load()).resolves.toMatchObject({
    games: [], stories: [{ id: 'story' }], photos: [],
    unavailable: ['games'],
  });
});

test('returns every schedule page and blanks the section when a later page goes missing', async () => {
  rows.games = result(Array.from({ length: 251 }, (_, index) => ({
    ...game, id: `game-${String(index).padStart(3, '0')}`,
  })));
  const board = await load();
  expect(board.games).toHaveLength(251);
  expect(board.games.at(-1)?.id).toBe('game-250');
  expect(queries.filter(query => query.table === 'games').map(query => query.ranges[0])).toEqual([[0, 249], [250, 499]]);

  rows.games.data?.pop();
  await expect(load()).resolves.toMatchObject({ games: [], unavailable: ['games'] });
});

test('uses the configured canonical head-to-head rank for tied standings', async () => {
  jest.mocked(readPublicStandingsConfig).mockResolvedValue({ tiebreakers: ['head_to_head', 'goal_diff', 'goals_for'] });
  jest.mocked(canonical.getStandings).mockResolvedValue([
    standing,
    { ...standing, team_id: away.id, team_name: away.name, goals_for: 2, goal_differential: -1 },
  ]);
  jest.mocked(getHeadToHeadGames).mockResolvedValue([
    { home_team_id: home.id, away_team_id: away.id, home_score: 2, away_score: 4 },
  ]);
  await expect(load()).resolves.toMatchObject({
    standings: [{ team: { id: away.id }, rank: 1 }, { team: { id: home.id }, rank: 2 }],
  });
  expect(getHeadToHeadGames).toHaveBeenCalledWith(leagueId, season.id);
});

test('rejects a season belonging to another league before querying sources', async () => {
  await expect(loadCore(league, { ...season, league_id: 'foreign' }, zone)).rejects.toThrow();
  expect(createClient).not.toHaveBeenCalled();
  expect(canonical.getStandings).not.toHaveBeenCalled();
});
