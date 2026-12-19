import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn(), createServiceRoleClient: jest.fn() }));

import { revalidatePath } from 'next/cache';
import { createClient, createServiceRoleClient } from '@/lib/supabase/server';
import * as statCorrectionActions from '../stat-corrections';
import { addGameEvent, deleteGameEvent, getGameEventsForCorrection, recalculateGameStats } from '../stat-corrections';

const GAME_ID = '00000000-0000-4000-8000-000000000001';
const LEAGUE_ID = '00000000-0000-4000-8000-000000000002';
const SEASON_ID = '00000000-0000-4000-8000-000000000003';
const ADMIN_ID = '00000000-0000-4000-8000-000000000004';
const REQUEST_ID = '00000000-0000-4000-8000-000000000098';

function chain(result: unknown) {
  const query: any = {
    select: jest.fn(() => query), eq: jest.fn(() => query),
    maybeSingle: jest.fn(async () => result), single: jest.fn(async () => result),
  };
  return query;
}

function promiseChain(result: unknown) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- emulate Supabase's dynamic fluent builder
  const query: any = {
    select: jest.fn(() => query),
    eq: jest.fn(() => query),
    in: jest.fn(() => query),
    is: jest.fn(() => query),
    order: jest.fn(() => query),
    maybeSingle: jest.fn(async () => result),
    single: jest.fn(async () => result),
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return query;
}

function installAdminAuth() {
  const authClient = {
    auth: { getUser: jest.fn(async () => ({ data: { user: { id: ADMIN_ID } }, error: null })) },
    from: jest.fn((table: string) => {
      if (table === 'leagues') return chain({ data: { created_by: 'other', organizations: null }, error: null });
      if (table === 'league_memberships') return chain({ data: { role: 'admin' }, error: null });
      throw new Error(`Unexpected auth table: ${table}`);
    }),
  };
  (createClient as jest.MockedFunction<typeof createClient>).mockResolvedValue(authClient as never);
}

describe('getGameEventsForCorrection goalie capture read', () => {
  it('loads goalie capture state and named appearances with their exact team sides', async () => {
    jest.clearAllMocks();
    installAdminAuth();
    const selections = new Map<string, string>();
    const appearance = {
      player_id: '00000000-0000-4000-8000-000000000006',
      team_id: '00000000-0000-4000-8000-000000000008',
      team_type: 'away',
      player: { full_name: 'Away Goalie' },
    };
    const results: Record<string, unknown> = {
      games: { data: {
        id: GAME_ID, league_id: LEAGUE_ID, season_id: SEASON_ID,
        home_team_id: '00000000-0000-4000-8000-000000000007',
        away_team_id: '00000000-0000-4000-8000-000000000008',
        home_score: 1, away_score: 2, status: 'completed', goalie_capture_status: 'complete',
      }, error: null },
      game_events: { data: [], error: null },
      team_rosters: { data: [], error: null },
      game_checkins: { data: [], error: null },
      sub_invitations: { data: [], error: null },
      game_goalie_appearances: { data: [appearance], error: null },
    };
    const serviceClient = {
      from: jest.fn((table: string) => {
        const query = promiseChain(results[table]);
        query.select.mockImplementation((projection: string) => {
          selections.set(table, projection);
          return query;
        });
        return query;
      }),
    };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);

    const result = await getGameEventsForCorrection(GAME_ID);

    expect(selections.get('games') ?? '').toContain('goalie_capture_status');
    expect(serviceClient.from).toHaveBeenCalledWith('game_goalie_appearances');
    expect(result).toMatchObject({
      success: true,
      data: {
        goalieCaptureStatus: 'complete',
        goalieAppearances: [{
          playerId: appearance.player_id,
          teamId: appearance.team_id,
          teamType: 'away',
          fullName: 'Away Goalie',
        }],
      },
    });
  });

  it('fails closed when the goalie appearance read returns an error', async () => {
    jest.clearAllMocks();
    installAdminAuth();
    const results: Record<string, unknown> = {
      games: { data: {
        id: GAME_ID, league_id: LEAGUE_ID, season_id: SEASON_ID,
        home_team_id: '00000000-0000-4000-8000-000000000007',
        away_team_id: '00000000-0000-4000-8000-000000000008',
        home_score: 0, away_score: 0, status: 'completed', goalie_capture_status: 'complete',
      }, error: null },
      game_events: { data: [], error: null },
      team_rosters: { data: [], error: null },
      game_checkins: { data: [], error: null },
      sub_invitations: { data: [], error: null },
      game_goalie_appearances: { data: null, error: { message: 'appearance read failed' } },
    };
    const serviceClient = {
      from: jest.fn((table: string) => promiseChain(results[table])),
    };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);

    await expect(getGameEventsForCorrection(GAME_ID)).resolves.toEqual({
      success: false,
      error: 'Failed to load goalie appearances',
    });
  });
});

