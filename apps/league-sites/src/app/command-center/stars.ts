import 'server-only';
import { assertStrictCompleteResult } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { findApprovedPlayerArtwork, loadPlayerArtworkManifest, PLAYER_ARTWORK_LEAGUE_ID } from './artwork';
import { dueEditions, modelWeeks, PUBLIC_NEWS_TYPES } from './stars-model';
import type { Game, Player, Week } from './types';

export async function loadWeeks(
  leagueId: string, seasonId: string, zone: string, games: Game[], players: Player[],
): Promise<Week[]> {
  const now = Date.now();
  const cutoff = new Date(now).toISOString();
  const scope = { leagueId, seasonId, now };
  const supabase = await createClient();
  const editionResult = await supabase.from('newspaper_editions')
    .select('league_id,season_id,period_start,period_end,article_id,status,published_at,stars:edition_json->stars,gameIds:edition_json->source->gameIds', { count: 'exact' })
    .eq('league_id', leagueId)
    .eq('season_id', seasonId)
    .eq('status', 'published')
    .eq('edition_json->>status', 'published')
    .eq('edition_json->>leagueId', leagueId)
    .eq('edition_json->>seasonId', seasonId)
    .lte('published_at', cutoff);
  assertStrictCompleteResult(editionResult.data, editionResult.count, editionResult.error, true, 'weekly stars editions');

  const editions = dueEditions(editionResult.data ?? [], scope);
  const articleIds = [...new Set(editions.map((edition) => edition.articleId))];
  let articles: unknown[] = [];
  if (articleIds.length) {
    const articleResult = await supabase.from('articles')
      .select('id,league_id,season_id,slug,type,published,published_at', { count: 'exact' })
      .in('id', articleIds)
      .in('type', PUBLIC_NEWS_TYPES)
      .eq('league_id', leagueId)
      .eq('published', true)
      .lte('published_at', cutoff);
    assertStrictCompleteResult(articleResult.data, articleResult.count, articleResult.error, true, 'weekly stars articles');
    articles = articleResult.data ?? [];
  }

  const weeks = modelWeeks(games, editions, articles, zone, scope);
  const currentPlayers = new Map(players.map((player) => [player.id, player]));
  const needsArtwork = leagueId === PLAYER_ARTWORK_LEAGUE_ID && weeks.some(({ stars }) =>
    stars.length > 0 && Boolean(currentPlayers.get(stars[0].id)?.avatar),
  );
  const manifest = needsArtwork ? await loadPlayerArtworkManifest() : null;
  return weeks.map((week) => ({
    ...week,
    stars: week.stars.map((star, rank) => {
      const player = currentPlayers.get(star.id);
      const artwork = rank === 0 && player?.avatar
        ? findApprovedPlayerArtwork(manifest, leagueId, star.id, player.avatar)?.imageUrl ?? null
        : null;
      return { ...star, artwork, goalie: player?.goalie ?? false };
    }),
  }));
}
