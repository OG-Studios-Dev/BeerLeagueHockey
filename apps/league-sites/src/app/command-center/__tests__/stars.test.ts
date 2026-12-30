import { assertStrictCompleteResult } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { findApprovedPlayerArtwork, loadPlayerArtworkManifest, PLAYER_ARTWORK_LEAGUE_ID } from '../artwork';
import { loadWeeks } from '../stars';
import type { Game, Player } from '../types';

jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/data', () => ({
  assertStrictCompleteResult: jest.fn((data: unknown[], count: number, error: unknown) => {
    if (error || data?.length !== count) throw new Error('Incomplete public read');
  }),
}));
jest.mock('../artwork', () => ({
  PLAYER_ARTWORK_LEAGUE_ID: 'd6e55507-6eae-4d94-978c-47c6c30a36f1',
  findApprovedPlayerArtwork: jest.fn(),
  loadPlayerArtworkManifest: jest.fn(),
}));

const league = PLAYER_ARTWORK_LEAGUE_ID;
const season = 'season-a';
const zone = 'America/Toronto';
const due = '2026-10-24T00:00:00Z';
const club = { id: 'club', name: 'Club', logo: null, color: null };
const star = (id: string, points: number) => ({
  playerId: id, name: `Printed ${id}`, teamName: 'Printed Club',
  goals: points, assists: 0, points, photoUrl: 'https://example.com/issue-portrait',
  reason: 'Editorial field',
});
const issue = (overrides: Record<string, unknown> = {}) => ({
  league_id: league, season_id: season, article_id: 'issue-a', status: 'published',
  published_at: due, period_start: '2026-10-19', period_end: '2026-10-25',
  gameIds: ['first-this-week', 'second-this-week'],
  stars: [star('first', 1), star('second', 4), star('third', 3)],
  ...overrides,
});
const article = (overrides: Record<string, unknown> = {}) => ({
  id: 'issue-a', league_id: league, season_id: null, slug: 'printed-issue',
  published: true, published_at: due, type: 'weekly_wrap', ...overrides,
});
const game = (id: string, at: string, status: Game['status'] = 'final'): Game => ({
  id, at, status, away: club, home: club, venue: null, awayScore: 1, homeScore: 2, type: 'regular',
});
const player = (id: string, avatar: string | null): Player => ({
  id, avatar, name: 'Current name', teams: [], skater: true, goalie: false,
  gp: null, g: null, a: null, pts: null, ggp: null, ga: null, gaa: null,
});

const games = [
  game('older', '2026-10-02T01:30:00Z'),
  game('first-this-week', '2026-10-22T23:00:00Z'),
  game('second-this-week', '2026-10-23T02:00:00Z'),
  game('scheduled', '2026-10-28T02:00:00Z', 'scheduled'),
  game('pending', '2026-10-29T02:00:00Z', 'pending'),
  game('live', '2026-10-30T02:00:00Z', 'live'),
  game('future', '2026-12-11T02:00:00Z'),
];

function database(editions: unknown[], articles: unknown[], editionCount = editions.length) {
  function query(data: unknown[], count = data.length) {
    const builder = {
      select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
      lte: jest.fn().mockReturnThis(), in: jest.fn().mockReturnThis(), or: jest.fn().mockReturnThis(),
      then: (resolve: (result: unknown) => unknown) => Promise.resolve({ data, count, error: null }).then(resolve),
    };
    return builder;
  }
  const editionsQuery = query(editions, editionCount);
  const articlesQuery = query(articles);
  const from = jest.fn((table: string) => {
    if (table === 'newspaper_editions') return editionsQuery;
    if (table === 'articles') return articlesQuery;
    throw new Error(`Unexpected table ${table}`);
  });
  (createClient as jest.Mock).mockResolvedValue({ from });
  return { editionsQuery, articlesQuery, from };
}

const load = (players: Player[] = []) => loadWeeks(league, season, zone, games, players);

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-01T12:00:00Z') });
  jest.clearAllMocks();
  (loadPlayerArtworkManifest as jest.Mock).mockResolvedValue({ entries: [] });
  (findApprovedPlayerArtwork as jest.Mock).mockReturnValue(null);
});

afterEach(() => jest.useRealTimers());

test('joins public news, preserves print order, and shows only real past game weeks', async () => {
  const { editionsQuery, articlesQuery } = database([issue()], [article()]);
  (findApprovedPlayerArtwork as jest.Mock).mockReturnValue({ imageUrl: 'https://example.com/approved.webp' });
  const portrait = 'https://example.com/current-portrait';
  const result = await load([player('first', portrait), player('second', portrait)]);
  expect(result).toEqual([
    {
      label: 'Week 2', day: '2026-10-22', articleId: 'issue-a',
      url: 'https://hockey-life.beerleaguehockey.ca/hockey-life/news/printed-issue',
      stars: [
        { id: 'first', name: 'Printed first', team: 'Printed Club', g: 1, a: 0, pts: 1, artwork: 'https://example.com/approved.webp', goalie: false },
        { id: 'second', name: 'Printed second', team: 'Printed Club', g: 4, a: 0, pts: 4, artwork: null, goalie: false },
        { id: 'third', name: 'Printed third', team: 'Printed Club', g: 3, a: 0, pts: 3, artwork: null, goalie: false },
      ],
    },
    { label: 'Week 1', day: '2026-10-01', articleId: null, url: null, stars: [] },
  ]);
  expect(findApprovedPlayerArtwork).toHaveBeenCalledTimes(1);
  expect(findApprovedPlayerArtwork).toHaveBeenCalledWith({ entries: [] }, league, 'first', portrait);
  expect(editionsQuery.select).toHaveBeenCalledWith(
    'league_id,season_id,period_start,period_end,article_id,status,published_at,stars:edition_json->stars,gameIds:edition_json->source->gameIds',
    { count: 'exact' },
  );
  expect(editionsQuery.eq).toHaveBeenCalledWith('edition_json->>status', 'published');
  expect(articlesQuery.in).toHaveBeenCalledWith('id', ['issue-a']);
});

