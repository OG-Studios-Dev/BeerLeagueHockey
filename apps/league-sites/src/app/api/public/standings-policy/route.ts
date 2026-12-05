import type { NextRequest } from 'next/server';
import { hasPlatformSubscription } from '@/lib/data';
import { createClient, createServiceRoleClient } from '@/lib/supabase/server';
import { HOCKEY_LIFE_ID, hasHeadToHeadRules, isHockeyLife } from '@/lib/standings/hockey-life-ranking';

export const dynamic = 'force-dynamic';
const FALL_2026 = '145ac7ee-99fb-4a50-a0b5-37f24e9991f3';
// Domain of TiebreakerType in the standings configuration writer.
const validRules = new Set(['head_to_head','goal_diff','goals_for','goals_against','wins']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const unavailable = (status: number) => Response.json({error:'Standings policy unavailable.'}, {status, headers});
type PublicPolicy = {schemaVersion: 1; leagueId: string; seasonId: string; policy: 'h2h_pct_gd_gf' | 'standard'};

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const leagueId = query.get('leagueId'), seasonId = query.get('seasonId');
  if (query.size !== 2 || !leagueId || !seasonId || !uuid.test(leagueId) || !uuid.test(seasonId)) return unavailable(400);
  if (leagueId !== HOCKEY_LIFE_ID || seasonId !== FALL_2026) return unavailable(404);
  try {
    // Resolve public scope as a guest before the one server-only rule read.
    const guest = await createClient();
    const league = await guest.from('leagues').select('id,slug,status,is_public')
      .eq('id', leagueId).eq('slug', 'hockey-life').eq('status','active').eq('is_public', true).maybeSingle();
    if (league.error) return unavailable(503);
    if (!league.data || !isHockeyLife(league.data) || league.data.status !== 'active' || league.data.is_public !== true
      || !(await hasPlatformSubscription(leagueId))) return unavailable(404);
    const season = await guest.from('seasons').select('id,league_id,status')
      .eq('league_id', leagueId).eq('id', seasonId).in('status',['active','playoffs']).maybeSingle();
    if (season.error) return unavailable(503);
    if (!season.data || season.data.id !== seasonId || season.data.league_id !== leagueId
      || !['active','playoffs'].includes(season.data.status)) return unavailable(404);
    const { data, error } = await createServiceRoleClient().from('standings_config').select('tiebreakers')
      .eq('league_id', leagueId).eq('season_id', seasonId).maybeSingle();
    if (error || !Array.isArray(data?.tiebreakers) || !data.tiebreakers.length
      || new Set(data.tiebreakers).size !== data.tiebreakers.length
      || !data.tiebreakers.every((key: unknown) => typeof key === 'string' && validRules.has(key))) return unavailable(503);
    const payload: PublicPolicy = {schemaVersion:1, leagueId, seasonId, policy:hasHeadToHeadRules(data.tiebreakers) ? 'h2h_pct_gd_gf' : 'standard'};
    return Response.json(payload, {headers});
  } catch { return unavailable(503); }
}
