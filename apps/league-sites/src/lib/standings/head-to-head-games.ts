import { createClient } from '../supabase/server';
import type { ScoredMeeting } from './hockey-life-ranking';

const PAGE = 500;
const MAX_GAMES = 20_000;
const REGULAR_TYPES = ['regular', 'regular_season'];
const validScore = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

// The general schedule reader is capped and turns query failures into []. Neither
// is acceptable for an official ordering. Read narrow score evidence once per page request.
export async function getHeadToHeadGames(leagueId: string, seasonId: string): Promise<ScoredMeeting[]> {
  return (await readScopedGames(leagueId, seasonId, false)).completed;
}

export async function getRemainingOddsGames(leagueId: string, seasonId: string) {
  return (await readScopedGames(leagueId, seasonId, true)).remaining;
}

async function readScopedGames(leagueId: string, seasonId: string, pending: boolean) {
  const client = await createClient();
  const remaining: {id:string;homeTeamId:string;awayTeamId:string}[] = [];
  const games: ScoredMeeting[] = [];
  const seen = new Set<string>();
  let expected: number | undefined;
  do {
    const offset = seen.size;
    const query = client.from('games')
      .select('id,league_id,season_id,status,game_type,playoff_series_id,location,home_team_id,away_team_id,home_score,away_score', { count: 'exact' })
      .eq('league_id', leagueId).eq('season_id', seasonId);
    const { data, error, count } = await (pending ? query.in('status',['scheduled','postponed']) : query.eq('status','completed'))
      .in('game_type', REGULAR_TYPES).is('playoff_series_id', null)
      .order('id', { ascending: true }).range(offset, offset + PAGE - 1);
    if (error || !data || count === null || !Number.isSafeInteger(count) || count < 0 || count > MAX_GAMES
      || (expected !== undefined && expected !== count) || data.length !== Math.min(PAGE, count - offset)) {
      throw new Error('Standings head-to-head evidence is unavailable or incomplete.');
    }
    expected = count;
    for (const row of data) {
      if (typeof row.id !== 'string' || !row.id || seen.has(row.id) || row.league_id !== leagueId
        || row.season_id !== seasonId || (pending ? !['scheduled','postponed'].includes(row.status) : row.status !== 'completed') || !REGULAR_TYPES.includes(row.game_type)
        || row.playoff_series_id !== null) throw new Error('Unexpected standings game evidence.');
      seen.add(row.id);
      if (row.location?.startsWith('[aggregate-only]')) continue;
      if (typeof row.home_team_id !== 'string' || !row.home_team_id.trim() || typeof row.away_team_id !== 'string'
        || !row.away_team_id.trim() || row.home_team_id === row.away_team_id) throw new Error('Invalid standings game evidence.');
      if (pending) {
        remaining.push({id:row.id,homeTeamId:row.home_team_id,awayTeamId:row.away_team_id});
        continue;
      }
      if (!validScore(row.home_score) || !validScore(row.away_score)) throw new Error('Invalid standings game evidence.');
      games.push({ home_team_id: row.home_team_id, away_team_id: row.away_team_id, home_score: row.home_score, away_score: row.away_score });
    }
  } while (seen.size < expected);
  return {completed:games, remaining};
}
