import { renderToStaticMarkup } from 'react-dom/server';
import PlayoffsPage from '@/app/[leagueSlug]/playoffs/page';

const leagueId = 'd6e55507-6eae-4d94-978c-47c6c30a36f1';
const seasonId = '145ac7ee-99fb-4a50-a0b5-37f24e9991f3';
const url = 'https://hockey-life.beerleaguehockey.ca/api/public/league-pages?leagueSlug=hockey-life&page=playoffs&seasonId=' + seasonId;
const season = { id: seasonId, league_id: leagueId, name: 'Fall 2026', status: 'playoffs' };
const league = { id: leagueId, name: 'Hockey Life', slug: 'hockey-life', status: 'active', is_public: true };
const mockLeague = jest.fn();
const mockCurrent = jest.fn();
const mockSeasons = jest.fn();
const mockStandings = jest.fn();
const mockLegacy = jest.fn();
const mockHeaders = jest.fn();
const mockDraft = jest.fn();
const mockGet = jest.fn();
const originalFetch = global.fetch;

jest.mock('next/headers', () => ({ headers: () => mockHeaders(), draftMode: () => mockDraft() }));
jest.mock('@/lib/data', () => ({ getLeagueBySlug: () => mockLeague(), getCurrentSeason: () => mockCurrent(),
  getSeasons: () => mockSeasons(), getStandings: (...args: unknown[]) => mockStandings(...args) }));
jest.mock('@/lib/supabase/server', () => ({ createClient: () => mockLegacy() }));
jest.mock('@/lib/standings/public-positions', () => ({ readPublicStandingsConfig: () => null }));
jest.mock('@/components/SeasonSelector', () => ({ SeasonSelector: () => null }));
jest.mock('@/components/playoffs/PlayoffPreviewPanel', () => ({ PlayoffPreviewPanel: () => 'Forecast panel' }));

const uuid = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const teams = ['Upper', 'Lower'].map((name, i) => ({ id: uuid(i + 1), name, slug: name.toLowerCase(),
  divisionId: null, divisionName: null, logoUrl: null, primaryColor: null }));
const seed = (i: number) => ({ id: teams[i].id, name: teams[i].name, logoUrl: null });
const selectedSeason = { id: seasonId, name: season.name, status: season.status };
const series = { id: uuid(3), highSeed: seed(0), lowSeed: seed(1), divisionId: null, divisionName: null,
  roundNumber: 1, seriesNumber: 1, winnerId: null, highSeedWins: 0, lowSeedWins: 0, status: 'in_progress',
  nextGame: { id: uuid(4), scheduledAt: '2099-12-11T03:15:00Z', location: 'Ice Pad' } };
const fixture = { schemaVersion: 1, page: 'playoffs', league: { id: leagueId, name: league.name, slug: league.slug },
  selectedSeason, seasons: [selectedSeason], teams, divisions: [], standings: [], series: [series,
    { ...series, id: uuid(5), roundNumber: 2, highSeed: null, lowSeed: null, nextGame: null, status: 'pending' }],
  previewConfig: { useDivisionPlayoffs: false, playoffTeamsTotal: null, playoffTeamsPerDivision: null } };

async function render(query: { season?: string; preview?: string } = {}, slug = league.slug) {
  return renderToStaticMarkup(await PlayoffsPage({ params: Promise.resolve({ leagueSlug: slug }), searchParams: Promise.resolve(query) }));
}
function respond(body: unknown, status = 200) { mockGet.mockImplementation(() => Promise.resolve(Response.json(body, { status }))); }
beforeEach(() => {
  jest.resetAllMocks(); global.fetch = mockGet;
  mockLeague.mockResolvedValue(league); mockCurrent.mockResolvedValue(season); mockSeasons.mockResolvedValue([season]);
  mockHeaders.mockResolvedValue(new Headers()); mockDraft.mockResolvedValue({ isEnabled: false }); mockStandings.mockResolvedValue([]);
  const empty = { data: [], error: null, select: () => empty, eq: () => empty, not: () => empty,
    limit: () => empty, order: () => empty };
  mockLegacy.mockResolvedValue({ from: () => empty }); respond(fixture);
});
afterEach(() => { global.fetch = originalFetch; });

