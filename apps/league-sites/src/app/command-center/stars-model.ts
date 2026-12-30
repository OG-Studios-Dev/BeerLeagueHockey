import { getLeagueWeekDateRange } from '@/lib/league-timezone';
import type { Game, Star, Week } from './types';

const NEWS_BASE = 'https://hockey-life.beerleaguehockey.ca/hockey-life/news/';
const NEWS_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PUBLIC_NEWS_TYPES = ['news', 'game_recap', 'weekly_wrap'] as const;

type Scope = { leagueId: string; seasonId: string; now: number };
type Edition = { articleId: string; start: unknown; end: unknown; stars: unknown; gameIds: unknown };

function invalid(field: string): never {
  throw new Error(`Invalid weekly stars data: ${field}`);
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(field);
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(field);
  return value;
}

function dayKey(value: unknown, field: string): string {
  const day = text(value, field);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) invalid(field);
  const date = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) invalid(field);
  return day;
}

function instant(value: unknown, field: string): number {
  const date = text(value, field);
  dayKey(date.slice(0, 10), field);
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(date)) invalid(field);
  const time = Date.parse(date);
  if (!Number.isFinite(time)) invalid(field);
  return time;
}

export function dueEditions(rows: unknown[], { leagueId, seasonId, now }: Scope): Edition[] {
  return rows.flatMap((value) => {
    const row = record(value, 'edition');
    if (row.league_id !== leagueId || row.season_id !== seasonId || row.status !== 'published') return [];
    if (row.published_at === null || instant(row.published_at, 'edition publication time') > now) return [];
    return [{
      articleId: text(row.article_id, 'edition article ID'),
      start: row.period_start, end: row.period_end, stars: row.stars, gameIds: row.gameIds,
    }];
  });
}

function publicArticlePaths(rows: unknown[], { leagueId, seasonId, now }: Scope): Map<string, string> {
  const paths = new Map<string, string>();
  for (const value of rows) {
    const row = record(value, 'article');
    if (row.league_id !== leagueId || (row.season_id !== seasonId && row.season_id !== null)
      || row.published !== true || !PUBLIC_NEWS_TYPES.some((type) => type === row.type)) continue;
    if (row.published_at === null || instant(row.published_at, 'article publication time') > now) continue;
    const id = text(row.id, 'article ID');
    const slug = row.slug === null && UUID.test(id) ? id : text(row.slug, 'article slug');
    if (!NEWS_SEGMENT.test(slug)) invalid('article slug');
    if (paths.has(id)) throw new Error('Duplicate weekly stars article');
    paths.set(id, NEWS_BASE + slug);
  }
  return paths;
}

function count(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) invalid(field);
  return value;
}

function printedStars(value: unknown): Star[] {
  if (!Array.isArray(value) || value.length !== 3) invalid('three printed stars required');
  const players = new Set<string>();
  return value.map((entry: unknown) => {
    const row = record(entry, 'star');
    const id = text(row.playerId, 'star player ID');
    if (players.has(id)) invalid('repeated player ID');
    players.add(id);
    const g = count(row.goals, 'star goals');
    const a = count(row.assists, 'star assists');
    const pts = count(row.points, 'star points');
    if (g + a !== pts) invalid('star point total');
    return { id, name: text(row.name, 'star name'), team: text(row.teamName, 'star team'), g, a, pts, artwork: null, goalie: false };
  });
}

export function modelWeeks(
  games: Game[], editions: Edition[], articleRows: unknown[], zone: string, scope: Scope,
): Week[] {
  const gameWeeks = new Map<string, Array<{ id: string; day: string; type: string }>>();
  for (const game of games) {
    if (instant(game.at, 'game time') >= scope.now || game.status !== 'final') continue;
    const range = getLeagueWeekDateRange(game.at, zone);
    if (!range) invalid('game week');
    const weekGames = gameWeeks.get(range.weekStartKey) ?? [];
    weekGames.push({ id: game.id, day: range.currentDateKey, type: game.type });
    gameWeeks.set(range.weekStartKey, weekGames);
  }

  const articlePaths = publicArticlePaths(articleRows, scope);
  const awards = new Map<string, Pick<Week, 'articleId' | 'url' | 'stars'>>();
  for (const edition of editions) {
    const url = articlePaths.get(edition.articleId);
    if (!url) continue;
    const start = dayKey(edition.start, 'edition period start');
    const end = dayKey(edition.end, 'edition period end');
    if (start > end) invalid('edition period order');
    const stars = printedStars(edition.stars);
    const countedWeeks = [...gameWeeks].filter(([, weekGames]) =>
      weekGames.some(({ day }) => day >= start && day <= end),
    );
    if (countedWeeks.length !== 1) invalid('edition period must match one game week');
    const [[key, weekGames]] = countedWeeks;
    const eligibleIds = new Set(weekGames.filter(({ day }) => day >= start && day <= end).map(({ id }) => id));
    if (!Array.isArray(edition.gameIds) || edition.gameIds.length === 0) invalid('edition game IDs');
    for (const value of edition.gameIds) {
      const id = text(value, 'edition game ID');
      // Each eligible ID can be claimed only once in this edition.
      if (!eligibleIds.delete(id)) invalid('edition game ID must match a distinct final game in the period');
    }
    if (awards.has(key)) throw new Error('Duplicate published awards for a counted week');
    awards.set(key, { articleId: edition.articleId, url, stars });
  }

  let weekNumber = 0;
  return [...gameWeeks].sort(([left], [right]) => left.localeCompare(right)).map(([key, weekGames]) => {
    const day = weekGames.map((game) => game.day).sort().at(-1)!;
    const playoff = weekGames.every(({ type }) => type === 'playoff');
    const label = playoff ? 'Playoffs' : `Week ${++weekNumber}`;
    return { label, day, ...(awards.get(key) ?? { articleId: null, url: null, stars: [] }) };
  }).reverse();
}
