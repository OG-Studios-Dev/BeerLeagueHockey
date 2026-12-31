import 'server-only';
import { getStandings, getUnifiedGoalieStatsRows, getUnifiedSkaterStatsRows } from '@/lib/data';
import { isPublicFacingTeam } from '@/lib/publicSiteVisibility';
import { getHeadToHeadGames } from '@/lib/standings/head-to-head-games';
import { hasHeadToHeadRules, isHockeyLife, rankHockeyLifeStandings } from '@/lib/standings/hockey-life-ranking';
import { readPublicStandingsConfig } from '@/lib/standings/public-positions';
import { createClient } from '@/lib/supabase/server';
import type { League, Season, TeamType, UnifiedStatsRowBase } from '@/lib/types';
import type { Board, Club, Game, Photo, Player, Standing, Story } from './types';

const ORIGIN = 'https://hockey-life.beerleaguehockey.ca';
const PUBLIC_STORAGE_ORIGINS = new Set([
  'https://auth.beerleaguehockey.ca',
  'https://ntplczcmhvfkijjxavdl.supabase.co',
]);
const PUBLIC_STORAGE_BUCKETS = new Set([
  'player-avatars', 'newspaper-media-public', 'news-images', 'team-logos', 'player-artwork',
]);
const SITE_IMAGE_PATH = /^\/(?:(?:awards|badges|checkin-card-backgrounds|command-center|homepage|images|leagues\/hockey-life|logos|sponsors|stats-icons)\/(?:[\w.-]+\/)*)?[\w.-]+\.(?:avif|gif|ico|jpe?g|png|svg|webp)$/i;
const PAGE_SIZE = 250;
const MEDIA_LIMIT = 24;
const ARTICLE_TYPES = ['news', 'game_recap', 'weekly_wrap'];
const GAME_STATUS = {
  scheduled: 'scheduled',
  in_progress: 'live',
  completed: 'final',
  pending_verification: 'pending',
} as const;

type Core = Pick<Board, 'games' | 'standings' | 'players' | 'stories' | 'photos' | 'unavailable'>;
type TeamRow = { id: string; name: string; league_id: string; logo_url: string | null; primary_color: string | null; team_type: TeamType | null };
type Page<T> = { data: T[] | null; count: number | null; error: unknown };

function assert(condition: unknown): asserts condition {
  if (!condition) throw new Error('Incomplete or invalid Command Center source data');
}

function requiredText(value: unknown): string {
  assert(typeof value === 'string' && value.trim());
  return value.trim();
}

function count(value: number): number {
  assert(Number.isSafeInteger(value) && value >= 0);
  return value;
}

function optionalCount(value: number | null | undefined): number | null {
  return value == null ? null : count(value);
}

function instant(value: string): string {
  assert(typeof value === 'string' && Number.isFinite(Date.parse(value)));
  return new Date(value).toISOString();
}

