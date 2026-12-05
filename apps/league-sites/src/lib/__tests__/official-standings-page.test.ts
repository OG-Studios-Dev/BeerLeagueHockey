import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createClient as createSdkClient } from '@supabase/supabase-js';
import StandingsPage from '@/app/[leagueSlug]/standings/page';

// The package Jest transformer uses classic JSX for the production TSX modules.
Object.assign(globalThis, { React });
jest.mock('@/lib/supabase/server', () => ({
  createClient: () => mockClient, createServiceRoleClient: () => mockClient,
}));
jest.mock('next/cache', () => ({ unstable_noStore: () => {} }));
jest.mock('@/components/shared', () => ({ SubscriptionWall: ({ children }: React.PropsWithChildren) => children }));
jest.mock('@/components/DivisionUrlSync', () => ({ DivisionUrlSync: () => null }));
jest.mock('@/components/shared/SeasonCompletionArc', () => ({ SeasonCompletionArc: () => null }));
jest.mock('@hockey-life/ui', () => jest.requireActual('../../../../../packages/ui/src/components/standings-table'));

const league = 'd6e55507-6eae-4d94-978c-47c6c30a36f1';
const season = 'season';
const rules = ['head_to_head', 'goal_diff', 'goals_for'];
const stats = (team_id: string, points: number, goals_for: number, goal_differential: number) => ({
  team_id, games_played: 9, wins: 3, losses: 3, ties: 3, points,
  goals_for, goals_against: goals_for - goal_differential, goal_differential,
});
const game = (id: string, home: string, away: string, hs: number, as: number) => ({
  id, league_id: league, season_id: season, status: 'completed', game_type: 'regular', playoff_series_id: null,
  location: null, home_team_id: home, away_team_id: away, home_score: hs, away_score: as,
});
const tieGames = () => [game('1', 'b', 'f', 6, 6), game('2', 'f', 'b', 2, 3), game('3', 'b', 'f', 3, 3)];
let mockClient: ReturnType<typeof createSdkClient>;
let queries: URL[];
let db: Record<string, Record<string, unknown>[]>;
let results: ReturnType<typeof stats>[];
let intercept: ((url: URL, data: Record<string, unknown>[], count: number) => Response | undefined) | undefined;
const isEvidence = (url: URL) => url.pathname.endsWith('/games') && url.searchParams.get('status') === 'eq.completed';
const isRemaining = (url: URL) => url.pathname.endsWith('/games') && url.searchParams.get('status') === 'in.(scheduled,postponed)';

beforeEach(() => {
  queries = []; intercept = undefined;
  results = [stats('f', 9, 30, -1), stats('b', 9, 33, -4)];
  db = {
    leagues: [{ id: league, slug: 'hockey-life', status: 'active' }],
    seasons: [{ id: season, league_id: league, status: 'active', name: 'Test' }],
    standings_config: [{ league_id: league, season_id: season, tiebreakers: rules, playoff_teams_total: 2 }],
    teams: ['f', 'b'].map((id) => ({ id, name: id === 'b' ? 'Bad Bunny' : 'FitzRays', league_id: league })),
    games: tieGames(), team_rosters: [], divisions: [],
  };
  // Execute the installed SDK and apply the emitted PostgREST predicates locally.
  mockClient = createSdkClient('https://standings.invalid', 'synthetic', { global: { fetch: async (input, init) => {
    const url = new URL(String(input)); queries.push(url);
    const table = url.pathname.split('/').pop()!;
    const headers = new Headers(init?.headers);
    if (table === 'get_team_standings') return Response.json(results);
    if (!(table in db)) throw Error(`Unexpected relation ${table}`);
    let rows = db[table].filter(row => [...url.searchParams].every(([key, value]) => {
      if (value.startsWith('eq.')) return String(row[key]) === value.slice(3);
      if (value.startsWith('in.(')) return value.slice(4, -1).split(',').includes(String(row[key]));
      if (value === 'is.null') return row[key] === null;
      return true;
    }));
    const count = rows.length;
    if (url.searchParams.get('order') === 'id.asc') rows = [...rows].sort((a,b) => String(a.id).localeCompare(String(b.id)));
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? 1000);
    rows = rows.slice(offset, offset + limit);
    const override = intercept?.(url, rows, count); if (override) return override;
    const select = url.searchParams.get('select') ?? '*';
    if (select !== '*' && !select.includes('(')) rows = rows.map(row => Object.fromEntries(select.split(',').map(k => [k, row[k]])));
    return Response.json(headers.get('accept')?.includes('object+json') ? rows[0] ?? null : rows, {
      headers: { 'content-range': `${offset}-${offset + rows.length - 1}/${count}` },
    });
  } }, auth: { persistSession: false, autoRefreshToken: false } });
});