describe('recalculateGameStats atomic writer', () => {
  let consoleErrorSpy: ReturnType<typeof jest.spyOn>;
  beforeEach(() => {
    jest.clearAllMocks();
    installAdminAuth();
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => consoleErrorSpy.mockRestore());

  it('returns failure, records the primary database error, and never falls back to partial writes', async () => {
    const failureAudit = jest.fn(async () => ({ error: null }));
    const rpc = jest.fn(async () => ({ data: null, error: {
      code: '42P10', message: 'no unique constraint', details: 'do not persist this',
    } }));
    const serviceClient = {
      rpc,
      from: jest.fn((table: string) => {
        if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, season_id: SEASON_ID, status: 'completed' }, error: null });
        if (table === 'game_audit_log') return { insert: failureAudit };
        throw new Error(`Unexpected service table: ${table}`);
      }),
    };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);

    await expect(recalculateGameStats(GAME_ID)).resolves.toEqual({ success: false, error: 'Failed to recalculate stats' });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('recalculate_game_stats_atomic', {
      p_game_id: GAME_ID, p_changed_by: ADMIN_ID,
    });
    expect(failureAudit).toHaveBeenCalledWith(expect.objectContaining({
      action: 'stat_correction_recalculate_failed',
      new_data: { primary_error: { code: '42P10', message: 'no unique constraint' } },
    }));
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('returns the atomic RPC result without a fallback or duplicate success audit', async () => {
    const rpc = jest.fn(async () => ({ data: { game_id: GAME_ID, home_score: 2, away_score: 1 }, error: null }));
    const serviceClient = {
      rpc,
      from: jest.fn((table: string) => {
        if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, season_id: SEASON_ID, status: 'completed' }, error: null });
        throw new Error(`Unexpected service table: ${table}`);
      }),
    };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);

    await expect(recalculateGameStats(GAME_ID)).resolves.toEqual({ success: true, data: { homeScore: 2, awayScore: 1 } });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith('/');
  });

  it('does not recalculate an in-progress game before its goal capture is declared complete', async () => {
    const rpc = jest.fn(async () => ({ data: { home_score: 0, away_score: 0 }, error: null }));
    const serviceClient = {
      rpc,
      from: jest.fn((table: string) => {
        if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, season_id: SEASON_ID, status: 'in_progress' }, error: null });
        throw new Error(`Unexpected service table: ${table}`);
      }),
    };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);

    await expect(recalculateGameStats(GAME_ID)).resolves.toEqual({
      success: false,
      error: 'Only completed games can be recalculated',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('routes add through the single transactional correction RPC', async () => {
    const rpc = jest.fn(async () => ({ data: { game_id: GAME_ID, event_id: GAME_ID }, error: null }));
    const serviceClient = { rpc, from: jest.fn((table: string) => {
      if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, status: 'in_progress', home_team_id: LEAGUE_ID }, error: null });
      if (table === 'game_submissions') return chain({ data: null, error: null });
      throw new Error(`Unexpected direct write table: ${table}`);
    }) };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);
    await expect(addGameEvent({ gameId: GAME_ID, eventType: 'goal', period: 1, teamId: LEAGUE_ID,
      teamType: 'home', playerId: ADMIN_ID })).resolves.toEqual({ success: true, data: { eventId: GAME_ID } });
    expect(rpc).toHaveBeenCalledWith('correct_game_event_atomic', expect.objectContaining({
      p_operation: 'add', p_game_id: GAME_ID, p_changed_by: ADMIN_ID,
    }));
  });

  it('routes soft delete and audit/rebuild through the same transactional RPC', async () => {
    const rpc = jest.fn(async () => ({ data: { game_id: GAME_ID, event_id: GAME_ID }, error: null }));
    const serviceClient = { rpc, from: jest.fn((table: string) => {
      if (table === 'game_events') return chain({ data: { id: GAME_ID, game_id: GAME_ID, event_type: 'goal', player_id: ADMIN_ID, period: 1 }, error: null });
      if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, status: 'in_progress', home_team_id: LEAGUE_ID }, error: null });
      if (table === 'game_submissions') return chain({ data: null, error: null });
      throw new Error(`Unexpected direct write table: ${table}`);
    }) };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);
    await expect(deleteGameEvent(GAME_ID, 'fix')).resolves.toEqual({ success: true, data: undefined });
    expect(rpc).toHaveBeenCalledWith('correct_game_event_atomic', expect.objectContaining({
      p_operation: 'delete', p_event_id: GAME_ID, p_game_id: GAME_ID, p_reason: 'fix',
    }));
  });

  it('requires an explicit complete goal-ledger confirmation before finalizing', async () => {
    const actions = await import('../stat-corrections') as unknown as {
      finalizeAdminGameStats?: (gameId: string, goalCaptureComplete: boolean) => Promise<unknown>;
    };
    expect(typeof actions.finalizeAdminGameStats).toBe('function');
    await expect(actions.finalizeAdminGameStats?.(GAME_ID, false)).resolves.toEqual({
      success: false,
      error: 'Confirm that all goals have been recorded before completing this game',
    });
    expect(createServiceRoleClient).not.toHaveBeenCalled();

    const rpc = jest.fn(async () => ({
      data: { game_id: GAME_ID, status: 'completed', home_score: 5, away_score: 2 },
      error: null,
    }));
    const serviceClient = {
      rpc,
      from: jest.fn((table: string) => {
        if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, status: 'in_progress', home_score: 5, away_score: 2 }, error: null });
        if (table === 'game_submissions') return chain({ data: null, error: null });
        throw new Error(`Unexpected service table: ${table}`);
      }),
    };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);
    await expect(actions.finalizeAdminGameStats?.(GAME_ID, true)).resolves.toEqual({
      success: true,
      data: { homeScore: 5, awayScore: 2 },
    });
    expect(rpc).toHaveBeenCalledWith('finalize_admin_game_stats_atomic', {
      p_game_id: GAME_ID,
      p_changed_by: ADMIN_ID,
      p_goal_capture_complete: true,
    });
    expect(revalidatePath).toHaveBeenCalledWith('/');
  });

  it('submits staged add and delete operations through one admin-authorized batch RPC', async () => {
    const correctBatch = Reflect.get(statCorrectionActions, 'correctGameEventsBatch');
    expect(typeof correctBatch).toBe('function');

    const rpc = jest.fn(async (..._args: unknown[]) => ({ data: { game_id: GAME_ID, home_score: 2, away_score: 1, operation_count: 2 }, error: null }));
    const serviceClient = { rpc, from: jest.fn((table: string) => {
      if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, status: 'completed' }, error: null });
      throw new Error(`Unexpected direct write table: ${table}`);
    }) };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);

    const result = await (correctBatch as unknown as (
      gameId: string,
      requestId: string,
      operations: unknown[],
      reason: string,
    ) => Promise<unknown>)(GAME_ID, REQUEST_ID, [
      { operation: 'add', event: {
        eventType: 'goal', period: 2, teamId: LEAGUE_ID, teamType: 'home', playerId: ADMIN_ID,
        goalieInNetId: '00000000-0000-4000-8000-000000000006',
      } },
      { operation: 'delete', eventId: '00000000-0000-4000-8000-000000000005' },
    ], 'Correct completed game');

    expect(result).toEqual({ success: true, data: { homeScore: 2, awayScore: 1 } });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('correct_game_events_batch_atomic', expect.objectContaining({
      p_game_id: GAME_ID,
      p_changed_by: ADMIN_ID,
      p_request_id: REQUEST_ID,
      p_reason: 'Correct completed game',
      p_operations: [
        expect.objectContaining({ operation: 'add', event: expect.objectContaining({
          client_event_id: `admin-${REQUEST_ID}-0`,
          event_type: 'goal', team_id: LEAGUE_ID, team_type: 'home',
          player_id: ADMIN_ID,
          goalie_in_net_id: '00000000-0000-4000-8000-000000000006',
        }) }),
        { operation: 'delete', event_id: '00000000-0000-4000-8000-000000000005' },
      ],
    }));
    expect(revalidatePath).toHaveBeenCalledWith('/');
  });

  it('reuses a stable request ID and deterministic event ID for an unchanged retry', async () => {
    const correctBatch = Reflect.get(statCorrectionActions, 'correctGameEventsBatch') as unknown as (
      gameId: string,
      requestId: string,
      operations: unknown[],
      reason: string,
    ) => Promise<unknown>;
    const rpc = jest.fn(async (_functionName: string, _payload: Record<string, unknown>) => ({
      data: { game_id: GAME_ID, home_score: 2, away_score: 1, operation_count: 1 }, error: null,
    }));
    const serviceClient = { rpc, from: jest.fn((table: string) => {
      if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, status: 'completed' }, error: null });
      throw new Error(`Unexpected direct write table: ${table}`);
    }) };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);
    installAdminAuth();
    const requestId = '00000000-0000-4000-8000-000000000099';
    const operations = [{ operation: 'add', event: {
      eventType: 'goal', period: 2, teamId: LEAGUE_ID, teamType: 'home', playerId: ADMIN_ID,
    } }];

    await expect(correctBatch(GAME_ID, requestId, operations, 'Retry-safe correction')).resolves.toMatchObject({ success: true });
    await expect(correctBatch(GAME_ID, requestId, operations, 'Retry-safe correction')).resolves.toMatchObject({ success: true });

    expect(rpc).toHaveBeenCalledTimes(2);
    type BatchPayload = {
      p_request_id: string;
      p_operations: Array<{ event: Record<string, unknown> }>;
    };
    const firstPayload = rpc.mock.calls[0][1] as unknown as BatchPayload;
    const retryPayload = rpc.mock.calls[1][1] as unknown as BatchPayload;
    expect(firstPayload.p_request_id).toBe(requestId);
    expect(firstPayload.p_operations[0].event.client_event_id).toBe(`admin-${requestId}-0`);
    expect(firstPayload.p_operations).toEqual(retryPayload.p_operations);
    expect(firstPayload.p_operations[0].event).not.toHaveProperty('entered_at');
    expect(firstPayload.p_operations[0].event).not.toHaveProperty('entered_by');
  });

  it('rejects added events with a missing, null, non-integer, or unsupported period before the RPC', async () => {
    const correctBatch = Reflect.get(statCorrectionActions, 'correctGameEventsBatch') as unknown as (
      gameId: string,
      requestId: string,
      operations: unknown[],
    ) => Promise<unknown>;
    const rpc = jest.fn(async (..._args: unknown[]) => ({ data: { game_id: GAME_ID, home_score: 2, away_score: 1, operation_count: 1 }, error: null }));
    const serviceClient = { rpc, from: jest.fn((table: string) => {
      if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, status: 'completed' }, error: null });
      throw new Error(`Unexpected direct write table: ${table}`);
    }) };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);

    const invalidEvents: Array<Record<string, unknown>> = [
      { eventType: 'goal', teamId: LEAGUE_ID, teamType: 'home', playerId: ADMIN_ID },
      { eventType: 'goal', period: null, teamId: LEAGUE_ID, teamType: 'home', playerId: ADMIN_ID },
      { eventType: 'goal', period: 1.5, teamId: LEAGUE_ID, teamType: 'home', playerId: ADMIN_ID },
      { eventType: 'goal', period: '2', teamId: LEAGUE_ID, teamType: 'home', playerId: ADMIN_ID },
      { eventType: 'goal', period: 0, teamId: LEAGUE_ID, teamType: 'home', playerId: ADMIN_ID },
      { eventType: 'goal', period: 5, teamId: LEAGUE_ID, teamType: 'home', playerId: ADMIN_ID },
    ];

    for (const event of invalidEvents) {
      await expect(correctBatch(GAME_ID, REQUEST_ID, [{ operation: 'add', event }])).resolves.toEqual({
        success: false,
        error: 'Invalid stat correction event',
      });
      expect(rpc).not.toHaveBeenCalled();
    }
  });

  it.each([1, 4])('accepts the supported boundary period %i for an added event', async (period) => {
    const correctBatch = Reflect.get(statCorrectionActions, 'correctGameEventsBatch') as unknown as (
      gameId: string,
      requestId: string,
      operations: unknown[],
    ) => Promise<unknown>;
    const rpc = jest.fn(async (..._args: unknown[]) => ({ data: { game_id: GAME_ID, home_score: 2, away_score: 1, operation_count: 1 }, error: null }));
    const serviceClient = { rpc, from: jest.fn((table: string) => {
      if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, status: 'completed' }, error: null });
      throw new Error(`Unexpected direct write table: ${table}`);
    }) };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);

    await expect(correctBatch(GAME_ID, REQUEST_ID, [{ operation: 'add', event: {
      eventType: 'goal', period, teamId: LEAGUE_ID, teamType: 'home', playerId: ADMIN_ID,
    } }])).resolves.toEqual({ success: true, data: { homeScore: 2, awayScore: 1 } });
    expect(rpc).toHaveBeenCalledWith('correct_game_events_batch_atomic', expect.objectContaining({
      p_operations: [expect.objectContaining({ event: expect.objectContaining({ period }) })],
    }));
  });

  it('submits an empty-net goal with null goalie attribution even if a stale goalie ID is present', async () => {
    const correctBatch = Reflect.get(statCorrectionActions, 'correctGameEventsBatch') as unknown as (
      gameId: string,
      requestId: string,
      operations: unknown[],
    ) => Promise<unknown>;
    const rpc = jest.fn(async (..._args: unknown[]) => ({ data: { game_id: GAME_ID, home_score: 1, away_score: 0, operation_count: 1 }, error: null }));
    const serviceClient = { rpc, from: jest.fn((table: string) => {
      if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, status: 'completed' }, error: null });
      throw new Error(`Unexpected direct write table: ${table}`);
    }) };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);

    await expect(correctBatch(GAME_ID, REQUEST_ID, [{ operation: 'add', event: {
      eventType: 'goal', period: 1, teamId: LEAGUE_ID, teamType: 'home', playerId: ADMIN_ID,
      isEmptyNet: true, goalieInNetId: ADMIN_ID,
    } }])).resolves.toEqual({ success: true, data: { homeScore: 1, awayScore: 0 } });

    expect(rpc).toHaveBeenCalledWith('correct_game_events_batch_atomic', expect.objectContaining({
      p_operations: [expect.objectContaining({ event: expect.objectContaining({
        is_empty_net: true, goalie_in_net_id: null,
      }) })],
    }));
  });

  it('rejects stat correction batches for games that are not completed', async () => {
    const correctBatch = Reflect.get(statCorrectionActions, 'correctGameEventsBatch') as unknown as (
      gameId: string,
      requestId: string,
      operations: unknown[],
    ) => Promise<unknown>;
    const rpc = jest.fn(async (..._args: unknown[]) => ({ data: { game_id: GAME_ID, home_score: 2, away_score: 1, operation_count: 1 }, error: null }));
    const serviceClient = { rpc, from: jest.fn((table: string) => {
      if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, status: 'in_progress' }, error: null });
      throw new Error(`Unexpected direct write table: ${table}`);
    }) };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);

    await expect(correctBatch(GAME_ID, REQUEST_ID, [{ operation: 'delete', eventId: GAME_ID }])).resolves.toEqual({
      success: false,
      error: 'Game must be completed',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects a batch above the supported operation limit before submitting the RPC', async () => {
    const correctBatch = Reflect.get(statCorrectionActions, 'correctGameEventsBatch') as unknown as (
      gameId: string,
      requestId: string,
      operations: unknown[],
    ) => Promise<unknown>;
    const rpc = jest.fn(async (..._args: unknown[]) => ({ data: { game_id: GAME_ID, home_score: 2, away_score: 1, operation_count: 1 }, error: null }));
    const serviceClient = { rpc, from: jest.fn((table: string) => {
      if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, status: 'in_progress', home_team_id: LEAGUE_ID }, error: null });
      if (table === 'game_submissions') return chain({ data: null, error: null });
      throw new Error(`Unexpected direct write table: ${table}`);
    }) };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);

    const tooManyOperations = Array.from({ length: 101 }, () => ({
      operation: 'delete',
      eventId: '00000000-0000-4000-8000-000000000005',
    }));
    await expect(correctBatch(GAME_ID, REQUEST_ID, tooManyOperations)).resolves.toEqual({
      success: false,
      error: 'Invalid stat correction batch',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    { label: 'missing', minutes: undefined },
    { label: 'null', minutes: null },
    { label: 'zero', minutes: 0 },
    { label: 'negative', minutes: -1 },
    { label: 'fractional', minutes: 1.5 },
    { label: 'above the maximum', minutes: 26 },
    { label: 'string', minutes: '2' },
    { label: 'NaN', minutes: Number.NaN },
  ])('rejects a penalty with $label minutes before the batch RPC', async ({ minutes }) => {
    const correctBatch = Reflect.get(statCorrectionActions, 'correctGameEventsBatch') as unknown as (
      gameId: string,
      requestId: string,
      operations: unknown[],
    ) => Promise<unknown>;
    const rpc = jest.fn(async (..._args: unknown[]) => ({ data: { game_id: GAME_ID, home_score: 1, away_score: 0, operation_count: 1 }, error: null }));
    const serviceClient = { rpc, from: jest.fn((table: string) => {
      if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, status: 'completed' }, error: null });
      throw new Error(`Unexpected service table: ${table}`);
    }) };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);
    installAdminAuth();

    await expect(correctBatch(GAME_ID, REQUEST_ID, [{ operation: 'add', event: {
      eventType: 'penalty', period: 2, teamId: LEAGUE_ID, teamType: 'home', playerId: ADMIN_ID,
      penaltyType: 'minor', penaltyMinutes: minutes,
    } }])).resolves.toEqual({ success: false, error: 'Invalid stat correction event' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([1, 25])('accepts %i penalty minutes and submits them to the batch RPC', async (minutes) => {
    const correctBatch = Reflect.get(statCorrectionActions, 'correctGameEventsBatch') as unknown as (
      gameId: string,
      requestId: string,
      operations: unknown[],
    ) => Promise<unknown>;
    const rpc = jest.fn(async (..._args: unknown[]) => ({ data: { game_id: GAME_ID, home_score: 1, away_score: 0, operation_count: 1 }, error: null }));
    const serviceClient = { rpc, from: jest.fn((table: string) => {
      if (table === 'games') return chain({ data: { league_id: LEAGUE_ID, status: 'completed' }, error: null });
      throw new Error(`Unexpected service table: ${table}`);
    }) };
    (createServiceRoleClient as jest.MockedFunction<typeof createServiceRoleClient>).mockReturnValue(serviceClient as never);
    installAdminAuth();

    await expect(correctBatch(GAME_ID, REQUEST_ID, [{ operation: 'add', event: {
      eventType: 'penalty', period: 2, teamId: LEAGUE_ID, teamType: 'home', playerId: ADMIN_ID,
      penaltyType: 'minor', penaltyMinutes: minutes,
    } }])).resolves.toEqual({ success: true, data: { homeScore: 1, awayScore: 0 } });
    expect(rpc).toHaveBeenCalledWith('correct_game_events_batch_atomic', expect.objectContaining({
      p_operations: [expect.objectContaining({ event: expect.objectContaining({ penalty_minutes: minutes }) })],
    }));
  });

  it('fails closed on incomplete or misdirected correction receipts', async () => {
    const valid = { game_id: GAME_ID, home_score: 1, away_score: 2, operation_count: 1 };
    for (const data of [null, {}, { ...valid, game_id: ADMIN_ID }, { ...valid, home_score: null },
      { ...valid, away_score: '2' }, { ...valid, operation_count: 2 }]) {
      const rpc = jest.fn(async () => ({ data, error: null }));
      jest.mocked(createServiceRoleClient).mockReturnValue({ rpc, from: () =>
        chain({ data: { league_id: LEAGUE_ID, status: 'completed' }, error: null }) } as never);
      const result = await statCorrectionActions.correctGameEventsBatch(GAME_ID, REQUEST_ID,
        [{ operation: 'delete', eventId: GAME_ID }]);
      expect(result).toMatchObject({ success: false, code: 'unknown' });
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(revalidatePath).not.toHaveBeenCalled();
    }
  });
});

