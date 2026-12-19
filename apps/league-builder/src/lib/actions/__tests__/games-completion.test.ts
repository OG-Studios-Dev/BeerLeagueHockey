/** @jest-environment node */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { revalidatePath } from 'next/cache';
import { createClient, createServiceRoleClient } from '../../supabase/server';
import { startGameCompletion } from '../../../components/games/game-completion';
import { adminFinalizeStuckGame, adminReopenStuckGame, updateGame, type Game } from '../games';

jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn(), createServiceRoleClient: jest.fn() }));

const initial = {
  id: '00000000-0000-4000-8000-000000000001', league_id: 'league', season_id: 'season',
  home_team_id: 'home', away_team_id: 'away', status: 'scheduled', home_score: 0, away_score: 0,
  playoff_series_id: null, game_type: null, stats_locked_at: null,
};
let row: Record<string, unknown>;
let race: Record<string, unknown>;
const audit = jest.fn();
const writes = jest.fn();
const confirmGame = jest.fn(() => true);

// Snapshot reads, but change the row immediately before evaluating UPDATE predicates.
function from(table: string) {
  if (table === 'game_audit_log') return { insert: audit };
  const filters = new Map<string, unknown>();
  let updates: Record<string, unknown> | undefined;
  const execute = async () => {
    if (table === 'league_memberships') return { data: { role: 'admin' }, error: null };
    if (table === 'leagues') return { data: { slug: null }, error: null };
    if (table !== 'games') throw new Error(`Unexpected ${table}`);
    if (updates) Object.assign(row, race);
    if ([...filters].some(([key, value]) => row[key] !== value)) return { data: null, error: null };
    if (updates) {
      writes(updates);
      Object.assign(row, updates);
    }
    return { data: { ...row }, error: null };
  };
  const filter = (key: string, value: unknown) => { filters.set(key, value); return query; };
  const query = {
    select: () => query, eq: filter, is: filter, single: execute, maybeSingle: execute,
    update: (value: Record<string, unknown>) => { updates = value; return query; },
  };
  return query;
}

beforeEach(() => {
  jest.clearAllMocks();
  row = { ...initial };
  race = {};
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { confirm: confirmGame } });
  jest.mocked(createServiceRoleClient).mockReturnValue({ from } as never);
  jest.mocked(createClient).mockResolvedValue({ from,
    auth: { getUser: async () => ({ data: { user: { id: 'admin' } }, error: null }) },
  } as never);
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
  jest.restoreAllMocks();
});

const complete = () => startGameCompletion({ ...initial } as unknown as Game, 'Confirm');