test.each([
  { published: false }, { league_id: 'other-league' }, { season_id: 'other-season' },
  { published_at: null }, { published_at: '2026-12-01T00:00:00Z' }, { id: 'another-article' },
  { type: 'private' },
])('omits awards when the companion article is ineligible (%j)', async (overrides) => {
  database([issue()], [article(overrides)]);
  expect((await load()).every((week) => week.stars.length === 0 && week.url === null)).toBe(true);
  expect(loadPlayerArtworkManifest).not.toHaveBeenCalled();
});

test('a draft or future edition cannot count toward a duplicate week', async () => {
  database([issue(), issue({ status: 'draft' }), issue({ published_at: '2026-12-01T00:00:00Z' })], [article({ season_id: season })]);
  const avatar = 'https://example.com/current-portrait';
  expect((await load([player('first', avatar)]))[0]?.stars[0]?.artwork).toBeNull();
  expect(findApprovedPlayerArtwork).toHaveBeenCalledWith({ entries: [] }, league, 'first', avatar);
});

test('rejects two eligible editions for the same league-local week', async () => {
  database(
    [issue(), issue({ article_id: 'issue-b', period_start: '2026-10-21' })],
    [article(), article({ id: 'issue-b', slug: 'another-issue' })],
  );
  await expect(load()).rejects.toThrow(/duplicate/i);
});

test.each([
  { stars: [star('first', 1)] },
  { stars: [star('first', 1), star('second', -1), star('third', 3)] },
  { stars: [star('first', 1), star('first', 4), star('third', 3)] },
  { period_start: '2026-10-32' },
])('rejects malformed counted data (%j)', async (overrides) => {
  database([issue(overrides)], [article()]);
  await expect(load()).rejects.toThrow(/invalid/i);
});

test('rejects incomplete reads rather than returning partial results', async () => {
  database([issue()], [article()], 2);
  await expect(load()).rejects.toThrow('Incomplete public read');
  expect(assertStrictCompleteResult).toHaveBeenCalled();
});

test('rejects a public issue that cannot be matched to a real game week', async () => {
  database([issue({ period_start: '2026-10-12', period_end: '2026-10-18' })], [article()]);
  await expect(load()).rejects.toThrow(/invalid/i);
});

test('matches a public news issue by exact ID and uses only finals to date a week', async () => {
  database([issue({ gameIds: ['second-this-week'] })], [article({ type: 'news' })]);
  const laterLiveGame = game('later-live', '2026-10-24T22:00:00Z', 'live');
  const result = await loadWeeks(league, season, zone, [...games, laterLiveGame], []);
  expect(result.map(({ day, articleId }) => ({ day, articleId }))).toEqual([
    { day: '2026-10-22', articleId: 'issue-a' },
    { day: '2026-10-01', articleId: null },
  ]);
});

test.each([
  { gameIds: undefined },
  { gameIds: 'first-this-week' },
  { gameIds: [] },
  { gameIds: ['first-this-week', 2] },
  { gameIds: ['first-this-week', ' '] },
  { gameIds: ['first-this-week', 'first-this-week'] },
  { gameIds: ['first-this-week', 'unknown'] },
  { gameIds: ['first-this-week', 'older'] },
  { gameIds: ['first-this-week', 'earlier-in-same-week'] },
  { gameIds: ['first-this-week', 'scheduled-in-period'] },
  { gameIds: ['first-this-week', 'pending-in-period'] },
  { gameIds: ['first-this-week', 'live-in-period'] },
])('rejects invalid edition game IDs even when the period matches (%j)', async (overrides) => {
  database([issue({ period_start: '2026-10-21', ...overrides })], [article()]);
  const extraGames = [
    game('earlier-in-same-week', '2026-10-20T22:00:00Z'),
    game('scheduled-in-period', '2026-10-23T22:00:00Z', 'scheduled'),
    game('pending-in-period', '2026-10-23T22:00:00Z', 'pending'),
    game('live-in-period', '2026-10-23T22:00:00Z', 'live'),
  ];
  await expect(loadWeeks(league, season, zone, [...games, ...extraGames], [])).rejects.toThrow(/invalid/i);
});

test.each(['2026-10-24T12:00:00Z', '2026-10-24T22:00:00Z'])(
  'rejects an edition referencing a final that is not in the past (%s)', async (at) => {
    jest.setSystemTime(new Date('2026-10-24T12:00:00Z'));
    const laterFinal = game('later-final', at);
    database([issue({ gameIds: ['first-this-week', laterFinal.id] })], [article()]);
    await expect(loadWeeks(league, season, zone, [...games, laterFinal], [])).rejects.toThrow(/invalid/i);
  },
);

test.each([{ gameIds: ['older', 'first-this-week'] }, { gameIds: ['first-this-week'] }])(
  'rejects a period spanning two final game weeks (%j)', async ({ gameIds }) => {
    database([issue({ period_start: '2026-09-30', gameIds })], [article()]);
    await expect(load()).rejects.toThrow(/invalid/i);
  },
);