describe('admin goal entry ownership', () => {
  const game = {
    id: GAME_ID, league_id: LEAGUE_ID, status: 'in_progress', home_team_id: LEAGUE_ID,
    away_team_id: SEASON_ID, home_score: 0, away_score: 1,
  };
  const goal = { gameId: GAME_ID, eventType: 'goal', period: 1, teamId: SEASON_ID,
    teamType: 'away', playerId: ADMIN_ID } as const;
  const completed = { game_id: GAME_ID, status: 'completed', home_score: 0, away_score: 1 };
  const penalty = { ...goal, eventType: 'penalty', penaltyType: 'minor', penaltyMinutes: 2 } as const;
  const eventReceipt = { game_id: GAME_ID, event_id: REQUEST_ID };
  function install({ submission = { data: null, error: null }, scores = {}, receipt = completed, eventType = 'goal' }:
    { submission?: unknown; scores?: Record<string, unknown>; receipt?: unknown; eventType?: string } = {}) {
    const lookup = promiseChain(submission);
    const rpc = jest.fn(async () => ({ data: receipt, error: null }));
    const from = jest.fn((table: string) => {
      if (table === 'games') return chain({ data: { ...game, ...scores }, error: null });
      if (table === 'game_submissions') return lookup;
      if (table === 'team_rosters' && eventType === 'penalty') return promiseChain({
        data: [{ team_id: SEASON_ID, player_id: ADMIN_ID, player_type: 'regular' }], error: null,
      });
      if (table === 'game_events') {
        const query = promiseChain({ data: [], error: null });
        query.single.mockResolvedValue({ data: { id: REQUEST_ID, game_id: GAME_ID, event_type: eventType }, error: null });
        return query;
      }
      return promiseChain({ data: [], error: null });
    });
    jest.mocked(createServiceRoleClient).mockReturnValue({ from, rpc } as never);
    return { lookup, rpc };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    installAdminAuth();
  });

  it.each([1, 25])('allows %i minutes for a real live penalty', async (penaltyMinutes) => {
    const { rpc } = install({ eventType: 'penalty', receipt: eventReceipt });
    await expect(addGameEvent({ ...penalty, penaltyMinutes })).resolves.toMatchObject({ success: true });
    expect(rpc).toHaveBeenCalledWith('correct_game_event_atomic', expect.objectContaining({
      p_event: expect.objectContaining({ event_type: 'penalty', penalty_minutes: penaltyMinutes,
        player_id: ADMIN_ID, assist1_player_id: null, assist2_player_id: null }),
    }));
  });

  it.each([
    { penaltyMinutes: undefined }, { penaltyMinutes: 0 }, { penaltyMinutes: 1.5 }, { penaltyMinutes: 26 },
    { teamId: LEAGUE_ID }, { period: 5 }, { playerId: null }, { playerId: '__spare__' },
    { playerId: REQUEST_ID }, { assist1PlayerId: REQUEST_ID }, { assist2PlayerId: REQUEST_ID },
  ])('rejects invalid live penalty data before writing: %j', async (overrides) => {
    const { rpc } = install({ eventType: 'penalty', receipt: eventReceipt });
    await expect(addGameEvent({ ...penalty, ...overrides })).resolves.toMatchObject({ success: false });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('blocks live saves and protects penalties after submission or completion', async () => {
    for (const options of [
      { eventType: 'save' },
      { eventType: 'penalty', scores: { status: 'completed' } },
      { eventType: 'penalty', submission: { data: { game_id: GAME_ID }, error: null } },
      { eventType: 'penalty', submission: { data: null, error: { message: 'read failed' } } },
    ] as const) {
      const { rpc } = install({ ...options, receipt: eventReceipt });
      await expect(addGameEvent({ ...penalty, eventType: options.eventType })).resolves.toMatchObject({ success: false });
      await expect(deleteGameEvent(REQUEST_ID, 'fix')).resolves.toMatchObject({ success: false });
      expect(rpc).not.toHaveBeenCalled();
    }
  });

  it('preserves a blank saved score on read and refuses to finalize it as zero', async () => {
    const { rpc } = install({ scores: { home_score: null, away_score: null } });
    await expect(getGameEventsForCorrection(GAME_ID)).resolves.toMatchObject({
      success: true, data: { homeScore: null, awayScore: null, status: 'in_progress' },
    });
    await expect(statCorrectionActions.finalizeAdminGameStats(GAME_ID, true)).resolves.toMatchObject({ success: false });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    { data: { game_id: GAME_ID }, error: null },
    { data: null, error: { message: 'lookup failed' } },
    { data: undefined, error: null },
  ])('blocks reads and writes when entry ownership is not clear: %j', async (submission) => {
    const { rpc, lookup } = install({ submission });
    const attempts = await Promise.all([
      getGameEventsForCorrection(GAME_ID), addGameEvent(goal), deleteGameEvent(REQUEST_ID, 'fix'),
      statCorrectionActions.updateGameEvent(REQUEST_ID, { period: 2 }),
      statCorrectionActions.finalizeAdminGameStats(GAME_ID, true),
    ]);
    expect(attempts.map((attempt) => attempt.success)).toEqual([false, false, false, false, false]);
    expect(lookup.eq).toHaveBeenCalledWith('game_id', GAME_ID);
    expect(rpc).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('never routes an in-progress game to the captain finalizer without a submission', async () => {
    for (const status of ['in_progress', 'pending_verification']) {
      install({ scores: { status }, submission: { data: { game_id: GAME_ID }, error: null } });
      await expect(statCorrectionActions.getGameCompletionRoute(GAME_ID)).resolves.toMatchObject({
        success: true, data: { route: 'submission' },
      });
    }
    install();
    await expect(statCorrectionActions.getGameCompletionRoute(GAME_ID)).resolves.toMatchObject({
      success: true, data: { route: 'goals' },
    });
    install({ scores: { status: 'pending_verification' } });
    await expect(statCorrectionActions.getGameCompletionRoute(GAME_ID)).resolves.toMatchObject({ success: false });
    install({ submission: { data: null, error: { message: 'failed' } } });
    await expect(statCorrectionActions.getGameCompletionRoute(GAME_ID)).resolves.toMatchObject({ success: false });
  });

  it('refuses missing, malformed or stale finalization receipts rather than reporting 0–0', async () => {
    for (const receipt of [null, {}, { ...completed, status: 'in_progress' }, { ...completed, game_id: ADMIN_ID },
      { ...completed, home_score: null }, { ...completed, away_score: '1' }, { ...completed, home_score: 1 }]) {
      const { rpc } = install({ receipt });
      await expect(statCorrectionActions.finalizeAdminGameStats(GAME_ID, true)).resolves.toMatchObject({ success: false });
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(revalidatePath).not.toHaveBeenCalled();
    }
  });

  it('refuses invalid single-event receipts and never writes a stale single change after completion', async () => {
    for (const receipt of [null, {}, { event_id: 'bad', game_id: GAME_ID }, { event_id: REQUEST_ID, game_id: ADMIN_ID }]) {
      const { rpc } = install({ receipt });
      await expect(addGameEvent(goal)).resolves.toMatchObject({ success: false });
      await expect(deleteGameEvent(REQUEST_ID, 'fix')).resolves.toMatchObject({ success: false });
      expect(rpc).toHaveBeenCalledTimes(2);
    }
    const { rpc } = install({ scores: { status: 'completed' }, receipt: { event_id: REQUEST_ID, game_id: GAME_ID } });
    await expect(addGameEvent(goal)).resolves.toMatchObject({ success: false });
    await expect(deleteGameEvent(REQUEST_ID, 'fix')).resolves.toMatchObject({ success: false });
    expect(rpc).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('does not turn a missing legacy correction or recalculation receipt into a success', async () => {
    const { rpc } = install({ scores: { status: 'completed' }, receipt: null });
    const outcomes = await Promise.all([
      statCorrectionActions.updateGameEvent(REQUEST_ID, { period: 2 }), recalculateGameStats(GAME_ID),
    ]);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(outcomes.map(({ success }) => success)).toEqual([false, false]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
