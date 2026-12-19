import { adminFinalizeStuckGame, getGame, updateGame, type Game } from '@/lib/actions/games';
import { getGameCompletionRoute } from '@/lib/actions/stat-corrections';

type CompletionResult =
  | { action: 'goals' | 'cancelled' | 'completed' }
  | { action: 'edit'; game: Game }
  | { action: 'error'; error?: string };

// Never use a failed submission finalization as a signal to bypass verification.
export async function startGameCompletion(game: Game, confirmMessage: string): Promise<CompletionResult> {
  try {
    let scheduled: Game | undefined;
    if (game.status === 'scheduled') {
      // The list may predate a score edit or the start of live scoring.
      const current = await getGame(game.id);
      if (!current.success) return { action: 'error', error: current.error };
      if (current.data.status !== 'scheduled') return { action: 'error' };
      if (current.data.home_score == null || current.data.away_score == null) {
        return { action: 'edit', game: current.data };
      }
      scheduled = current.data;
    } else {
      const route = await getGameCompletionRoute(game.id);
      if (!route.success) return { action: 'error', error: route.error };
      if (route.data.route === 'goals' && game.status === 'in_progress') return { action: 'goals' };
      if (route.data.route !== 'submission') return { action: 'error' };
    }

    if (!window.confirm(confirmMessage)) return { action: 'cancelled' };
    const result = scheduled
      ? await updateGame(game.id, { status: 'completed' }, {
          league_id: scheduled.league_id, season_id: scheduled.season_id,
          home_team_id: scheduled.home_team_id, away_team_id: scheduled.away_team_id,
          home_score: scheduled.home_score, away_score: scheduled.away_score,
        })
      : await adminFinalizeStuckGame(game.id);
    if (!result.success) return { action: 'error', error: result.error };
    return result.data?.status === 'completed' ? { action: 'completed' } : { action: 'error' };
  } catch {
    return { action: 'error' };
  }
}