async function render(slug = 'hockey-life') {
  return renderToStaticMarkup(await StandingsPage({ params: Promise.resolve({ leagueSlug: slug }) }));
}
function tableOrder(html: string) {
  const body = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/)?.[1] ?? '';
  return [...body.matchAll(/<img [^>]*alt="([^"]+)"/g)].map(match => match[1]);
}

test('nine points each: Bad Bunny ranks above FitzRays in the rendered public table', async () => {
  const html = await render();
  expect(tableOrder(html)).toEqual(['Bad Bunny', 'FitzRays']);
});

function rankBadges(html: string) {
  const body = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/)?.[1] ?? '';
  return [...body.matchAll(/leading-none[^"]*shadow-[^"]*">(\d+)<\/span>/g)].map(match => Number(match[1]));
}

test('a tie through GF shares a badge and is not promoted into a projected seed', async () => {
  db.games = [];
  results = [stats('f', 9, 30, -1), stats('b', 9, 30, -1)];
  const html = await render();
  expect(tableOrder(html)).toEqual(['Bad Bunny', 'FitzRays']);
  expect(rankBadges(html)).toEqual([1, 1]);
  expect(html).not.toContain('Championship trophy');
  expect(html).toContain('Projected seeding is unresolved');
});

function expectLegacy(html: string) {
  expect(tableOrder(html)).toEqual(['FitzRays', 'Bad Bunny']);
  expect(queries.filter(isEvidence)).toHaveLength(0);
}

test.each([
  ['other league', 'other', 'other-league', rules],
  ['same slug, wrong ID', 'other', 'hockey-life', rules],
  ['same ID, wrong slug', league, 'other-league', rules],
  ['other order', league, 'hockey-life', ['goal_diff', 'head_to_head', 'goals_for']],
  ['additional rule', league, 'hockey-life', [...rules, 'wins']],
  ['malformed config', league, 'hockey-life', 'head_to_head'],
] as const)('preserves legacy ordering and avoids evidence queries: %s', async (_, id, slug, config) => {
  for (const values of Object.values(db)) for (const row of values) if (row.league_id === league) row.league_id = id;
  Object.assign(db.leagues[0], { id, slug }); db.standings_config[0].tiebreakers = config;
  expectLegacy(await render(slug));
});
test('a config from a different season or league cannot opt this season in', async () => {
  db.standings_config = [{ ...db.standings_config[0], season_id: 'past' }, { ...db.standings_config[0], league_id: 'other' }];
  expectLegacy(await render());
});
test('healthy empty evidence falls through to GD, ignoring total wins', async () => {
  db.games = []; results[1].wins = 4;
  expect(tableOrder(await render())).toEqual(['FitzRays', 'Bad Bunny']);
  expect(queries.filter(isEvidence)).toHaveLength(1);
});
test('even H2H and GD fall through to season GF, not wins', async () => {
  db.games = [game('1', 'f', 'b', 0, 0)]; results[0].goal_differential = -4; results[0].wins = 5;
  expect(tableOrder(await render())).toEqual(['Bad Bunny', 'FitzRays']);
});
test('uses the projected seed from the actual table order without changing season facts', async () => {
  const html = await render();
  const bracket = html.slice(html.indexOf('</table>'));
  expect([...bracket.matchAll(/aria-label="(Bad Bunny|FitzRays)"/g)].map(m => m[1])).toEqual(['Bad Bunny', 'FitzRays']);
  expect(rankBadges(html)).toEqual([1, 2]);
  const body = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/)![1];
  const statCells = [...body.split('</tr>')[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].slice(1);
  // A stat is a literal integer or one styled integer. Never strip arbitrary markup.
  const values = statCells.map(([, cell]) => {
    const value = cell.trim();
    return /^-?\d+$/.test(value) ? value : /^<span class="[^"]*">(-?\d+)<\/span>$/.exec(value)?.[1];
  });
  expect(values).toEqual(['9','3','3','0','3','9','33','37','-4']);
});
test('season points form disjoint groups; extra meetings against outsiders do not count', async () => {
  results.push(stats('h', 10, 7, -9), stats('l', 8, 70, 9));
  db.teams.push(...['h','l'].map(id => ({id, name:id, league_id:league})));
  db.games.push(...Array.from({ length: 6 }, (_, i) => game(`out${i}`, 'f', 'h', 9, 0)), game('out7', 'l', 'b', 9, 0));
  expect(tableOrder(await render())).toEqual(['h','Bad Bunny','FitzRays','l']);
});
test('multiway uses one original-group percentage even for unequal schedules and cycles', async () => {
  results.push(stats('c', 9, 48, 15)); db.teams.push({id:'c', name:'C', league_id:league});
  // F beats B twice; B beats C once; C beats F once. Earned/possible: F 4/6, C 2/4, B 2/6.
  db.games = [game('1','f','b',1,0), game('2','b','f',0,1), game('3','b','c',1,0), game('4','c','f',1,0)];
  for (const reverse of [false, true]) {
    if (reverse) { results.reverse(); db.games.reverse(); }
    expect(tableOrder(await render())).toEqual(['FitzRays','C','Bad Bunny']);
  }
});
test('one original-group pass: equal mini-table percentage proceeds to GD, not a subgroup rematch', async () => {
  results.push(stats('c', 9, 20, -9)); db.teams.push({id:'c', name:'C', league_id:league});
  db.games = [game('1','b','f',1,0), game('2','f','c',1,0), game('3','c','b',1,0)];
  expect(tableOrder(await render())).toEqual(['FitzRays','Bad Bunny','C']);
});
test('a tied member with zero meetings does not acquire a fabricated percentage', async () => {
  results.push(stats('c',9,50,12)); db.teams.push({id:'c',name:'C',league_id:league});
  expect(tableOrder(await render())).toEqual(['C','FitzRays','Bad Bunny']);
});
test('division comparison pool excludes an equal-points team from a different division', async () => {
  db.divisions = ['east','west'].map(id => ({id,name:id,league_id:league}));
  db.seasons[0].use_division_playoffs = true;
  results.push(stats('c',9,40,10)); db.teams.push({id:'c',name:'C',league_id:league});
  for (const team of db.teams) team.divisions = db.divisions[team.id === 'c' ? 1 : 0];
  db.games.push(...Array.from({length:6}, (_,i) => game('other'+i,'f','c',5,0)));
  const html = await render();
  expect(tableOrder(html)).toEqual(['Bad Bunny','FitzRays']);
  expect([...html.slice(html.indexOf('</table>')).matchAll(/aria-label="(Bad Bunny|FitzRays)"/g)].map(m=>m[1])).toEqual(['Bad Bunny','FitzRays']);
});
test('filters schedule scope and game lifecycle; aggregate carriers never vote', async () => {
  const unrelated = [ {league_id:'other'}, {season_id:'old'}, {game_type:'playoff'}, {game_type:'exhibition'}, {game_type:null},
    {status:'scheduled'}, {status:'in_progress'}, {playoff_series_id:'bracket'}, {location:'[aggregate-only] carrier'} ];
  db.games = [ { ...game('valid','b','f',1,0), game_type:'regular_season' },
    ...unrelated.map((extra,i) => ({ ...game(`x${i}`,'f','b',9,0), ...extra })) ];
  expect(tableOrder(await render())).toEqual(['Bad Bunny','FitzRays']);
  const [url] = queries.filter(isEvidence);
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ league_id:`eq.${league}`, season_id:`eq.${season}`, status:'eq.completed',
    game_type:'in.(regular,regular_season)', playoff_series_id:'is.null', order:'id.asc' });
});
test.each([null, -1, 1.5, '2'])('does not turn malformed score %p into a result', async score => {
  db.games[0].away_score = score;
  await expect(render()).rejects.toThrow('Invalid standings game evidence');
});
function pagedSeason() {
  db.games = Array.from({ length: 500 }, (_,i) => game(String(i).padStart(4,'0'),'b','f',0,0));
  db.games.push(game('last','b','f',1,0));
}
test('a decisive result beyond the first page is included once, without pair queries', async () => {
  pagedSeason(); expect(tableOrder(await render())).toEqual(['Bad Bunny','FitzRays']);
  expect(queries.filter(isEvidence).map(q => q.searchParams.get('offset'))).toEqual(['0','500']);
});
test.each(['error', 'short', 'count changed', 'missing count', 'duplicate', 'over cap', 'wrong scope'])('rejects unusable paginated evidence: %s', async fault => {
  pagedSeason(); intercept = (url, data, count) => {
    if (!isEvidence(url) || url.searchParams.get('offset') !== '500') return;
    if (fault === 'error') return Response.json({ message:'later page failed' },{ status:400 });
    const total = fault === 'count changed' ? count+1 : fault === 'over cap' ? 21000 : count;
    const row = fault === 'duplicate' ? { ...data[0], id:'0000' } : fault === 'wrong scope' ? { ...data[0], season_id:'old' } : data[0];
    return Response.json(fault === 'short' ? [] : [row], {headers: fault === 'missing count' ? {} : {'content-range':`500-500/${total}`} });
  };
  await expect(render()).rejects.toThrow(/standings (?:game|head-to-head) evidence/i);
});
test('configuration read failure is not a healthy non-opt-in', async () => {
  intercept = url => url.pathname.endsWith('/standings_config') ? Response.json({ message:'read failed' },{ status:400 }) : undefined;
  await expect(render()).rejects.toThrow('configuration is unavailable');
});

