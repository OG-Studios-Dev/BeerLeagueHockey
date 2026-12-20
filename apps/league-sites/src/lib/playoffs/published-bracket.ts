// next/headers enforces the App Router server-only boundary (not a server action).
import { draftMode, headers } from 'next/headers';
import { assertValidLeaguePageResponse, type PageSeries, type PageSeriesTeam } from '@/lib/public-league-pages-contract';
import { HOCKEY_LIFE_ID, isHockeyLife } from '@/lib/standings/hockey-life-ranking';
import type { League, Season } from '@/lib/types';
import { buildPlayoffPreviewContext, type PlayoffPreviewContext } from './preview';

// Publication approval is limited to the Fall 2026 Hockey Life bracket.
export const FALL_26 = '145ac7ee-99fb-4a50-a0b5-37f24e9991f3';
const PUBLISHED_URL = `https://hockey-life.beerleaguehockey.ca/api/public/league-pages?leagueSlug=hockey-life&page=playoffs&seasonId=${FALL_26}`;

export interface PlayoffSeries {
  division_id: string | null;
  division_name: string | null;
  id: string;
  round_number: number;
  series_number: number;
  high_seed_id: string | null;
  low_seed_id: string | null;
  high_seed_wins: number;
  low_seed_wins: number;
  winner_id: string | null;
  status: string;
  high_seed: { name: string; logo_url: string | null } | null;
  low_seed: { name: string; logo_url: string | null } | null;
  winner: { name: string } | null;
  next_game_id?: string | null;
  next_game_at?: string | null;
  next_game_location?: string | null;
}

type PublishedBracket =
  | { state: 'hidden' | 'unavailable' }
  | { state: 'published'; series: PlayoffSeries[]; preview: PlayoffPreviewContext | null };

type Scope = {
  league: League & { is_public?: boolean | null };
  slug: string;
  selected: Season;
  current: Season | null;
  visible: Season[];
  requested?: string | string[];
  editor: boolean;
};

function visiblePage(league: League, key: string) {
  const settings = league.settings;
  if (settings != null && (typeof settings !== 'object' || Array.isArray(settings))) return false;
  const website = settings?.website;
  if (website !== undefined && (!website || typeof website !== 'object' || Array.isArray(website))) return false;
  const pages = website?.visiblePages;
  if (pages !== undefined && (!pages || typeof pages !== 'object' || Array.isArray(pages) ||
      (key in pages && pages[key] !== true))) return false;
  const nav = website && 'navItems' in website ? website.navItems : undefined;
  return nav === undefined || (Array.isArray(nav) && (nav.length === 0 || nav.some(item =>
    item && !item.isExternal && !item.isCustomPage && item.href === `/${key}`)));
}

function eligible({ selected, current, visible, requested }: Scope) {
  if (selected.id !== FALL_26 || selected.league_id !== HOCKEY_LIFE_ID || !current || current.league_id !== HOCKEY_LIFE_ID ||
      !visible.some(s => s.id === FALL_26 && s.league_id === HOCKEY_LIFE_ID && s.status === selected.status)) return false;

  if (selected.status === 'playoffs') {
    return current.id === FALL_26 && current.status === 'playoffs' && (requested === undefined || requested === FALL_26);
  }
  // Only an explicit selection can open the completed bracket after the season rolls over.
  return requested === FALL_26 && selected.status === 'completed' && current.id !== FALL_26 &&
    Date.parse(current.start_date) > Date.parse(selected.start_date) &&
    visible.some(s => s.id === current.id && s.league_id === HOCKEY_LIFE_ID &&
      s.status === current.status && s.start_date === current.start_date);
}

