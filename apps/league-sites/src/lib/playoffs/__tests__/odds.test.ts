import { calculatePlayoffOdds } from '../odds';
import type { ScheduleGame, TeamStanding } from '@/lib/types';

describe('calculatePlayoffOdds', () => {
  it('does not give first-place odds to a team that cannot catch the leader on points', () => {
    const standings = [
      buildStanding({ team_id: 'first-general', team_name: 'First General London', wins: 6, losses: 0, ties: 0, points: 12, goal_differential: 18 }),
      buildStanding({ team_id: 'fitzrays-premier', team_name: 'FitzRays Premier', wins: 2, losses: 2, ties: 2, points: 6, goal_differential: 2 }),
      buildStanding({ team_id: 'london-eco-metal', team_name: 'London Eco Metal', wins: 2, losses: 4, ties: 0, points: 4, goal_differential: -8 }),
      buildStanding({ team_id: 'fitzrays-flyers', team_name: 'FitzRays Flyers', wins: 0, losses: 4, ties: 2, points: 2, goal_differential: -12 }),
    ];

    const remainingGames = [
      buildGame('game-1', 'fitzrays-flyers', 'first-general'),
      buildGame('game-2', 'fitzrays-flyers', 'fitzrays-premier'),
      buildGame('game-3', 'london-eco-metal', 'fitzrays-flyers'),
      buildGame('game-4', 'first-general', 'fitzrays-flyers'),
      buildGame('game-5', 'fitzrays-flyers', 'london-eco-metal'),
    ];

    const odds = calculatePlayoffOdds(standings, remainingGames, { playoffTeamsTotal: 4 });
    const flyersOdds = odds.find((team) => team.teamId === 'fitzrays-flyers');

    expect(flyersOdds?.oddsOfFinishingFirst).toBe(0);
    expect(flyersOdds?.oddsOfMakingPlayoffs).toBe(1);
  });

  it('does not give playoff odds to a team already locked below the playoff cut line', () => {
    const standings = [
      buildStanding({ team_id: 'leader', team_name: 'Leader', wins: 5, losses: 0, ties: 0, points: 10, goal_differential: 12 }),
      buildStanding({ team_id: 'second', team_name: 'Second', wins: 4, losses: 1, ties: 0, points: 8, goal_differential: 6 }),
      buildStanding({ team_id: 'third', team_name: 'Third', wins: 1, losses: 4, ties: 0, points: 2, goal_differential: -4 }),
      buildStanding({ team_id: 'last', team_name: 'Last', wins: 0, losses: 5, ties: 0, points: 0, goal_differential: -14 }),
    ];

    const remainingGames = [buildGame('game-1', 'third', 'last')];
    const odds = calculatePlayoffOdds(standings, remainingGames, { playoffTeamsTotal: 2 });
    const lastOdds = odds.find((team) => team.teamId === 'last');

    expect(lastOdds?.oddsOfMakingPlayoffs).toBe(0);
  });
});

function buildStanding(overrides: Partial<TeamStanding> & Pick<TeamStanding, 'team_id' | 'team_name'>): TeamStanding {
  return {
    team_logo: null,
    division_id: null,
    division_name: null,
    games_played: 6,
    wins: 0,
    losses: 0,
    ties: 0,
    overtime_losses: 0,
    points: 0,
    goals_for: 0,
    goals_against: 0,
    goal_differential: 0,
    streak: null,
    last_10: null,
    ...overrides,
  };
}

function buildGame(id: string, homeTeamId: string, awayTeamId: string): ScheduleGame {
  return {
    id,
    league_id: 'league',
    season_id: 'season',
    scheduled_at: '2026-05-14T23:00:00.000Z',
    venue: null,
    home_score: null,
    away_score: null,
    status: 'scheduled',
    game_type: 'regular',
    home_team: {
      id: homeTeamId,
      name: homeTeamId,
      slug: homeTeamId,
      logo: null,
      colors: null,
    },
    away_team: {
      id: awayTeamId,
      name: awayTeamId,
      slug: awayTeamId,
      logo: null,
      colors: null,
    },
  };
}

const team = (id: string, points: number, gd: number, division = 'east') => buildStanding({team_id:id, team_name:id,
  points, goal_differential:gd, division_id:division, goals_for:20, wins:id === 'F' ? 5 : 0});
const scored = (home_team_id: string, away_team_id: string, home_score=2, away_score=1) =>
  ({home_team_id,away_team_id,home_score,away_score});

test('completed H2H odds award the qualifying spot to Bad Bunny before wins or GD',()=>{
  const rows=[team('L',12,4),team('F',9,-1),team('B',9,-4)];
  const odds=calculatePlayoffOdds(rows,[],{playoffTeamsTotal:2},{meetings:[scored('B','F',3,2),scored('F','B',6,6),scored('B','F',3,3)],remainingGames:[]});
  expect(odds.find(o=>o.teamId==='B')?.oddsOfMakingPlayoffs).toBe(1);
  expect(odds.find(o=>o.teamId==='F')?.oddsOfMakingPlayoffs).toBe(0);
});
test('a simulated final is itself H2H evidence, even when wins and season GD imply elimination',()=>{
  // B can only reach F by winning the sole B-F game. Its simulated direct win must then decide the tie.
  const rows=[team('F',9,100),team('B',7,-100)];
  const run=()=>calculatePlayoffOdds(rows,[],{playoffTeamsTotal:1},{meetings:[],remainingGames:[{id:'g',homeTeamId:'B',awayTeamId:'F'}]});
  const odds=run();const b=odds.find(o=>o.teamId==='B')!;
  expect(b.oddsOfFinishingFirst).toBeGreaterThan(0);expect(b.oddsOfFinishingFirst).toBeLessThan(1);
  expect(b.oddsOfMakingPlayoffs).toBe(b.oddsOfFinishingFirst);expect(run()).toEqual(odds);
});
test('division qualification reranks the original tied pool and preserves unresolved cutoff intervals',()=>{
  const rows=[team('B',9,0),team('F',9,0),team('W',9,8,'west')];
  const odds=calculatePlayoffOdds(rows,[],{useDivisionPlayoffs:true,playoffTeamsPerDivision:1},
    {meetings:[scored('B','F',0,0),scored('F','W')],remainingGames:[]});
  expect(odds.find(o=>o.teamId==='F')).toMatchObject({oddsOfFinishingFirst:1,oddsOfMakingPlayoffs:0,playoffUpper:1});
  expect(odds.find(o=>o.teamId==='B')).toMatchObject({oddsOfMakingPlayoffs:0,playoffUpper:1});
  expect(odds.find(o=>o.teamId==='W')?.oddsOfMakingPlayoffs).toBe(1);
});
