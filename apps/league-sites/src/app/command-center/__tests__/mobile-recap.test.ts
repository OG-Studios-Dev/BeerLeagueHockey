import { headers } from 'next/headers';
import { getLeagueBySlug, getSeasons, hasPlatformSubscription } from '@/lib/data';
import type { League, Season } from '@/lib/types';
import { PLAYER_ARTWORK_LEAGUE_ID } from '../artwork';
import { loadCore } from '../core';
import CommandCenter from '../page';
import { loadWeeks } from '../stars';
import type { Board, Game, Player, Standing } from '../types';

jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('next/headers', () => ({ headers: jest.fn() }));
jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); } }));
jest.mock('@/lib/data', () => ({
  getLeagueBySlug: jest.fn(), getSeasons: jest.fn(), hasPlatformSubscription: jest.fn(),
}));
jest.mock('../core', () => ({ loadCore: jest.fn() }));
jest.mock('../stars', () => ({ loadWeeks: jest.fn() }));
jest.mock('../Dashboard', () => ({ Dashboard: () => null }));
jest.mock('../dashboard.css', () => ({}));
jest.mock('../panels.css', () => ({}));
jest.mock('../media.css', () => ({}));
jest.mock('../mobile.css', () => ({}), { virtual: true });

const league = {
  id: PLAYER_ARTWORK_LEAGUE_ID, slug: 'hockey-life', status: 'active', timezone: 'America/Toronto',
} as League;

const winter: Season = {
  id: 'winter', name: 'Winter', league_id: league.id, status: 'active', is_current: true,
  start_date: '2027-01-07', end_date: '2027-04-01',
};
const fall: Season = {
  ...winter, id: 'fall', name: 'Fall', status: 'completed', is_current: false,
  start_date: '2026-09-01', end_date: '2026-12-20',
};
const summer: Season = {
  ...fall, id: 'summer', name: 'Summer', start_date: '2026-05-01', end_date: '2026-08-01',
};
const home = { id: 'home', name: 'Home', logo: null, color: null };
const away = { ...home, id: 'away', name: 'Away' };
const upcoming: Game = {
  id: 'opener', at: '2027-01-07T19:00:00Z', type: 'regular', status: 'scheduled',
  venue: null, home, away, homeScore: null, awayScore: null,
};
const final: Game = {
  ...upcoming, id: 'final', at: '2026-12-20T19:00:00Z', status: 'final', homeScore: 3, awayScore: 1,
};
const core = {
  games: [upcoming], standings: [] as Standing[], players: [] as Player[], stories: [], photos: [],
  unavailable: [] as string[],
};
const zeroPlayer: Player = {
  id: 'player', name: 'Player', avatar: null, teams: [], skater: true, goalie: false,
  gp: 0, g: 0, a: 0, pts: 0, ggp: null, ga: null, gaa: null,
};
const primaryWeeks = [{ label: 'Week 1', day: '', articleId: null, url: null, stars: [] }];
const recapWeeks = [{ ...primaryWeeks[0], label: 'Week 12' }];
const priorCore = { ...core, games: [final] };
const current = jest.mocked(loadCore);
const weeks = jest.mocked(loadWeeks);
const catalog = jest.mocked(getSeasons);
const originalStage = process.env.VERCEL_ENV;

async function render(season?: string | string[]) {
  const element = await CommandCenter({ searchParams: Promise.resolve({ season }) });
  return element.props as { data: Board; recap?: Board };
}

