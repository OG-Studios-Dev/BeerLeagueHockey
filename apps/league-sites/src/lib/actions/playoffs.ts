'use server';

import { createClient } from '@/lib/supabase/server';
import { HOCKEY_LIFE_ID, isHockeyLife } from '@/lib/standings/hockey-life-ranking';
import { getPublicPositions } from '@/lib/standings/public-positions';
import { getCurrentSeason, getStandings } from '@/lib/data';
import {
  buildPlayoffPreview,
  type PlayoffPreview,
} from '@/lib/playoffs/preview';

export type { PlayoffPreview, PreviewTeam } from '@/lib/playoffs/preview';

export async function previewPlayoffSeeding(
  leagueId: string,
  seasonId: string,
  divisionId?: string | null,
): Promise<{ success: true; data: PlayoffPreview } | { success: false; error: string }> {
  if (leagueId === HOCKEY_LIFE_ID) {
    try {
      // The public action receives IDs from the browser. Resolve the trusted
      // identity and operational season before using the scoped ranking rules.
      const client = await createClient();
      const { data: league, error } = await client.from('leagues').select('id, slug')
        .eq('id', leagueId).eq('status', 'active').maybeSingle();
      if (error || !league) return { success: false, error: 'The league is unavailable.' };
      if (league && isHockeyLife(league)) {
        const current = await getCurrentSeason(leagueId, { strict: true });
        if (current?.id === seasonId) {
          const positions = await getPublicPositions(league, current, true);
          const { config } = positions;
          const divisionMode = positions.official ? config?.use_division_playoffs ?? !!current.use_division_playoffs : undefined;
          const rows = positions.official && divisionId ? positions.byDivision[divisionId] ?? [] : positions.overall;
          return buildPlayoffPreview(rows, {
            playoffTeamsTotal: config?.playoff_teams_total, playoffTeamsPerDivision: config?.playoff_teams_per_division,
            useDivisionPlayoffs: config?.use_division_playoffs,
          }, divisionId, divisionMode);
        }
      }
    } catch {
      return { success: false, error: 'Projected seeding is unavailable because standings could not be verified.' };
    }
  }
  const supabase = await createClient();

  // Fetch standings config
  const { data: config } = await supabase
    .from('standings_config')
    .select('playoff_teams_total, use_division_playoffs, playoff_teams_per_division')
    .eq('season_id', seasonId)
    .maybeSingle();

  // Fetch current standings — already sorted by points desc, enriched with names/logos/divisions
  const standings = await getStandings(leagueId, seasonId);

  if (!standings || standings.length === 0) {
    return { success: false, error: 'No standings data available yet — games need to be played first.' };
  }

  return buildPlayoffPreview(
    standings,
    {
      playoffTeamsTotal: config?.playoff_teams_total,
      playoffTeamsPerDivision: config?.playoff_teams_per_division,
      useDivisionPlayoffs: config?.use_division_playoffs,
    },
    divisionId,
  );
}
