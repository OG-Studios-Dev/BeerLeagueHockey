import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { createClient as createSdkClient } from '@supabase/supabase-js';
import { previewPlayoffSeeding } from '@/lib/actions/playoffs';
import PlayoffsPage from '@/app/[leagueSlug]/playoffs/page';
import TeamsPage from '@/app/[leagueSlug]/teams/page';
import TeamPage from '@/app/[leagueSlug]/teams/[teamSlug]/page';
import HomePage from '@/app/[leagueSlug]/page';
import { GET } from '@/app/api/public/home/route';
import type { TeamStanding } from '@/lib/types';

Object.assign(globalThis, { React });
const mockLeague = { id: 'd6e55507-6eae-4d94-978c-47c6c30a36f1', slug: 'hockey-life', name: 'Hockey Life' };
const mockSeason = { id: 'season', name: 'Fall', league_id: mockLeague.id, status: 'active' };
const east = '10000000-0000-4000-8000-000000000001';
const west = '10000000-0000-4000-8000-000000000002';
let mockRows: TeamStanding[];
let mockDivisions: { id: string; name: string; league_id: string }[];
let mockSdk: ReturnType<typeof createSdkClient>;
let urls: URL[];
let meetings: ReturnType<typeof game>[];
let mockSelectedDivision: string | null;
let rules: string[];
let divisionMode: boolean;
let qualifierCount: number | null;
let evidenceFails: boolean;
let configFails: boolean;
const game = (id: string, home: string, away: string) => ({ id, league_id: mockLeague.id, season_id: mockSeason.id,
  home_team_id: home, away_team_id: away, home_score: 3, away_score: 2, game_type: 'regular', status: 'completed',
  playoff_series_id: null, location: null });
const row = (id: string, points: number, diff: number, division = east): TeamStanding => ({ team_id: id, team_name: id,
  team_logo: null, team_type: 'standard', games_played: 9, wins: 3, losses: 3, ties: 3, overtime_losses: 0,
  goals_for: 30, goals_against: 30 - diff, goal_differential: diff, points, division_id: division,
  division_name: division === east ? 'East' : 'West', streak: null, last_10: null });
jest.mock('@/lib/data', () => ({
  getLeagueBySlug: () => mockLeague, getCurrentSeason: () => mockSeason, getStandings: async () => mockRows,
  getDivisions: () => mockDivisions, hasPlatformSubscription: () => true,
  getTeamWithCaptain: (_league: string, slug: string) => ({id: slug, name: slug}),
  getTeamRoster: () => [], getTeamRosterStats: () => ({}), getTeamRivals: () => [], getSeasonGames: () => [],
  getAcceptedGameSubstitutions: () => [], getUnifiedGoalieStatsRows: () => [],
  getHomepageWeeklyGames: () => [], getRecentGames: () => [], getAllArticles: () => [], getGalleryAlbums: () => [],
  getTeams: () => mockRows.map(row => ({id: row.team_id, name: row.team_name, slug: row.team_id, division_id: row.division_id})),
  getTeamsDirectoryBumpChartData: (...args: Parameters<typeof import('@/lib/data').getTeamsDirectoryBumpChartData>) =>
    jest.requireActual<typeof import('@/lib/data')>('@/lib/data').getTeamsDirectoryBumpChartData(...args), getSeasons: () => [], getRecentPhotosForReel: () => [], getUnifiedSkaterStatsRows: () => [], getLeagueStats: () => ({}),
}));
jest.mock('@/lib/supabase/server', () => ({createClient: () => mockSdk, createServiceRoleClient: () => mockSdk}));
jest.mock('@/components/team/RivalsTaleOfTheTape', () => ({RivalsTaleOfTheTape: () => null}));
jest.mock('@/components/team/TeamLeadersSection', () => ({TeamLeadersSection: () => null}));
jest.mock('@/components/team/TeamRosterToggle', () => ({TeamRosterToggle: () => null}));
jest.mock('@/components/team/TeamPageCheckinCard', () => ({TeamPageCheckinCard: () => null}));
jest.mock('@/components/schedule/TeamScheduleList', () => ({TeamScheduleList: () => null}));
jest.mock('@/lib/actions/game-lineups', () => ({getPublishedGameTeamLineups: () => []}));
jest.mock('@/components/shared', () => ({SubscriptionWall: ({ children }: React.PropsWithChildren) => children, SectionHeading: () => null}));
jest.mock('@/lib/news/rich-text', () => ({ stripMarkdownLinks: (s: string) => s }));
jest.mock('@/components/SeasonSelector', () => ({SeasonSelector: () => null}));
jest.mock('@/components/DivisionUrlSync', () => ({ DivisionUrlSync: () => null }));
jest.mock('@/components/DivisionFilterProvider', () => ({ useDivisionFilter: () => ({selectedDivisionId: mockSelectedDivision}) }));
jest.mock('@/components/home/HomepageStoryHero', () => ({HomepageStoryHero: () => null}));
jest.mock('@/components/home/HomepageSeasonBand', () => ({HomepageSeasonBand: () => null}));
jest.mock('@/components/home/HomepageWeeklyGames', () => ({HomepageWeeklyGames: () => null}));
jest.mock('@/components/auth/LeagueLandingSignInPrompt', () => ({LeagueLandingSignInPrompt: () => null}));
jest.mock('@/components/stats/StatLeaders', () => ({StatLeaders: () => null}));
jest.mock('@/components/gallery/PhotoReelCarousel', () => () => null);