function publicImage(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value.length > 4096) return null;
  const candidate = value.trim();
  const match = /^(https:\/\/[^/]+)?(\/.+)$/.exec(candidate);
  if (!match || /[?#\\]/.test(candidate) || /[\u0000-\u001f\u007f]/.test(candidate)) return null;
  const [, origin = ORIGIN, path] = match;

  try {
    // Check the original path before URL parsing can normalize dot segments.
    const segments = path.slice(1).split('/').map(segment => decodeURIComponent(segment));
    if (segments.some(segment => !segment.trim() || /^\.\.?$/.test(segment.trim())
      || /[/\\%?#;\u0000-\u001f\u007f]/.test(segment)
      || /^(?:auth|authenticated|private|sign|signed|registration(?:[-_]uploads)?)$/i.test(segment))) return null;

    if (origin === ORIGIN) {
      if (!SITE_IMAGE_PATH.test(path)) return null;
    } else if (origin === 'https://hockeylifehl.com') {
      if (!path.startsWith('/wp-content/uploads/') || segments.length < 3) return null;
    } else {
      if (!PUBLIC_STORAGE_ORIGINS.has(origin) || !path.startsWith('/storage/v1/object/public/')
        || segments.length < 6 || !PUBLIC_STORAGE_BUCKETS.has(path.split('/')[5])) return null;
    }
    return new URL(path, origin).href;
  } catch {
    return null;
  }
}

function club(team: TeamRow, leagueId: string): Club {
  assert(team.league_id === leagueId);
  return {
    id: requiredText(team.id),
    name: requiredText(team.name),
    logo: publicImage(team.logo_url),
    color: /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(team.primary_color ?? '') ? team.primary_color : null,
  };
}

function unique<T extends { id: string }>(rows: T[]): T[] {
  assert(new Set(rows.map(row => row.id)).size === rows.length);
  return rows;
}

function joined<T>(value: T | T[] | null): T | null {
  if (!Array.isArray(value)) return value;
  assert(value.length <= 1);
  return value[0] ?? null;
}

async function allPages<T extends { id: string }>(read: (offset: number, end: number) => PromiseLike<Page<T>>): Promise<T[]> {
  const rows: T[] = [];
  let expected: number | null = null;
  do {
    const page = await read(rows.length, rows.length + PAGE_SIZE - 1);
    assert(!page.error && page.data && page.count !== null);
    const total = count(page.count);
    assert(total >= rows.length && (expected === null || total === expected));
    assert(page.data.length === Math.min(PAGE_SIZE, total - rows.length));
    expected = total;
    rows.push(...page.data);
  } while (rows.length < expected);
  return unique(rows);
}

async function readGames(league: League, season: Season): Promise<Game[]> {
  const client = await createClient();
  const rows = await allPages((from, to) => client.from('games')
    .select(`id,league_id,season_id,scheduled_at,location,home_team_id,away_team_id,home_score,away_score,status,game_type,
      home_team:teams!games_home_team_id_fkey(id,name,league_id,logo_url,primary_color,team_type),
      away_team:teams!games_away_team_id_fkey(id,name,league_id,logo_url,primary_color,team_type)`, { count: 'exact' })
    .eq('league_id', league.id).eq('season_id', season.id)
    .order('scheduled_at', { ascending: true }).order('id', { ascending: true })
    .range(from, to));

  return rows.flatMap((row): Game[] => {
    assert(row.league_id === league.id && row.season_id === season.id);
    if (row.location?.startsWith('[aggregate-only]') || row.status === 'cancelled' || row.status === 'postponed') return [];
    assert(Object.hasOwn(GAME_STATUS, row.status));
    const status = GAME_STATUS[row.status as keyof typeof GAME_STATUS];
    const homeTeam = joined<TeamRow>(row.home_team);
    const awayTeam = joined<TeamRow>(row.away_team);
    assert(homeTeam && awayTeam && homeTeam.id === row.home_team_id
      && awayTeam.id === row.away_team_id && row.home_team_id !== row.away_team_id);
    const home = club(homeTeam, league.id);
    const away = club(awayTeam, league.id);
    if (!isPublicFacingTeam(homeTeam) || !isPublicFacingTeam(awayTeam)) return [];
    const homeScore = status === 'scheduled' ? null : optionalCount(row.home_score);
    const awayScore = status === 'scheduled' ? null : optionalCount(row.away_score);
    assert(status !== 'final' || (homeScore !== null && awayScore !== null));
    return [{
      id: requiredText(row.id), at: instant(row.scheduled_at), venue: row.location?.trim() || null,
      home, away, status, homeScore, awayScore, type: row.game_type?.trim() ?? '',
    }];
  }).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

async function readTeams(leagueId: string): Promise<Map<string, { club: Club; public: boolean }>> {
  const client = await createClient();
  const rows = await allPages((from, to) => client.from('teams')
    .select('id,name,league_id,logo_url,primary_color,team_type', { count: 'exact' })
    .eq('league_id', leagueId).order('id', { ascending: true }).range(from, to));
  return new Map(rows.map(row => {
    const team = row as TeamRow;
    return [team.id, { club: club(team, leagueId), public: isPublicFacingTeam(team) }];
  }));
}

type Teams = Awaited<ReturnType<typeof readTeams>>;

async function readStandings(league: League, season: Season, teams: Promise<Teams>): Promise<Standing[]> {
  const [source, config, clubs] = await Promise.all([
    getStandings(league.id, season.id, { strict: true }),
    readPublicStandingsConfig(league, season),
    teams,
  ]);
  unique(source.map(row => ({ id: requiredText(row.team_id) })));
  for (const row of source) {
    assert(clubs.get(row.team_id)?.public);
    [row.games_played, row.wins, row.losses, row.ties, row.points, row.goals_for, row.goals_against].forEach(count);
    assert(row.goal_differential === row.goals_for - row.goals_against);
  }
  const official = isHockeyLife(league) && ['active', 'playoffs'].includes(season.status)
    && config && 'tiebreakers' in config && hasHeadToHeadRules(config.tiebreakers);
  const ranked = official ? rankHockeyLifeStandings(source, await getHeadToHeadGames(league.id, season.id)) : source;
  return ranked.map((row, index) => {
    const team = clubs.get(row.team_id);
    assert(team);
    return {
      team: team.club, rank: row.displayRank ?? index + 1, gp: row.games_played, w: row.wins,
      l: row.losses, t: row.ties, gf: row.goals_for, ga: row.goals_against, pts: row.points,
    };
  });
}

async function readPlayers(league: League, season: Season, teams: Promise<Teams>): Promise<Player[]> {
  const [skaters, goalies, clubs] = await Promise.all([
    getUnifiedSkaterStatsRows(league.id, season.id, undefined, league.slug, season.name, { strict: true }),
    getUnifiedGoalieStatsRows(league.id, season.id, undefined, league.slug, season.name, { strict: true }),
    teams,
  ]);
  const players = new Map<string, Player>();
  const forRow = (row: UnifiedStatsRowBase & { games_played: number }) => {
    const teamId = row.team_id?.trim();
    const team = teamId ? clubs.get(teamId) : undefined;
    if (teamId) {
      assert(team);
      if (!team.public) return null;
    } else if (!isPublicFacingTeam({ name: row.team_name }) || !(row.games_played > 0)) {
      return null;
    }

    const id = requiredText(row.player_id);
    const name = requiredText(row.player_name);
    const avatar = publicImage(row.avatar_url);
    const player = players.get(id) ?? {
      id, name, avatar, teams: [], skater: false, goalie: false,
      gp: null, g: null, a: null, pts: null, ggp: null, ga: null, gaa: null,
    };
    if (team && !player.teams.some(item => item.id === team.club.id)) player.teams.push(team.club);
    player.avatar ??= avatar;
    players.set(id, player);
    return player;
  };
  for (const row of skaters) {
    const player = forRow(row);
    if (!player) continue;
    assert(!player.skater);
    Object.assign(player, {
      skater: true, gp: optionalCount(row.games_played), g: optionalCount(row.goals),
      a: optionalCount(row.assists), pts: optionalCount(row.points),
    });
  }
  for (const row of goalies) {
    const player = forRow(row);
    if (!player) continue;
    assert(!player.goalie);
    const gaa = row.goals_against_average ?? null;
    assert(gaa === null || (Number.isFinite(gaa) && gaa >= 0));
    Object.assign(player, {
      goalie: true, ggp: optionalCount(row.games_played), ga: optionalCount(row.goals_against),
      gaa: row.goals_against_average_provenance === 'unmeasured' ? null : gaa,
    });
  }
  return [...players.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function mediaPage<T extends { id: string }>(page: Page<T>): T[] {
  assert(!page.error && page.data && page.count !== null);
  assert(page.data.length === Math.min(count(page.count), MEDIA_LIMIT));
  return unique(page.data);
}

function plainText(value: string | null | undefined): string | null {
  return value?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || null;
}

async function readStories(league: League, season: Season, now: string): Promise<Story[]> {
  const client = await createClient();
  const rows = mediaPage(await client.from('articles')
    .select('id,league_id,season_id,slug,title,excerpt,image_url,type,published,published_at', { count: 'exact' })
    .eq('league_id', league.id).eq('season_id', season.id).eq('published', true)
    .in('type', ARTICLE_TYPES).lte('published_at', now)
    .order('published_at', { ascending: false }).order('id', { ascending: true }).limit(MEDIA_LIMIT));

  return rows.flatMap((row): Story[] => {
    if (row.league_id !== league.id || row.season_id !== season.id || row.published !== true
      || !ARTICLE_TYPES.includes(row.type) || !row.published_at || Date.parse(row.published_at) > Date.parse(now)) return [];
    assert(row.slug && /^[a-z\d][a-z\d._~-]{0,159}$/i.test(row.slug));
    return [{
      id: requiredText(row.id), title: requiredText(plainText(row.title)),
      url: `${ORIGIN}/hockey-life/news/${encodeURIComponent(row.slug)}`, excerpt: plainText(row.excerpt),
      image: publicImage(row.image_url), published: instant(row.published_at),
    }];
  }).sort((a, b) => b.published.localeCompare(a.published) || a.id.localeCompare(b.id));
}

async function readPhotoPage(client: Awaited<ReturnType<typeof createClient>>, leagueId: string, now: string, seasonId?: string): Promise<Photo[]> {
  const query = client.from('gallery_photos')
    .select('id,url,caption,created_at,gallery_id,league_gallery!inner(id,title,league_id,season_id,is_published,created_at)', { count: 'exact' })
    .eq('league_gallery.league_id', leagueId).eq('league_gallery.is_published', true)
    .lte('league_gallery.created_at', now).lte('created_at', now);
  if (seasonId !== undefined) query.eq('league_gallery.season_id', seasonId);
  const rows = mediaPage(await query
    .order('created_at', { ascending: false }).order('id', { ascending: true }).limit(MEDIA_LIMIT));

  return rows.flatMap((row): Photo[] => {
    const album = joined(row.league_gallery);
    if (!album || album.id !== row.gallery_id || album.league_id !== leagueId
      || (seasonId !== undefined && album.season_id !== seasonId)
      || album.is_published !== true || instant(album.created_at) > now || instant(row.created_at) > now) return [];
    const url = publicImage(row.url);
    return url ? [{ id: requiredText(row.id), url, alt: plainText(row.caption) ?? requiredText(plainText(album.title)) }] : [];
  });
}

async function readPhotos(league: League, season: Season, now: string): Promise<Photo[]> {
  const client = await createClient();
  const seasonPhotos = await readPhotoPage(client, league.id, now, season.id);
  return seasonPhotos.length ? seasonPhotos : readPhotoPage(client, league.id, now);
}

export async function loadCore(league: League, season: Season, zone: string, skipPhotos = false): Promise<Core> {
  assert(isHockeyLife(league) && season.league_id === league.id && season.id && zone === 'America/Toronto');
  const now = new Date().toISOString();
  const teams = readTeams(league.id);
  const [games, standings, players, stories, photos] = await Promise.allSettled([
    readGames(league, season), readStandings(league, season, teams), readPlayers(league, season, teams),
    readStories(league, season, now), skipPhotos ? Promise.resolve<Photo[]>([]) : readPhotos(league, season, now),
  ]);
  const unavailable: Core['unavailable'] = [];
  if (games.status === 'rejected') unavailable.push('games');
  if (standings.status === 'rejected') unavailable.push('standings');
  if (players.status === 'rejected') unavailable.push('players');
  if (stories.status === 'rejected') unavailable.push('stories');
  if (photos.status === 'rejected') unavailable.push('photos');
  return {
    games: games.status === 'fulfilled' ? games.value : [],
    standings: standings.status === 'fulfilled' ? standings.value : [],
    players: players.status === 'fulfilled' ? players.value : [],
    stories: stories.status === 'fulfilled' ? stories.value : [],
    photos: photos.status === 'fulfilled' ? photos.value : [],
    unavailable,
  };
}