describe('scheduled completion through the actual server action', () => {
  it.each([
    { status: 'in_progress' }, { status: 'pending_verification' }, { home_score: null },
    { away_score: null }, { home_score: 1 }, { away_score: 1 }, { league_id: 'other' },
    { season_id: 'other' }, { home_team_id: 'other' }, { away_team_id: 'other' },
    { game_type: 'playoff' }, { playoff_series_id: 'series' },
  ])('does not complete, audit or revalidate after a concurrent %j', async (change) => {
    race = change;
    expect(await complete()).toMatchObject({ action: 'error' });
    expect(confirmGame).toHaveBeenCalledTimes(1);
    expect(row).toEqual({ ...initial, ...change });
    expect(writes).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('rejects a new score saved during confirmation, even before the action reads the row', async () => {
    confirmGame.mockImplementationOnce(() => { row.home_score = 2; return true; });
    expect(await complete()).toMatchObject({ action: 'error' });
    expect(writes).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it.each([{ game_type: 'playoff' }, { playoff_series_id: 'series' }])('refuses a tied playoff %j', async (extra) => {
    Object.assign(row, extra);
    expect(await complete()).toMatchObject({ action: 'error' });
    expect(writes).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('preserves scheduled completion from the season sheet only for matching saved scores', async () => {
    const updates = { status: 'completed', home_score: 0, away_score: 0 } as const;
    expect(await updateGame(initial.id, { ...updates, home_score: 2 })).toMatchObject({ success: false });
    expect(writes).not.toHaveBeenCalled();
    expect(await updateGame(initial.id, updates)).toMatchObject({ success: true });
    expect(writes).toHaveBeenCalledWith({ status: 'completed', updated_at: expect.any(String) });
  });

  it('cannot use an unguarded direct update to bypass live scoring', async () => {
    row.status = 'in_progress';
    expect(await updateGame(initial.id, { status: 'completed' })).toMatchObject({ success: false });
    expect(writes).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it.each([{}, { game_type: 'playoff', playoff_series_id: 'series', home_score: 2 }])('completes a matching game %j', async (extra) => {
    Object.assign(row, extra);
    expect(await complete()).toEqual({ action: 'completed' });
    expect(writes).toHaveBeenCalledWith({ status: 'completed', updated_at: expect.any(String) });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalled();
  });
});

describe('league-sites lifecycle receipts', () => {
  it('uses the submission RPC without a cross-site secret and checks game and status before reporting success', async () => {
    jest.replaceProperty(process, 'env', { NODE_ENV: 'test' });
    const request = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no external calls'));
    row.status = 'in_progress';
    const rpc = jest.fn<() => Promise<unknown>>()
      .mockResolvedValueOnce({ error: { code: '23514' }, data: null })
      .mockResolvedValueOnce({ error: null, data: { game_id: 'other', status: 'completed' } })
      .mockResolvedValueOnce({ error: null, data: { game_id: initial.id, status: 'pending_verification' } })
      .mockResolvedValueOnce({ error: null, data: { game_id: initial.id, status: 'completed' } });
    jest.mocked(createServiceRoleClient).mockReturnValue({ from, rpc } as never);
    for (let i = 0; i < 3; i++) expect(await adminFinalizeStuckGame(initial.id)).toMatchObject({ success: false });
    expect(audit).not.toHaveBeenCalled();
    expect(await adminFinalizeStuckGame(initial.id)).toEqual({ success: true, data: { status: 'completed' } });
    expect(rpc).toHaveBeenCalledWith('finalize_game_stats_atomic', { p_game_id: initial.id, p_allow_unverified: true });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
  });

  it('never runs submission finalization for an unauthenticated request', async () => {
    jest.replaceProperty(process, 'env', { NODE_ENV: 'test' });
    const rpc = jest.fn();
    jest.mocked(createServiceRoleClient).mockReturnValue({ from, rpc } as never);
    jest.mocked(createClient).mockResolvedValue({ auth: {
      getUser: async () => ({ data: { user: null }, error: null }),
    } } as never);
    expect(await adminFinalizeStuckGame(initial.id)).toMatchObject({ success: false, error: 'Unauthorized' });
    expect(rpc).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('starts a scheduled game without changing its score', async () => {
    expect(await updateGame(initial.id, { status: 'in_progress' })).toMatchObject({
      success: true, data: { status: 'in_progress', home_score: 0, away_score: 0 },
    });
  });

  it('does not restart a game completed after clicking Edit Stats', async () => {
    race = { status: 'completed' };
    expect(await updateGame(initial.id, { status: 'in_progress' })).toMatchObject({ success: false });
    expect(writes).not.toHaveBeenCalled();
  });

  it.each([
    { run: adminFinalizeStuckGame, status: 'completed' },
    { run: adminReopenStuckGame, status: 'in_progress' },
  ])('requires explicit $status before audit or success', async ({ run, status }) => {
    jest.replaceProperty(process, 'env', { NODE_ENV: 'test', REVALIDATION_SECRET: 'offline-fixture', LEAGUE_SITES_URL: 'https://offline.invalid' });
    jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ success: true }))
      .mockResolvedValueOnce(Response.json({ success: true, status }));
    expect(await run(initial.id)).toMatchObject({ success: false });
    expect(audit).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(await run(initial.id)).toEqual({ success: true, data: { status } });
    expect(audit).toHaveBeenCalledTimes(1);
  });
});
