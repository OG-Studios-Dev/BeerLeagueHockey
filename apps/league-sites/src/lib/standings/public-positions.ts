import { getStandings } from '../data';
import { filterPublicStandings } from '../publicSiteVisibility';
import { createServiceRoleClient } from '../supabase/server';
import type { TeamStanding } from '../types';
import { getHeadToHeadGames } from './head-to-head-games';
import { hasHeadToHeadRules, isHockeyLife, rankHockeyLifeStandings } from './hockey-life-ranking';

type SelectedSeason = { id: string; status?: string | null };
type LeagueIdentity = { id: string; slug: string };
const playoffFields = 'playoff_teams_total, use_division_playoffs, playoff_teams_per_division' as const;

export async function readPublicStandingsConfig(league: LeagueIdentity, season: SelectedSeason | null, includePlayoffs = false) {
  const target = isHockeyLife(league) && (season?.status === 'active' || season?.status === 'playoffs');
  if (!season || (!target && !includePlayoffs)) return null;
  const { data, error } = await createServiceRoleClient().from('standings_config')
    .select(target ? `${playoffFields}, tiebreakers` : playoffFields)
    .eq('league_id', league.id).eq('season_id', season.id).maybeSingle();
  if (target && error) throw new Error('Standings configuration is unavailable.');
  return data;
}

// For public regular-season positions only. Historical champions and persisted
// playoff series deliberately use their original sources. Rank each complete
// comparison pool before any widget limit, search, or qualification cut.
export async function getPublicPositions(league: LeagueIdentity, season: SelectedSeason | null, includePlayoffs = false) {
  const config = await readPublicStandingsConfig(league, season, includePlayoffs);
  const official = !!season && isHockeyLife(league) && (season.status === 'active' || season.status === 'playoffs')
    && !!config && 'tiebreakers' in config && hasHeadToHeadRules(config.tiebreakers);
  const [rows, games] = await Promise.all([
    official ? getStandings(league.id, season.id, { strict: true }) : getStandings(league.id, season?.id),
    official ? getHeadToHeadGames(league.id, season.id) : null,
  ]);
  const visible = filterPublicStandings(rows);
  const divisions = new Map<string, TeamStanding[]>();
  for (const row of visible) {
    if (!row.division_id) continue;
    const group = divisions.get(row.division_id);
    if (group) group.push(row); else divisions.set(row.division_id, [row]);
  }
  const rank = (pool: TeamStanding[]) => games ? rankHockeyLifeStandings(pool, games) : pool;
  return { overall: rank(visible), byDivision: Object.fromEntries([...divisions].map(([id, pool]) => [id, rank(pool)] as const)),
    official: games !== null, meetings: games, config };
}