beforeEach(() => {
  mockRows = [row('A', 14, 2), row('B', 13, 2), row('C', 12, 2), row('D', 11, 2), row('FitzRays', 9, -1), row('Bad Bunny', 9, -4)];
  mockDivisions = []; mockSelectedDivision = null; urls = []; divisionMode = false; qualifierCount = 5; evidenceFails = false; configFails = false;
  rules = ['head_to_head', 'goal_diff', 'goals_for']; meetings = [game('1', 'Bad Bunny', 'FitzRays')];
  mockSdk = createSdkClient('https://standings.invalid', 'synthetic', { global: { fetch: async input => {
    const url = new URL(String(input)); urls.push(url);
    switch (url.pathname.split('/').pop()) {
      case 'leagues': return Response.json(mockLeague);
      case 'playoff_series': return Response.json([{id:'official',round_number:1,series_number:1,status:'active',high_seed_id:'p1',low_seed_id:'p2',high_seed:{name:'Stored High'},low_seed:{name:'Stored Low'},high_seed_wins:2,low_seed_wins:0}]);
      case 'standings_config': if (configFails) return Response.json({message:'failed'},{status:503});
        return Response.json({tiebreakers: rules, playoff_teams_total: qualifierCount, use_division_playoffs: divisionMode, playoff_teams_per_division: qualifierCount});
      case 'game_checkins': case 'game_availability': case 'team_rosters': case 'player_stats': return Response.json([]);
      case 'games': if (!url.searchParams.has('game_type')) return Response.json([]);
        return evidenceFails ? Response.json({ message: 'unavailable' }, {status: 503})
        : Response.json(meetings, { headers: { 'content-range': `0-${meetings.length - 1}/${meetings.length}` } });
      default: throw Error('Unexpected read: ' + url.pathname);
    }
  } }, auth: { persistSession: false, autoRefreshToken: false } });
});

async function home() {
  const html = renderToStaticMarkup(await HomePage({ params: Promise.resolve({ leagueSlug: mockLeague.slug }), searchParams: Promise.resolve({}) }));
  return [...html.matchAll(/<tr[^>]*class="[^"]*standings-row[^"]*"[^>]*>([\s\S]*?)<\/tr>/g)].map(([, tr]) => [
    tr.match(/<img[^>]* alt="([^"]+)"/)?.[1], Number(tr.match(/<span[^>]*shadow-sm[^>]*>(\d+)<\/span>/)?.[1]),
  ]);
}
async function api(division?: string, ranked = false) {
  const host = 'hockey-life.beerleaguehockey.ca';
  return GET(new NextRequest(`https://${host}/api/public/home?leagueSlug=hockey-life${division ? '&divisionId='+division : ''}${ranked ? '&schemaVersion=2' : ''}`, {headers:{host}}), { params: Promise.resolve({}) });
}
test('homepage ranks the full pool before taking five', async () => {
  expect(await home()).toEqual([['A',1],['B',2],['C',3],['D',4],['Bad Bunny',5]]);
});