beforeEach(() => {

  jest.resetAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-30T18:00:00Z'));
  process.env.VERCEL_ENV = 'production';
  jest.mocked(headers).mockResolvedValue(new Headers({
    host: 'hockey-life.beerleaguehockey.ca', 'x-hockey-life-command-center': '1',
  }) as Awaited<ReturnType<typeof headers>>);
  jest.mocked(getLeagueBySlug).mockResolvedValue(league);
  jest.mocked(hasPlatformSubscription).mockResolvedValue(true);
  catalog.mockResolvedValue([
    summer, { ...fall, id: 'foreign', league_id: 'foreign', start_date: '2026-12-21' },
    { ...fall, id: 'baseline', name: 'Historical Career Baseline (Pre-BLH)', start_date: '2026-12-21' },
    { ...fall, id: 'future', start_date: '2027-05-01', end_date: '2027-08-01' }, fall, winter,
  ]);
  current.mockImplementation(async (_league, season) => season.id === winter.id
    ? { ...core, players: [zeroPlayer], unavailable: [] }
    : priorCore);
  weeks.mockImplementation(async (_league, season) => season === winter.id ? primaryWeeks : recapWeeks);
});

afterEach(() => {

  jest.restoreAllMocks();
  if (originalStage === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = originalStage;
});

it.each(['active', 'upcoming'] as const)('passes a separate most recent visible recap for a pre-opening %s season', async status => {
  catalog.mockResolvedValue((await getSeasons(league.id)).map(row => row.id === winter.id ? { ...row, status } : row));
  const { data, recap } = await render();
  expect(data).toMatchObject({ season: { id: winter.id }, games: [upcoming], players: [zeroPlayer], weeks: primaryWeeks });
  expect(recap).toMatchObject({ season: { id: fall.id }, games: [final], weeks: recapWeeks, seasons: data.seasons });
  expect(current.mock.calls.map(([, season]) => season.id)).toEqual([winter.id, fall.id]);
  expect(await render(winter.id)).toEqual({ data, recap });
  expect(current).toHaveBeenNthCalledWith(1, league, expect.objectContaining({ id: winter.id }), 'America/Toronto');
  expect(current).toHaveBeenNthCalledWith(2, league, fall, 'America/Toronto', true);
});

it.each(['completed', 'active', 'upcoming'] as const)('keeps an explicit non-operational %s season as the exact primary board', async status => {
  const selected = { ...fall, status };
  catalog.mockResolvedValue([summer, selected, winter]);
  const selectedCore = { ...priorCore, games: status === 'completed' ? [final] : [upcoming] };
  current.mockResolvedValueOnce(selectedCore);
  const { data, recap } = await render(fall.id);
  expect(data).toEqual({ ...selectedCore, weeks: recapWeeks, zone: 'America/Toronto',
    seasons: [summer, selected, winter].map(({ id, name }) => ({ id, name })),
    season: { id: fall.id, name: fall.name } });
  expect(recap).toBeUndefined();
  expect(current).toHaveBeenCalledTimes(1);
});

it('keeps the existing guard for an inaccessible explicit season', async () => {
  await expect(render('foreign')).rejects.toThrow('not found');
  expect(current).not.toHaveBeenCalled();
});

it.each<[string, Partial<typeof core>]>([
  ['no games', { games: [] }],
  ['empty failed schedule', { games: [], unavailable: ['games'] }],
  ['unknown player stats', { unavailable: ['players'] }],
  ['unknown standings', { unavailable: ['standings'] }],
  ['unknown stories', { unavailable: ['stories'] }],
  ['unknown current photos', { unavailable: ['photos'] }],
  ['elapsed scheduled game', { games: [{ ...upcoming, at: final.at }, upcoming] }],
  ['live game', { games: [{ ...upcoming, status: 'live' }, upcoming] }],
  ['pending verification', { games: [{ ...upcoming, status: 'pending' }, upcoming] }],
  ['final game', { games: [final, upcoming] }],
  ['recorded player stats', { players: [{ ...zeroPlayer, ggp: 1 }] }],
  ['recorded standings', { standings: [{ team: home, rank: 1, gp: 1, w: 0, l: 1, t: 0, gf: 0, ga: 1, pts: 0 }] }],
])('skips the secondary read with %s', async (_label, changes) => {
  current.mockResolvedValueOnce({ ...core, ...changes });
  const { data, recap } = await render();
  expect(data).toMatchObject(changes);
  expect(recap).toBeUndefined();
  expect(current).toHaveBeenCalledTimes(1);
});

it('preserves the primary stars error without reading a recap', async () => {
  weeks.mockRejectedValueOnce(new Error('primary weeks failed'));
  const { data, recap } = await render();
  expect(data).toMatchObject({ season: { id: winter.id }, weeks: [], unavailable: ['stars'] });
  expect(recap).toBeUndefined();
  expect(current).toHaveBeenCalledTimes(1);
});

it.each<[string, Partial<typeof core>]>([
  ['no finals', { games: [] }],
  ['only a future final', { games: [{ ...final, at: upcoming.at }] }],
  ['mixed finals and upcoming games', { games: [final, upcoming] }],
  ['mixed finals and live games', { games: [final, { ...final, id: 'live', status: 'live' }] }],
  ['mixed finals and pending games', { games: [final, { ...final, id: 'pending', status: 'pending' }] }],
  ['unknown schedule', { unavailable: ['games'] }],
  ['unknown players', { unavailable: ['players'] }],
])('omits a recap with %s and does not try an older season', async (_label, changes) => {
  current.mockImplementation(async (_league, season) => season.id === winter.id ? core : { ...priorCore, ...changes });
  const { data, recap } = await render();
  expect(data).toMatchObject({ season: { id: winter.id }, games: [upcoming], weeks: primaryWeeks, unavailable: [] });
  expect(recap).toBeUndefined();
  expect(current.mock.calls.map(([, season]) => season.id)).toEqual([winter.id, fall.id]);
  expect(weeks).toHaveBeenCalledTimes(1);
});

it.each([
  ['end date on opening day', '2027-01-07', final.at, false],
  ['end date after opening day', '2027-01-08', final.at, false],
  ['final on opening day before a rescheduled opener', '', '2027-01-07T07:00:00Z', false],
  ['final after opening day before a rescheduled opener', '', '2027-01-08T07:00:00Z', false],
  ['past final without an end date', '', '2027-01-07T04:00:00Z', true],
] as const)('checks archive crossover with %s', async (_label, end, at, eligible) => {
  jest.mocked(Date.now).mockReturnValue(Date.parse('2027-01-09T18:00:00Z'));
  catalog.mockResolvedValue([summer, { ...fall, end_date: end }, winter]);
  current.mockImplementation(async (_league, season) => season.id === winter.id
    ? { ...core, games: [{ ...upcoming, at: '2027-01-10T19:00:00Z' }] }
    : { ...priorCore, games: [{ ...final, at }] });
  const { recap } = await render();
  expect(recap?.season.id).toBe(eligible ? fall.id : undefined);
});

it('rejects an archive end date that crosses an opener scheduled before the catalog start', async () => {
  catalog.mockResolvedValue([summer, { ...fall, end_date: '2027-01-04' }, winter]);
  current.mockResolvedValueOnce({ ...core, games: [{ ...upcoming, at: '2027-01-03T19:00:00Z' }] });

  expect((await render()).recap).toBeUndefined();
  expect(current).toHaveBeenCalledTimes(1);
});

it.each(['core', 'weeks'])('keeps the primary board usable when recap %s rejects', async loader => {
  if (loader === 'core') {
    current.mockImplementation(async (_league, season) => {
      if (season.id === fall.id) throw new Error('recap core failed');
      return core;
    });
  } else {
    weeks.mockImplementation(async (_league, season) => {
      if (season === fall.id) throw new Error('recap weeks failed');
      return primaryWeeks;
    });
  }
  const { data, recap } = await render();
  expect(data).toMatchObject({ season: { id: winter.id }, games: [upcoming], weeks: primaryWeeks, unavailable: [] });
  expect(recap).toBeUndefined();
  expect(current).toHaveBeenCalledTimes(2);
});