test('an unresolved projection does not suppress the separate odds estimate', async () => {
  db.games = []; results = [stats('f',9,30,-1), stats('b',9,30,-1)];
  const html = await render();
  expect(html).toContain('Make Playoffs');
  expect(html).not.toContain('Championship trophy');
});

test('an unrelated league retains its original playoff config projection', async () => {
  db.leagues[0].slug = 'other-league';
  const html = await render('other-league');
  expectLegacy(html);
  expect(queries.find(q => q.pathname.endsWith('/standings_config'))?.searchParams.get('select'))
    .toBe('playoff_teams_total,use_division_playoffs,playoff_teams_per_division');
  expect(html).toContain('Championship trophy');
});

test('multiway percentage outranks raw H2H point totals', async () => {
  results.push(stats('c', 9, 20, -9)); db.teams.push({ id: 'c', name: 'C', league_id: league });
  // C: 2/2, F: 3/6, B: 1/4. Raw earned points would put F first.
  db.games = [game('1','f','b',1,0), game('2','f','b',0,0), game('3','c','f',1,0)];
  expect(tableOrder(await render())).toEqual(['C','FitzRays','Bad Bunny']);
});
test('a tie entirely below the cutoff does not block a resolved projection', async () => {
  results.push(stats('c', 8, 20, 0), stats('d', 8, 20, 0));
  db.teams.push(...['c','d'].map(id => ({id, name:id, league_id:league})));
  const html = await render();
  expect(rankBadges(html)).toEqual([1,2,3,3]);
  expect(html).toContain('Championship trophy');
});

