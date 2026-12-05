import { Metadata } from 'next';
import { Trophy } from 'lucide-react';
import { notFound } from 'next/navigation';
import { SubscriptionWall } from '@/components/shared';
import { getLeagueBySlug, getDivisions, getCurrentSeason, getSeasonGames } from '@/lib/data';
import { StandingsWithSearch } from '@/components/StandingsWithSearch';
import { DivisionUrlSync } from '@/components/DivisionUrlSync';
import { getPublicPositions } from '@/lib/standings/public-positions';
import { getRemainingOddsGames } from '@/lib/standings/head-to-head-games';
import { SeasonCompletionArc } from '@/components/shared/SeasonCompletionArc';
import { StandingsPlayoffsSection } from '@/components/playoffs/StandingsPlayoffsSection';
import { buildPlayoffPreview, UNRESOLVED_SEEDING, type PlayoffPreview } from '@/lib/playoffs/preview';
import { calculatePlayoffOdds, type TeamPlayoffOdds } from '@/lib/playoffs/odds';

interface StandingsPageProps {
  params: Promise<{ leagueSlug: string }>;
}

export const metadata: Metadata = {
  title: 'Standings',
  description: 'League standings and team rankings',
};

export default async function StandingsPage({ params }: StandingsPageProps) {
  const { leagueSlug } = await params;
  const league = await getLeagueBySlug(leagueSlug);

  if (!league) notFound();

  const currentSeason = await getCurrentSeason(league.id);
  const selectedSeasonId = currentSeason?.id || null;

  const [positions, divisions, seasonGames] = await Promise.all([
    getPublicPositions(league, currentSeason, true), getDivisions(league.id),
    selectedSeasonId ? getSeasonGames(league.id, selectedSeasonId) : Promise.resolve([]),
  ]);
  const { overall: standings, official, config: standingsConfig } = positions;
  const standingsByDivision = Object.fromEntries(divisions.map(d => [d.id, positions.byDivision[d.id] ?? []]));
  if (divisions.length <= 1) standingsByDivision.all = standings;
  const divisionMode = official ? standingsConfig?.use_division_playoffs ?? !!currentSeason?.use_division_playoffs : undefined;

  const hasConfiguredPlayoffs =
    (standingsConfig?.use_division_playoffs && (standingsConfig?.playoff_teams_per_division ?? 0) >= 2) ||
    (standingsConfig?.playoff_teams_total ?? 0) >= 2;

  const previewConfig = {
    playoffTeamsTotal: standingsConfig?.playoff_teams_total,
    playoffTeamsPerDivision: standingsConfig?.playoff_teams_per_division,
    useDivisionPlayoffs: standingsConfig?.use_division_playoffs,
  };

  let unresolvedPreview = false;
  function previewFor(divisionId?: string): PlayoffPreview[] {
    const rows = divisionId && official ? standingsByDivision[divisionId] : standings;
    const result = buildPlayoffPreview(rows, previewConfig, divisionId, divisionMode);
    if (!result.success) {
      if (result.error === UNRESOLVED_SEEDING) unresolvedPreview = true;
      return [];
    }
    return [result.data];
  }
  const playoffPreviews: PlayoffPreview[] = hasConfiguredPlayoffs && standings.length > 1
    ? (divisionMode ?? currentSeason?.use_division_playoffs)
      ? divisions.filter(d => standingsByDivision[d.id].length > 0).flatMap(d => previewFor(d.id))
      : previewFor()
    : [];

  let playoffOdds: TeamPlayoffOdds[] | null = [];
  if (hasConfiguredPlayoffs && standings.length > 1) {
    if (positions.meetings && selectedSeasonId) {
      // Do not interpret a failed/capped general schedule read as a completed season.
      try {
        const remainingGames = await getRemainingOddsGames(league.id, selectedSeasonId);
        playoffOdds = calculatePlayoffOdds(standings, [], {...previewConfig,useDivisionPlayoffs:divisionMode},
          {meetings:positions.meetings, remainingGames});
      } catch { playoffOdds = null; }
    } else playoffOdds = calculatePlayoffOdds(standings, seasonGames, previewConfig);
  }

  return (
    <SubscriptionWall>
    <div className="container mx-auto px-4 py-12 animate-fade-in">
      {/* Header */}
      <div className="mb-8">
        <div className="mb-4">
          <h1 className="text-3xl md:text-4xl font-bold flex items-center gap-3">
            <Trophy className="w-8 h-8 text-[var(--league-primary)]" />
            Standings
          </h1>
        </div>
        {currentSeason && (
          <p className="text-[var(--color-text-secondary)]">
            {currentSeason.name} Season
          </p>
        )}
      </div>

      {/* Division filter URL sync */}
      <DivisionUrlSync pagePath={`/${leagueSlug}/standings`} />

      {/* Standings */}
      {standings.length > 0 ? (
        <StandingsWithSearch
          standings={standings}
          divisions={divisions}
          standingsByDivision={standingsByDivision}
          leagueSlug={leagueSlug}
        />
      ) : (
        <div className="card p-12 text-center">
          <Trophy className="w-12 h-12 text-[var(--color-text-muted)] mx-auto mb-4" />
          <h3 className="text-lg font-semibold mb-2">No Standings Available</h3>
          <p className="text-[var(--color-text-secondary)]">
            Standings will appear once games have been played.
          </p>
        </div>
      )}

      {official && (
        <p className="mt-3 text-sm text-[var(--color-text-secondary)]">
          Equal season points: head-to-head record, then season goal differential and goals for.
          For multi-team ties, this view uses points percentage in games among the tied teams;
          it does not set official playoff seeds.
        </p>
      )}
      {unresolvedPreview && <p>{UNRESOLVED_SEEDING}</p>}
      {(playoffPreviews.length > 0 || unresolvedPreview) && (
        <StandingsPlayoffsSection standings={standings} previews={playoffPreviews} odds={playoffOdds} />
      )}

      {/* Season Completion Arc — baseline sits flush against sponsor bar */}
      {seasonGames.length > 0 && (
        <div className="mx-auto mt-14 -mb-12">
          <SeasonCompletionArc games={seasonGames} />
        </div>
      )}
    </div>
    </SubscriptionWall>
  );
}