it.each(['ordinary-organization-preview.vercel.app', 'hockey-life.beerleaguehockey.ca'])('renders the same published bracket on %s', async host => {
  mockHeaders.mockResolvedValue(new Headers({ host, 'x-forwarded-host': 'untrusted.invalid' }));
  const html = await render();
  expect(mockGet).toHaveBeenCalledTimes(1);
  expect(mockGet).toHaveBeenCalledWith(url, { method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error', signal: expect.any(AbortSignal) });
  expect(html).toContain('Upper'); expect(html).toContain('Lower'); expect(html).toContain('Dec 10, 10:15 PM');
  expect(html).toContain(`/hockey-life/games/${uuid(4)}`); expect(html.match(/>TBD</g)).toHaveLength(2);
  expect(html).not.toContain(' Champions'); expect(html).not.toContain('BYE');
  expect(html).toContain('Forecast panel'); expect(mockLegacy).not.toHaveBeenCalled(); expect(mockStandings).not.toHaveBeenCalled();
});

describe('published Fall archive after the season changes', () => {
  const fall = { ...season, status: 'completed', start_date: '2026-09-01', champion_team_id: teams[1].id };
  const winter = { ...season, id: uuid(6), name: 'Winter 2027', status: 'active', start_date: '2027-01-01' };
  const completed = { ...selectedSeason, status: 'completed' };
  const final = { ...series, id: uuid(5), roundNumber: 2, status: 'completed', nextGame: null,
    lowSeedWins: 1, winnerId: teams[1].id };
  const opponents = ['East', 'West'].map((name, i) => ({ ...teams[i], name, id: uuid(i + 7), slug: name.toLowerCase() }));
  const semifinals = opponents.map(({ id, name, logoUrl }, i) => ({ ...series, id: uuid(i + 9), seriesNumber: i + 1,
    highSeed: seed(i), lowSeed: { id, name, logoUrl }, highSeedWins: 1, winnerId: teams[i].id, status: 'completed', nextGame: null }));
  const archive = { ...fixture, selectedSeason: completed, teams: [...teams, ...opponents], series: [final, ...semifinals],
    seasons: [{ id: winter.id, name: winter.name, status: winter.status }, completed] };

  beforeEach(() => {
    mockCurrent.mockResolvedValue(winter);
    mockSeasons.mockResolvedValue([winter, fall]);
    respond(archive);
  });

  it('renders the published rounds and final winner only for an explicit Fall selection', async () => {
    const html = await render({ season: seasonId });
    expect(html).not.toContain('Playoff bracket not yet generated');
    expect(html).toContain('Official Bracket');
    expect(html).toMatch(/Fall 2026 Champions<\/p><p[^>]*>Lower<\/p>/);
    expect(html).toMatch(/Semifinals.*East.*West.*Championship.*Upper.*Lower/);
    expect(html).not.toMatch(/Forecast panel|Next Game|TBD/);
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledWith(url, { method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error', signal: expect.any(AbortSignal) });
    expect(mockLegacy).not.toHaveBeenCalled(); expect(mockStandings).not.toHaveBeenCalled();
  });

  it('uses the published high-seed winner when no separate season champion is recorded', async () => {
    mockSeasons.mockResolvedValue([winter, { ...fall, champion_team_id: null }]);
    respond({ ...archive, series: [...semifinals, { ...final, winnerId: teams[0].id, highSeedWins: 2 }] });
    expect(await render({ season: seasonId })).toMatch(/Fall 2026 Champions<\/p><p[^>]*>Upper<\/p>/);
  });

  it.each([
    ['empty archive', []],
    ['still playing a semifinal', [series, semifinals[1], final]],
    ['no final', semifinals],
    ['two finals', [...archive.series, { ...final, id: uuid(11), seriesNumber: 2 }]],
    ['unfinished final', [...semifinals, { ...final, status: 'pending', winnerId: null }]],
    ['missing winner', [...semifinals, { ...final, winnerId: null }]],
    ['non-participant winner', [{ ...final, winnerId: opponents[0].id }]],
    ['missing opponent', [{ ...final, highSeed: null }]],
    ['identical finalists', [{ ...final, highSeed: final.lowSeed }]],
    ['contradictory wins', [{ ...final, highSeedWins: 2 }]],
    ['winner disagrees with season champion', [{ ...final, winnerId: teams[0].id, highSeedWins: 2 }]],
  ] as const)('withholds an invalid archived result: %s', async (_label, rows) => {
    respond({ ...archive, series: rows });
    const html = await render({ season: seasonId });
    expect(html).toContain('temporarily unavailable');
    expect(html).not.toMatch(/Champions|Upper|Lower|Forecast panel|not yet generated/);
    expect(mockLegacy).not.toHaveBeenCalled();
  });

  it('keeps the unqualified page on Winter', async () => {
    const html = await render();
    expect(mockStandings).toHaveBeenCalledWith(leagueId, winter.id);
    expect(mockGet).not.toHaveBeenCalled();
    expect(html).toContain('Forecast panel'); expect(html).not.toMatch(/Champions|Official Bracket/);
  });

  it.each([
    ['Fall not visible', () => mockSeasons.mockResolvedValue([winter])],
    ['Fall not completed', () => mockSeasons.mockResolvedValue([winter, season])],
    ['Fall owned by another league', () => mockSeasons.mockResolvedValue([winter, { ...fall, league_id: uuid(12) }])],
    ['no current season', () => mockCurrent.mockResolvedValue(null)],
    ['Fall still current', () => mockCurrent.mockResolvedValue(fall)],
    ['current season not visible', () => mockSeasons.mockResolvedValue([fall])],
    ['current season predates Fall', () => {
      const prior = { ...winter, start_date: '2026-01-01' };
      mockCurrent.mockResolvedValue(prior); mockSeasons.mockResolvedValue([prior, fall]);
    }],
    ['foreign current season', () => mockCurrent.mockResolvedValue({ ...winter, league_id: uuid(12) })],
    ['private league', () => mockLeague.mockResolvedValue({ ...league, is_public: false })],
    ['hidden schedule', () => mockLeague.mockResolvedValue({ ...league, settings: { website: { visiblePages: { schedule: false } } } })],
    ['editor frame', () => mockHeaders.mockResolvedValue(new Headers({ 'sec-fetch-dest': 'iframe' }))],
  ] as const)('never falls through to the default or anonymous reader: %s', async (_label, setup) => {
    setup();
    expect(await render({ season: seasonId })).toContain('not published on this page');
    expect(mockGet).not.toHaveBeenCalled(); expect(mockLegacy).not.toHaveBeenCalled(); expect(mockStandings).not.toHaveBeenCalled();
  });

  it('does not substitute the old in-progress publication for a completed bracket', async () => {
    respond(fixture);
    const html = await render({ season: seasonId });
    expect(html).toContain('temporarily unavailable');
    expect(html).not.toMatch(/Next Game|Upper|Forecast panel|not yet generated/);
    expect(mockLegacy).not.toHaveBeenCalled();
  });
});

it.each(['playoffs', 'schedule'])('hides the entire scoped result when %s is disabled', async key => {
  mockLeague.mockResolvedValue({ ...league, settings: { website: { visiblePages: { [key]: false } } } });
  const html = await render();
  expect(html).toContain('not published on this page'); expect(html).not.toMatch(/Upper|Forecast panel|temporarily unavailable|href=.*schedule/);
  expect(mockGet).not.toHaveBeenCalled(); expect(mockStandings).not.toHaveBeenCalled(); expect(mockLegacy).not.toHaveBeenCalled();
});
it('does not expose projected seeding when standings are hidden', async () => {
  mockLeague.mockResolvedValue({ ...league, settings: { website: { visiblePages: { standings: false } } } });
  const html = await render(); expect(html).toContain('Upper'); expect(html).not.toContain('Forecast panel');
});
it.each([
  ['private league', () => mockLeague.mockResolvedValue({ ...league, is_public: false })],
  ['inactive league', () => mockLeague.mockResolvedValue({ ...league, status: 'draft' })],
  ['not in playoffs', () => mockCurrent.mockResolvedValue({ ...season, status: 'active' })],
  ['wrong season owner', () => mockSeasons.mockResolvedValue([{ ...season, league_id: uuid(7) }])],
  ['season not visible', () => mockSeasons.mockResolvedValue([])],
  ['malformed settings', () => mockLeague.mockResolvedValue({ ...league, settings: { website: { visiblePages: { schedule: 'false' } } } })],
  ['custom navigation omits schedule', () => mockLeague.mockResolvedValue({ ...league, settings: { website: { navItems: [{ href: '/playoffs' }] } } })],
  ['draft', () => mockDraft.mockResolvedValue({ isEnabled: true })],
  ['editor frame', () => mockHeaders.mockResolvedValue(new Headers({ 'sec-fetch-dest': 'iframe' }))],
] as const)('withholds the bracket and forecast: %s', async (_label, setup) => {
  setup(); const html = await render(); expect(html).toContain('not published on this page');
  expect(html).not.toMatch(/Upper|Forecast panel/); expect(mockGet).not.toHaveBeenCalled(); expect(mockLegacy).not.toHaveBeenCalled();
});
it.each([{ preview: 'true' }, { season: 'other' }])('does not use an editor or fallback selection: %o', async query => {
  expect(await render(query)).toContain('not published on this page'); expect(mockGet).not.toHaveBeenCalled();
});
it('treats denial from the canonical subscription gate as unpublished', async () => {
  respond({ error: { code: 'LEAGUE_NOT_FOUND' } }, 404);
  expect(await render()).toContain('not published on this page'); expect(mockLegacy).not.toHaveBeenCalled();
});
it('only calls a verified zero-series response empty', async () => {
  respond({ ...fixture, series: [] }); expect(await render({ season: seasonId })).toContain('No official playoff series');
});
it.each([
  ['wrong league ID', { league: { ...fixture.league, id: uuid(7) } }],
  ['wrong slug', { league: { ...fixture.league, slug: 'other' } }],
  ['wrong season', { selectedSeason: { ...selectedSeason, id: uuid(7) }, seasons: [{ ...selectedSeason, id: uuid(7) }] }],
  ['foreign page', { page: 'teams' }], ['malformed series', { series: null }], ['extra field', { privateNotes: 'never show' }],
  ['ineligible season', { selectedSeason: { ...selectedSeason, status: 'completed' } }],
  ['unlisted team', { teams: [] }], ['unfinished winner', { series: [{ ...series, winnerId: teams[0].id }] }],
])('fails closed on %s', async (_label, overrides) => {
  respond({ ...fixture, ...(overrides as object) }); const html = await render(); expect(html).toContain('temporarily unavailable');
  expect(html).not.toMatch(/Upper|never show|Forecast panel|not yet generated/); expect(mockLegacy).not.toHaveBeenCalled();
});
it.each(['upstream error', 'timeout', 'invalid JSON', 'season lookup'])('keeps %s distinct from empty and hidden', async failure => {
  if (failure === 'timeout') mockGet.mockRejectedValue(new Error('timeout'));
  if (failure === 'upstream error') respond({}, 503);
  if (failure === 'invalid JSON') mockGet.mockResolvedValue(new Response('bad json'));
  if (failure === 'season lookup') mockCurrent.mockRejectedValue(new Error('lookup failed'));
  const html = await render(); expect(html).toContain('temporarily unavailable'); expect(html).not.toMatch(/No official playoff series|not published|Forecast panel/);
});
it('keeps an unfilled final slot TBD after the first finalist advances', async () => {
  respond({ ...fixture, series: [series, { ...fixture.series[1], highSeed: seed(0) }] });
  const html = await render(); expect(html.match(/>TBD</g)).toHaveLength(1); expect(html).not.toMatch(/BYE| Champions/);
});
it.each(['other tenant', 'other season'])('leaves %s on the original reader', async kind => {
  const otherSeason = { ...season, id: uuid(7), status: 'completed' };
  if (kind === 'other season') mockSeasons.mockResolvedValue([season, otherSeason]);
  else mockLeague.mockResolvedValue({ ...league, slug: 'other', id: uuid(8) });
  const html = await render(kind === 'other season' ? { season: otherSeason.id } : {}, kind === 'other tenant' ? 'other' : league.slug);
  expect(html).toContain('Playoff bracket not yet generated'); expect(mockLegacy).toHaveBeenCalledTimes(1); expect(mockGet).not.toHaveBeenCalled();
});

it('keeps the known non-Fall default bracket and forecast when the season list fails', async () => {
  const current = { ...season, id: uuid(7), name: 'Spring 2026' };
  mockCurrent.mockResolvedValue(current);
  mockSeasons.mockResolvedValueOnce([current]).mockRejectedValueOnce(new Error('list failed'));
  const row = { id: uuid(8), round_number: 1, series_number: 1, status: 'pending',
    high_seed_id: teams[0].id, low_seed_id: teams[1].id, high_seed: { name: 'Spring A' },
    low_seed: { name: 'Spring B' }, high_seed_wins: 0, low_seed_wins: 0 };
  const eq = jest.fn();
  const from = jest.fn((table: string) => {
    const query = { data: table === 'playoff_series' ? [row] : [], error: null,
      select: () => query, eq: (...args: unknown[]) => { eq(...args); return query; },
      limit: () => query, order: () => query, not: () => query };
    return query;
  });
  mockLegacy.mockResolvedValue({ from });
  const expected = await render();
  for (const text of ['Spring A', 'Spring B', 'Forecast panel']) expect(expected).toContain(text);
  jest.clearAllMocks();
  expect(await render()).toBe(expected);
  expect(mockCurrent).toHaveBeenCalledTimes(1); expect(mockSeasons).toHaveBeenCalledTimes(1);
  expect(from.mock.calls.flat()).toEqual(['playoff_series', 'playoff_series', 'games']);
  expect(eq.mock.calls.filter(([key]) => key === 'season_id')).toEqual([['season_id', current.id], ['season_id', current.id]]);
  expect(mockGet).not.toHaveBeenCalled();
});
it.each(['Fall default', 'unknown default', 'both lookups failed', 'explicit Fall with non-Fall default'])(
  'keeps a failed season list unavailable: %s', async kind => {
    mockSeasons.mockRejectedValue(new Error('list failed'));
    if (kind === 'unknown default') mockCurrent.mockResolvedValue(null);
    if (kind === 'both lookups failed') mockCurrent.mockRejectedValue(new Error('current failed'));
    if (kind === 'explicit Fall with non-Fall default') mockCurrent.mockResolvedValue({ ...season, id: uuid(7) });
    const html = await render(kind === 'explicit Fall with non-Fall default' ? { season: seasonId } : {});
    expect(html).toContain('temporarily unavailable'); expect(html).not.toMatch(/Forecast panel|not published|not yet generated/);
    expect(mockCurrent).toHaveBeenCalledTimes(1); expect(mockSeasons).toHaveBeenCalledTimes(1);
    expect(mockGet).not.toHaveBeenCalled(); expect(mockLegacy).not.toHaveBeenCalled();
  },
);
it('does not call missing current-season eligibility a verified empty bracket', async () => {
  mockCurrent.mockResolvedValue(null);
  const html = await render({ season: seasonId }); expect(html).toContain('not published on this page');
  expect(mockGet).not.toHaveBeenCalled(); expect(mockLegacy).not.toHaveBeenCalled();
});
it('rejects a malformed website visibility container before fetch', async () => {
  mockLeague.mockResolvedValue({ ...league, settings: { website: 'malformed' } });
  expect(await render()).toContain('not published on this page'); expect(mockGet).not.toHaveBeenCalled();
});
