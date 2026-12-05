export interface PreviewTeam {
  teamId: string;
  teamName: string;
  logoUrl: string | null;
  points: number;
  rank: number;
  divisionId: string | null;
  divisionName: string | null;
}

export interface PreviewSeries {
  seriesNumber: number;
  highSeed: PreviewTeam | null;
  lowSeed: PreviewTeam | null;
}

export interface PreviewRound {
  roundNumber: number;
  label: string;
  series: PreviewSeries[];
}

export interface PlayoffPreviewDivisionOption {
  id: string;
  name: string;
  teamCount: number;
}

export interface PlayoffPreviewContext {
  availableDivisions: PlayoffPreviewDivisionOption[];
  requiresDivisionSelection: boolean;
  totalTeams: number;
}

export interface PlayoffPreview {
  bracketSize: number;
  totalRounds: number;
  playoffTeamCount: number;
  firstRound: PreviewSeries[];
  rounds: PreviewRound[];
  useDivisionPlayoffs: boolean;
  divisionId: string | null;
  divisionName: string | null;
}

export interface PlayoffPreviewConfig {
  playoffTeamsTotal?: number | null;
  playoffTeamsPerDivision?: number | null;
  useDivisionPlayoffs?: boolean | null;
}

export const UNRESOLVED_SEEDING = 'Projected seeding is unresolved for teams still tied after goals for.';

export interface PreviewStandingsRow {
  displayRank?: number;
  team_id: string;
  team_name: string;
  team_logo: string | null;
  points: number;
  division_id?: string | null;
  division_name?: string | null;
}

function sortStandings(rows: PreviewStandingsRow[]): PreviewStandingsRow[] {
  return [...rows].sort((a, b) => b.points - a.points);
}

function getRoundLabel(roundNumber: number, totalRounds: number): string {
  const roundsFromEnd = totalRounds - roundNumber + 1;
  if (roundsFromEnd === 1) return 'Championship';
  if (roundsFromEnd === 2) return 'Semifinals';
  if (roundsFromEnd === 3) return 'Quarterfinals';
  return `Round ${roundNumber}`;
}

export function buildPlayoffPreviewContext(
  standings: PreviewStandingsRow[],
  divisionMode?: boolean,
): PlayoffPreviewContext {
  const divisionMap = new Map<string, PlayoffPreviewDivisionOption>();

  for (const row of standings) {
    if (!row.division_id) {
      continue;
    }

    const existing = divisionMap.get(row.division_id);
    if (existing) {
      existing.teamCount += 1;
      continue;
    }

    divisionMap.set(row.division_id, {
      id: row.division_id,
      name: row.division_name || 'Unnamed Division',
      teamCount: 1,
    });
  }

  const availableDivisions = [...divisionMap.values()].sort((a, b) => a.name.localeCompare(b.name));

  return {
    availableDivisions,
    requiresDivisionSelection: divisionMode ?? availableDivisions.length > 1,
    totalTeams: standings.length,
  };
}

export function buildPlayoffPreview(
  standings: PreviewStandingsRow[],
  config: PlayoffPreviewConfig,
  divisionId?: string | null,
  divisionMode?: boolean,
): { success: true; data: PlayoffPreview } | { success: false; error: string } {
  const sortedStandings = sortStandings(standings);
  const context = buildPlayoffPreviewContext(sortedStandings, divisionMode);

  if (sortedStandings.length === 0) {
    return { success: false, error: 'No standings data available yet — games need to be played first.' };
  }

  if (context.requiresDivisionSelection && !divisionId) {
    return { success: false, error: 'Select a division to preview playoff seeding.' };
  }

  const selectedDivision = divisionId
    ? context.availableDivisions.find((division) => division.id === divisionId) ?? null
    : null;

  if (divisionMode === false && divisionId) return { success: false, error: 'This season projects a league-wide bracket.' };

  if (divisionId && !selectedDivision) {
    return { success: false, error: 'Selected division was not found in the current standings.' };
  }

  const scopedStandings = selectedDivision
    ? sortedStandings.filter((row) => row.division_id === selectedDivision.id)
    : sortedStandings;

  const configuredLimit = selectedDivision ? config.playoffTeamsPerDivision ?? config.playoffTeamsTotal : config.playoffTeamsTotal;
  if (divisionMode !== undefined && (!Number.isSafeInteger(configuredLimit) || (configuredLimit ?? 0) < 2)) {
    return { success: false, error: 'A qualifying-team count is needed to project this playoff field.' };
  }
  const playoffLimit = configuredLimit ?? Math.min(8, scopedStandings.length);

  // An ID may stabilize table order, but cannot break a sporting tie in
  // the field or across its cut. Ties entirely below the cut are harmless.
  if (scopedStandings.some((row, i) => i > 0 && i <= playoffLimit && row.displayRank !== undefined
    && row.displayRank === scopedStandings[i - 1].displayRank)) return { success: false, error: UNRESOLVED_SEEDING };

  const playoffTeams = scopedStandings.slice(0, playoffLimit).map((row, index) => ({
    teamId: row.team_id,
    teamName: row.team_name,
    logoUrl: row.team_logo,
    points: row.points,
    rank: index + 1,
    divisionId: row.division_id ?? null,
    divisionName: row.division_name ?? null,
  }));

  if (playoffTeams.length < 2) {
    const prefix = selectedDivision ? `${selectedDivision.name} needs` : 'Need';
    return { success: false, error: `${prefix} at least 2 teams with standings to preview seeding.` };
  }

  const bracketSize = Math.pow(2, Math.ceil(Math.log2(playoffTeams.length)));
  const totalRounds = Math.log2(bracketSize);
  const firstRoundMatchups = bracketSize / 2;

  const firstRound: PreviewSeries[] = [];
  for (let i = 0; i < firstRoundMatchups; i++) {
    firstRound.push({
      seriesNumber: i + 1,
      highSeed: playoffTeams[i] ?? null,
      lowSeed: playoffTeams[bracketSize - 1 - i] ?? null,
    });
  }

  const rounds: PreviewRound[] = [
    {
      roundNumber: 1,
      label: getRoundLabel(1, totalRounds),
      series: firstRound,
    },
  ];

  let currentMatchups = firstRoundMatchups;
  for (let roundNumber = 2; roundNumber <= totalRounds; roundNumber++) {
    currentMatchups = Math.max(1, currentMatchups / 2);
    rounds.push({
      roundNumber,
      label: getRoundLabel(roundNumber, totalRounds),
      series: Array.from({ length: currentMatchups }, (_, index) => ({
        seriesNumber: index + 1,
        highSeed: null,
        lowSeed: null,
      })),
    });
  }

  return {
    success: true,
    data: {
      bracketSize,
      totalRounds,
      playoffTeamCount: playoffTeams.length,
      firstRound,
      rounds,
      useDivisionPlayoffs: !!selectedDivision || !!config.useDivisionPlayoffs,
      divisionId: selectedDivision?.id ?? null,
      divisionName: selectedDivision?.name ?? null,
    },
  };
}