type WireStanding = { team_name: string; position?: number; points: number };
test('division Home and API use the division mini-table, not a slice of the overall ranking', async () => {
  mockRows = [row('FitzRays',9,-1), row('Bad Bunny',9,-4), row('West',9,8,west)];
  mockDivisions = [east,west].map(id => ({id, name:id, league_id: mockLeague.id}));
  meetings.push(game('2','FitzRays','West'),game('3','FitzRays','West'),game('4','West','Bad Bunny'));
  expect(await home()).toEqual([['Bad Bunny',1],['FitzRays',2]]);
  for (const [division, names] of [[undefined,['FitzRays','Bad Bunny','West']], [east,['Bad Bunny','FitzRays']]] as const) {
    const result = await api(division);
    expect(result.status).toBe(200);
    const payload = await result.json();
    expect(payload.standings.map((r: WireStanding) => r.team_name)).toEqual(names);
    expect(payload.standings[0]).not.toHaveProperty('position'); // stable v1 wire shape
  }
});
test('exact ties retain competition places on Home and in the position-aware API', async () => {
  meetings = []; mockRows = [row('Z',9,2),row('A',9,2),row('B',6,5)];
  expect(await home()).toEqual([['A',1],['Z',1],['B',3]]);
  const result = await api(undefined, true);
  expect(result.status).toBe(200);
  const payload = await result.json(); expect(payload.schemaVersion).toBe(2);
  expect(payload.standings.map((r: WireStanding) => [r.team_name,r.position,r.points])).toEqual([['A',1,9],['Z',1,9],['B',3,6]]);
});

