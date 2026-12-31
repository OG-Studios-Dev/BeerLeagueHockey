import 'server-only';
import { getLeagueDateKey } from '@/lib/league-timezone';
import type { League, Season } from '@/lib/types';
import { loadCore } from './core';
import { loadWeeks } from './stars';
import type { Board, SeasonOption } from './types';

type Core = Awaited<ReturnType<typeof loadCore>>;

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export async function loadMobileRecap(
  league: League,
  { season, seasons }: { season: Season; seasons: SeasonOption[] },
  catalog: Season[],
  zone: string,
  current: Core,
): Promise<Board | undefined> {
  if (season.status !== 'active' && season.status !== 'upcoming') return;
  if (current.unavailable.length) return;

  const now = Date.now();
  if (!current.games.length || current.games.some(game =>
    game.status !== 'scheduled' || !(Date.parse(game.at) > now) ||
    game.homeScore !== null || game.awayScore !== null,
  )) return;
  if (current.standings.some(({ gp, w, l, t, gf, ga, pts }) => gp || w || l || t || gf || ga || pts)
    || current.players.some(({ gp, g, a, pts, ggp, ga, gaa }) =>
      [gp, g, a, pts, ggp, ga, gaa].some(value => (value ?? 0) > 0),
    )) return;

  const visibleIds = new Set(seasons.map(option => option.id));
  const start = season.start_date;
  if (!isCalendarDate(start)) return;
  const completed = catalog
    .filter(row => row.league_id === league.id && row.status === 'completed' && visibleIds.has(row.id));
  if (completed.some(row => !isCalendarDate(row.start_date))) return;

  const [prior] = completed.filter(row => row.start_date < start)
    .sort((a, b) => b.start_date.localeCompare(a.start_date));
  if (!prior) return;
  const end = prior.end_date;
  if (end) {
    if (!isCalendarDate(end) || end < prior.start_date || end >= start) return;
    if (current.games.some(game => {
      const day = getLeagueDateKey(game.at, zone);
      return !day || day <= end;
    })) return;
  }

  try {
    const recap = await loadCore(league, prior, zone, true);
    if (recap.unavailable.length) return;
    if (!recap.games.length || recap.games.some(game => {
      const day = getLeagueDateKey(game.at, zone);
      return game.status !== 'final' || !(Date.parse(game.at) < now) || !day || day >= start
        || game.homeScore === null || game.awayScore === null;
    })) return;

    const weeks = await loadWeeks(league.id, prior.id, zone, recap.games, recap.players);
    return { ...recap, weeks, zone, seasons, season: { id: prior.id, name: prior.name } };
  } catch {
    // A failed recap read leaves the selected season usable.
    return undefined;
  }
}