test('an unresolved completed field does not publish legacy numerical certainty in its odds panel', async () => {
  db.games = []; results = [stats('f',9,30,-1),stats('b',9,30,-1)];
  const html = await render();
  const odds = html.slice(html.indexOf('Make Playoffs'));
  expect(odds.match(/0%–100%/g)).toHaveLength(2); // first place unresolved for both
  expect(odds.match(/>100%<\/span>/g)).toHaveLength(2); // both qualify for the two-team field
  expect(html).not.toContain('Odds unavailable');
});

test('a remaining schedule count discrepancy withholds odds, not standings or the projected bracket',async()=>{
  intercept = url => isRemaining(url) ? Response.json([], {headers:{'content-range':'0-0/1'}}) : undefined;
  const element=await StandingsPage({params:Promise.resolve({leagueSlug:'hockey-life'})});
  expect(queries.filter(isRemaining)).toHaveLength(1);
  const html=renderToStaticMarkup(element);expect(tableOrder(html)).toEqual(['Bad Bunny','FitzRays']);
  expect(html).toContain('Championship trophy');
  expect(findOdds(element)).toBeNull();
});
function findOdds(node: React.ReactNode): unknown {
  if (!React.isValidElement<{odds?:unknown;children?:React.ReactNode}>(node)) return undefined;
  if ('odds' in node.props) return node.props.odds;
  return React.Children.toArray(node.props.children).map(findOdds).find(v=>v!==undefined);
}
test('page uses recorded and remaining regular games for numerical estimates',async()=>{
  results=[stats('f',9,30,100),stats('b',7,30,-100)];
  db.games=[{...game('next','b','f',0,0),status:'scheduled'}];
  const odds=findOdds(await StandingsPage({params:Promise.resolve({leagueSlug:'hockey-life'})}));
  expect(odds).toEqual(expect.arrayContaining([expect.objectContaining({teamId:'b',oddsOfMakingPlayoffs:1})]));
  const b=(odds as {teamId:string;oddsOfFinishingFirst:number}[]).find(o=>o.teamId==='b')!;
  expect(b.oddsOfFinishingFirst).toBeGreaterThan(0);expect(b.oddsOfFinishingFirst).toBeLessThan(1);
  expect(Object.fromEntries(queries.filter(isRemaining)[0].searchParams)).toMatchObject({league_id:`eq.${league}`,season_id:`eq.${season}`,
    game_type:'in.(regular,regular_season)',playoff_series_id:'is.null',order:'id.asc'});
});