test('team hero uses the same H2H place, including a shared place', async () => {
  async function badge(teamSlug: string) {
    const html = renderToStaticMarkup(await TeamPage({params: Promise.resolve({leagueSlug: mockLeague.slug, teamSlug}), searchParams: Promise.resolve({})}));
    return html.match(/>Rank<\/span><span[^>]*>(#[0-9]+)<\/span>/)?.[1];
  }
  expect(await badge('Bad Bunny')).toBe('#5');
  meetings = []; mockRows = [row('A',9,0),row('Z',9,0)];
  expect(await badge('Z')).toBe('#1');
});

test('standalone projected cut uses H2H rather than the presentation fallback', async () => {
  const result = await previewPlayoffSeeding(mockLeague.id, mockSeason.id);
  expect(result.success).toBe(true); if (!result.success) return;
  const field = result.data.firstRound.flatMap(series => [series.highSeed,series.lowSeed]);
  expect(field.find(team => team?.rank === 5)?.teamId).toBe('Bad Bunny');
  expect(field.some(team => team?.teamId === 'FitzRays')).toBe(false);
  meetings = []; mockRows[4] = row('FitzRays',9,-4);
  expect(await previewPlayoffSeeding(mockLeague.id,mockSeason.id)).toMatchObject({ success:false, error:expect.stringMatching(/unresolved/i) });
});

test('a completed fallback season retains legacy order and makes no game-evidence read', async () => {
  mockSeason.status = 'completed';
  try {
    expect((await home()).at(-1)).toEqual(['FitzRays',5]);
    expect(urls.some(url => url.pathname.endsWith('/games'))).toBe(false);
  } finally { mockSeason.status = 'active'; }
});

test('directory page and its filtered chart use official Overall positions without changing Offense', async () => {
  mockRows = [row('FitzRays',9,-1),row('Bad Bunny',9,-4),row('West',9,8,west)];
  mockRows[0].goals_for = 34;
  mockDivisions = [east,west].map(id => ({id, name:id, league_id:mockLeague.id}));
  meetings.push(game('2','FitzRays','West'),game('3','FitzRays','West'),game('4','West','Bad Bunny'));
  const page = await TeamsPage({params: Promise.resolve({leagueSlug:mockLeague.slug}),searchParams:Promise.resolve({})});
  const overall = renderToStaticMarkup(page);
  expect(overall).toContain('FitzRays: #1 in Overall');
  expect(overall).toContain('Bad Bunny: #2 in Overall');
  mockSelectedDivision = east;
  const division = renderToStaticMarkup(page);
  expect(division).toContain('Bad Bunny: #1 in Overall');
  expect(division).toContain('FitzRays: #2 in Overall');
  expect(division).toContain('FitzRays: #1 in Offense');
  expect(urls.filter(url => url.pathname.endsWith('/games') && url.searchParams.has('game_type'))).toHaveLength(1);
});
test('evidence failure is unavailable in the Home API and projected action, not a GD fallback', async () => {
  evidenceFails = true;
  const log = jest.spyOn(console,'error').mockImplementation(() => {});
  try {
    expect((await api()).status).toBe(503);
    expect(await previewPlayoffSeeding(mockLeague.id,mockSeason.id)).toMatchObject({success:false, error:expect.stringMatching(/unavailable/)});
    await expect(home()).rejects.toThrow(/evidence/i);
  } finally { log.mockRestore(); }
});

test('exact ties in Overall occupy the same row but leave every team button reachable', async () => {
  meetings = []; mockRows = ['A','B','C'].map(id => row(id,9,0));
  const html = renderToStaticMarkup(await TeamsPage({params: Promise.resolve({leagueSlug:mockLeague.slug}), searchParams:Promise.resolve({})}));
  const buttons = [...html.matchAll(/<button[^>]*aria-label="[ABC]: #1 in Overall[^>]*style="left:(\d+)px;top:(\d+)px;width:(\d+)px/g)];
  expect(buttons).toHaveLength(3);
  const x = buttons.map(m => Number(m[1])).sort((a,b) => a-b);
  expect(new Set(buttons.map(m => m[2])).size).toBe(1);
  expect(x[1]-x[0]).toBeGreaterThanOrEqual(Number(buttons[0][3]));
  expect(x[2]-x[1]).toBeGreaterThanOrEqual(Number(buttons[0][3]));
});

test('the active projection needs a qualification rule; no implicit eight-team field', async () => {
  qualifierCount = null;
  expect(await previewPlayoffSeeding(mockLeague.id,mockSeason.id)).toMatchObject({success:false, error:expect.stringMatching(/qualif/i)});
});
test('standalone division selection projects the selected pool and withholds only its unresolved field', async () => {
  divisionMode = true; qualifierCount = 2;
  mockRows = [row('FitzRays',9,-1),row('Bad Bunny',9,-4),row('West',9,8,west),row('Other',8,0,west)];
  meetings.push(game('2','FitzRays','West'),game('3','FitzRays','West'),game('4','West','Bad Bunny'));
  expect(await previewPlayoffSeeding(mockLeague.id,mockSeason.id)).toMatchObject({success:false,error:expect.stringMatching(/select a division/i)});
  expect(await previewPlayoffSeeding(mockLeague.id,mockSeason.id,east)).toMatchObject({success:true,data:{divisionId:east,
    firstRound:[{highSeed:{teamName:'Bad Bunny',rank:1},lowSeed:{teamName:'FitzRays',rank:2}}]}});
  meetings = []; mockRows[0] = row('FitzRays',9,-4);
  expect(await previewPlayoffSeeding(mockLeague.id,mockSeason.id,east)).toMatchObject({success:false,error:expect.stringMatching(/unresolved/i)});
  expect(await previewPlayoffSeeding(mockLeague.id,mockSeason.id,west)).toMatchObject({success:true,data:{divisionId:west}});
});

test('a failed projection read cannot hide the separately stored playoff bracket', async () => {
  configFails = true;
  const html = renderToStaticMarkup(await PlayoffsPage({params:Promise.resolve({leagueSlug:mockLeague.slug}),searchParams:Promise.resolve({})}));
  expect(html).toContain('Stored High'); expect(html).toContain('Stored Low');
  expect(html).toContain('Projected seeding is unavailable');
  expect(html).not.toContain('Generate Preview');
});