function validArchive(series: PageSeries[], championId: Season['champion_team_id']) {
  if (!series.length || series.some(s => s.status !== 'completed' || !s.winnerId)) return false;

  const lastRound = Math.max(...series.map(s => s.roundNumber));
  const finals = series.filter(s => s.roundNumber === lastRound);
  if (finals.length !== 1) return false;

  const [final] = finals;
  if (!final.highSeed || !final.lowSeed || final.highSeed.id === final.lowSeed.id ||
      (championId != null && final.winnerId !== championId)) return false;

  // The public contract already verifies that the winner is one of these seeds.
  return final.winnerId === final.highSeed.id
    ? final.highSeedWins > final.lowSeedWins
    : final.lowSeedWins > final.highSeedWins;
}

const team = (seed: PageSeriesTeam | null) => seed && ({ name: seed.name, logo_url: seed.logoUrl });

export async function readPublishedBracket(scope: Scope): Promise<PublishedBracket> {
  const { league, slug, selected, editor } = scope;
  if (slug !== 'hockey-life' || !isHockeyLife(league) || league.status !== 'active' || league.is_public !== true ||
      !eligible(scope) || editor || !visiblePage(league, 'playoffs') || !visiblePage(league, 'schedule')) return { state: 'hidden' };

  try {
    const request = await headers();
    if (request.has('next-action') || ['iframe', 'frame'].includes(request.get('sec-fetch-dest') ?? '') ||
        (await draftMode()).isEnabled) return { state: 'hidden' };
    // The canonical public GET enforces the platform subscription. Never forward request state.
    const response = await fetch(PUBLISHED_URL, { method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(8000) });
    if (!response.ok) {
      if (response.status === 404 && (await response.json())?.error?.code === 'LEAGUE_NOT_FOUND') return { state: 'hidden' };
      return { state: 'unavailable' };
    }
    const payload: unknown = await response.json();
    assertValidLeaguePageResponse(payload, slug);
    if (payload.page !== 'playoffs' || payload.league.id !== league.id || payload.selectedSeason?.id !== FALL_26 ||
        payload.selectedSeason.status !== selected.status || !payload.seasons.some(s => s.id === FALL_26 && s.status === selected.status) ||
        (selected.status === 'completed' && !validArchive(payload.series, selected.champion_team_id)) ||
        payload.series.some(s => s.divisionId !== null || s.divisionName !== null || s.roundNumber < 1 || s.seriesNumber < 1 ||
          (s.winnerId && s.status !== 'completed') || (s.nextGame && (!s.highSeed || !s.lowSeed || s.status === 'completed')))) {
      return { state: 'unavailable' };
    }
    // Reuse this public response for the existing forecast selector rather than loading standings a second time.
    const preview = selected.status === 'playoffs' && visiblePage(league, 'standings') ? buildPlayoffPreviewContext(payload.standings.map(s => ({
      team_id: s.teamId, team_name: s.teamName, team_logo: s.logoUrl, points: s.points,
      division_id: s.divisionId, division_name: s.divisionName,
    })), payload.previewConfig.useDivisionPlayoffs ?? selected.use_division_playoffs ?? undefined) : null;
    const series = payload.series.map(s => {
      const winner = s.winnerId ? [s.highSeed, s.lowSeed].find(seed => seed?.id === s.winnerId) : null;
      const next = s.nextGame && Date.parse(s.nextGame.scheduledAt) >= Date.now() ? s.nextGame : null;
      return { id: s.id, division_id: null, division_name: null, round_number: s.roundNumber, series_number: s.seriesNumber,
        high_seed_id: s.highSeed?.id ?? null, low_seed_id: s.lowSeed?.id ?? null, high_seed: team(s.highSeed), low_seed: team(s.lowSeed),
        high_seed_wins: s.highSeedWins, low_seed_wins: s.lowSeedWins, status: s.status, winner_id: s.winnerId,
        winner: winner ? { name: winner.name } : null, next_game_id: next?.id ?? null, next_game_at: next?.scheduledAt ?? null,
        next_game_location: next?.location ?? null };
    });
    return { state: 'published', series, preview };
  } catch {
    return { state: 'unavailable' };
  }
}
