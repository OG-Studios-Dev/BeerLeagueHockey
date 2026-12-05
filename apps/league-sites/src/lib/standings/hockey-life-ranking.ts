import type { TeamStanding } from '../types';

export const HOCKEY_LIFE_ID = 'd6e55507-6eae-4d94-978c-47c6c30a36f1';
const RULES = ['head_to_head', 'goal_diff', 'goals_for'] as const;

export function isHockeyLife(league: { id: string; slug: string }) {
  return league.id === HOCKEY_LIFE_ID && league.slug === 'hockey-life';
}

export function hasHeadToHeadRules(value: unknown) {
  return Array.isArray(value) && value.length === RULES.length && RULES.every((key, i) => value[i] === key);
}

export interface ScoredMeeting {
  home_team_id: string;
  away_team_id: string;
  home_score: number;
  away_score: number;
}

// Input: public standings for ONE comparison pool, and complete, scoped game evidence.
// Output: original season facts in display order. Never use this to write bracket seeds.
export function rankHockeyLifeStandings(rows: TeamStanding[], games: ScoredMeeting[]) {
  const groups = new Map<number, TeamStanding[]>();
  const records = new Map(rows.map(row => [row.team_id, { points: row.points, earned: 0, played: 0 }]));
  for (const row of rows) {
    const group = groups.get(row.points);
    if (group) group.push(row); else groups.set(row.points, [row]);
  }
  for (const game of games) {
    const home = records.get(game.home_team_id);
    const away = records.get(game.away_team_id);
    if (!home || !away || home.points !== away.points) continue;
    home.played++; away.played++;
    const homePoints = game.home_score > game.away_score ? 2 : game.home_score === game.away_score ? 1 : 0;
    home.earned += homePoints;
    away.earned += 2 - homePoints;
  }

  const ranked: (TeamStanding & { displayRank: number })[] = [];
  for (const points of [...groups.keys()].sort((a, b) => b - a)) {
    const group = groups.get(points)!;
    // Multiway candidate: one mini-table for the ORIGINAL tied group. If any
    // team has no meetings, the percentage is undefined: skip it for everyone.
    const usePercentage = group.every(row => records.get(row.team_id)!.played > 0);
    const compareSport = (a: TeamStanding, b: TeamStanding) => {
      const ar = records.get(a.team_id)!;
      const br = records.get(b.team_id)!;
      // Compare earned / (2 * played) without rounding or a pairwise matchup comparator.
      return (usePercentage ? br.earned * ar.played - ar.earned * br.played : 0)
        || b.goal_differential - a.goal_differential || b.goals_for - a.goals_for;
    };
    group.sort((a, b) => compareSport(a, b) || (a.team_id < b.team_id ? -1 : a.team_id > b.team_id ? 1 : 0));
    let displayRank = ranked.length + 1;
    group.forEach((row, i) => {
      if (i && compareSport(group[i - 1], row) !== 0) displayRank = ranked.length + 1;
      ranked.push({ ...row, displayRank });
    });
  }
  return ranked;
}
