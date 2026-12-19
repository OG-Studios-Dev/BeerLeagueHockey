/** @jest-environment node */
import { JSDOM } from 'jsdom';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { Root } from 'react-dom/client';
import type { Game } from '../../../lib/actions/games';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' });
const browserWindow = dom.window;
for (const key of [
  'window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'NodeFilter',
  'MutationObserver', 'HTMLFormElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLButtonElement',
  'Event', 'MouseEvent', 'KeyboardEvent', 'PointerEvent', 'CustomEvent', 'getComputedStyle',
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: key === 'getComputedStyle'
      ? browserWindow.getComputedStyle.bind(browserWindow)
      : key in browserWindow ? browserWindow[key as keyof typeof browserWindow] : browserWindow,
    writable: true,
  });
}
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
  configurable: true, value: true, writable: true,
});

// Use native selects so event selection in jsdom doesn't require pointer geometry.
/* eslint-disable @typescript-eslint/no-explicit-any */
jest.mock('@/components/ui/select', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    Select: ({ value, onValueChange, children }: any) => React.createElement('select', {
      value,
      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onValueChange(event.target.value),
    }, React.createElement('option', { value: '' }, ''), children),
    SelectContent: (props: any) => props.children,
    SelectGroup: (props: any) => React.createElement('optgroup', { label: '' }, props.children),
    SelectItem: ({ value, children }: any) => React.createElement('option', { value }, children),
    SelectLabel: (props: any) => React.createElement('option', { disabled: true }, props.children),
    SelectTrigger: () => null,
    SelectValue: () => null,
  };
});
/* eslint-enable @typescript-eslint/no-explicit-any */
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }), usePathname: () => '/games' }));
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }));
jest.mock('@hockey-life/ui', () => ({ cn: (...args: string[]) => args.filter(Boolean).join(' ') }));
jest.mock('@/lib/actions/ai-articles', () => ({ regenerateGameRecap: jest.fn() }));
jest.mock('@/lib/actions/games', () => ({
  adminFinalizeStuckGame: jest.fn(), updateGame: jest.fn(), getGames: jest.fn(), getGame: jest.fn(),
}));
jest.mock('../game-filters', () => ({ GameFilters: () => null }));
jest.mock('../bulk-actions-bar', () => ({ BulkActionsBar: () => null }));
jest.mock('../cancel-game-modal', () => ({ CancelGameModal: () => null }));
jest.mock('../assign-scorekeeper-modal', () => ({ AssignScorekeeperModal: () => null }));
jest.mock('@/components/games', () => ({
  ...jest.requireActual<object>('../game-edit-modal'), ...jest.requireActual<object>('../stat-correction-modal'),
  CancelGameModal: () => null,
}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn(), createServiceRoleClient: jest.fn() }));
jest.mock('next-intl', () => ({ useTranslations: (section: string) => {
  const messages = jest.requireActual<Record<string, Record<string, string>>>('@/messages/en.json');
  return (key: string, args: Record<string, string> = {}) => messages[section][key]
    .replace(/\{(\w+)\}/g, (_, field) => args[field]);
} }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));

import { createClient, createServiceRoleClient } from '../../../lib/supabase/server';
import { toast } from 'sonner';
import { adminFinalizeStuckGame, getGame, getGames, updateGame } from '../../../lib/actions/games';

const gameId = '00000000-0000-4000-8000-000000000001';
const home = '00000000-0000-4000-8000-000000000002';
const away = '00000000-0000-4000-8000-000000000003';
const admin = '00000000-0000-4000-8000-000000000004';
const league = '00000000-0000-4000-8000-000000000005';
const eventId = '00000000-0000-4000-8000-000000000006';
const initialGame = {
  id: gameId, league_id: league, home_team_id: home, away_team_id: away,
  home_team: { name: 'Home' }, away_team: { name: 'Away' },
  status: 'in_progress', home_score: 1, away_score: 1, scheduled_at: '2026-10-01T19:00:00Z',
};
const awayGoal = { id: eventId, team_id: away, team_type: 'away', event_type: 'goal', period: 1, deleted_at: null };
let game: Omit<typeof initialGame, 'home_score' | 'away_score'> & { home_score: number | null; away_score: number | null };
let events: Record<string, unknown>[];
let submitted: boolean;
let readFailed: boolean;
let ownershipFailed: boolean;
let GamesListClient: typeof import('../games-list-client').GamesListClient;
let GameDetailClient: typeof import('../../dashboard/leagues/game-detail-client').GameDetailClient;
let StatCorrectionModal: typeof import('../stat-correction-modal').StatCorrectionModal;
let createRoot: typeof import('react-dom/client').createRoot;
let root: Root;
let container: HTMLDivElement;
const { act } = React;
const success = jest.fn();
const rpc = jest.fn<(name: string, args: Record<string, unknown>) => Promise<unknown>>();

// Run real actions and the real modal. Only the Supabase transport is simulated.
function from(table: string) {
  const data: Record<string, unknown> = {
    leagues: { created_by: admin }, games: game, game_events: events,
    game_submissions: submitted ? { game_id: gameId } : null,
    team_rosters: [], game_checkins: [], sub_invitations: [], game_goalie_appearances: [],
  };
  if (!(table in data)) throw new Error(`Unexpected table: ${table}`);
  const result = { data: data[table], error: ((table === 'game_events' && readFailed) || (table === 'game_submissions' && ownershipFailed)) ? { message: 'read failed' } : null };
  const chain = {
    select: () => chain, eq: () => chain, in: () => chain, is: () => chain, order: () => chain,
    then: (resolve: (value: unknown) => unknown) => resolve(result),
    single: async () => table === 'game_events' ? { data: events[0], error: null } : result,
    maybeSingle: async () => result,
  };
  return chain;
}

beforeAll(async () => {
  ({ createRoot } = await import('react-dom/client'));
  ({ StatCorrectionModal } = await import('../stat-correction-modal'));
  ({ GamesListClient } = await import('../games-list-client'));
  ({ GameDetailClient } = await import('../../dashboard/leagues/game-detail-client'));
});

beforeEach(() => {
  jest.clearAllMocks();
  game = { ...initialGame };
  submitted = false;
  readFailed = false;
  ownershipFailed = false;
  window.confirm = jest.fn(() => true);
  jest.mocked(adminFinalizeStuckGame).mockResolvedValue({ success: true, data: { status: 'completed' } });
  jest.mocked(getGame).mockImplementation(async () => ({ success: true, data: { ...game } as Game }));
  jest.mocked(getGames).mockImplementation(async () => ({ success: true, data: { games: [{ ...game } as Game], total: 1 } }));
  jest.mocked(updateGame).mockImplementation(async (_, updates) => {
    game = { ...game, ...updates };
    return { success: true, data: { ...game } as Game };
  });
  events = [];
  rpc.mockReset();
  jest.mocked(createServiceRoleClient).mockReturnValue({ from, rpc } as never);
  jest.mocked(createClient).mockResolvedValue({ from,
    auth: { getUser: async () => ({ data: { user: { id: admin } }, error: null }) },
  } as never);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render(open = true) {
  await act(async () => {
    root.render(<StatCorrectionModal game={game as unknown as Game} open={open}
      onOpenChange={jest.fn()} onSuccess={success} />);
  });
}

function button(name: string) {
  const match = [...document.querySelectorAll('button')].filter((el) =>
    el.textContent === name || el.getAttribute('aria-label') === name || el.title === name).at(-1);
  if (!match) throw new Error(`Missing button ${name}. Visible: ${document.body.textContent}`);
  return match;
}

async function click(name: string) {
  await act(async () => button(name).click());
}

async function select(label: string, value: string) {
  const control = [...document.querySelectorAll('label')].find((el) => el.textContent === label)
    ?.parentElement?.querySelector('select');
  if (!control) throw new Error(`Missing select ${label}`);
  await act(async () => {
    control.value = value;
    control.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
}

async function addGoal(team: string) {
  await click('Add Event');
  await select('Team', team);
  await select('Player', '__spare__');
  await click('Add Event');
}

const complete = 'Confirm goals & complete game';
const confirmation = () => document.querySelector<HTMLInputElement>('#goal-capture-complete')!;

describe('admin goal capture', () => {
  it('adds and deletes a live penalty without assists or a change to the goal count', async () => {
    const player = '00000000-0000-4000-8000-000000000007';
    const roster = [{ team_id: away, player_id: player, player_type: 'regular', jersey_number: 7,
      profiles: { full_name: 'Alex Smith' } }];
    jest.mocked(createServiceRoleClient).mockReturnValue({ rpc, from: (table: string) => {
      const query = from(table);
      if (table === 'team_rosters') query.then = (resolve) => resolve({ data: roster, error: null });
      return query;
    } } as never);
    rpc.mockImplementation(async (_, args) => {
      events = args.p_operation === 'add'
        ? [{ ...args.p_event as object, id: eventId, deleted_at: null }]
        : [];
      return { data: { game_id: gameId, event_id: eventId }, error: null };
    });
    await renderPage('list');
    await click('Edit Stats');
    await click('Add Event');
    expect(document.querySelector('option[value="save"]')).toBeNull();
    await select('Team', 'away');
    await select('First Assist', player);
    await select('Event Type', 'penalty');
    expect(document.body.textContent).not.toContain('First Assist');
    expect(document.querySelector('option[value="__spare__"]')).toBeNull();
    await select('Player', player);
    await select('Penalty Type', 'major');
    await click('Add Event');
    expect(rpc).toHaveBeenCalledWith('correct_game_event_atomic', expect.objectContaining({
      p_operation: 'add', p_game_id: gameId, p_event: expect.objectContaining({
        event_type: 'penalty', team_type: 'away', team_id: away, player_id: player,
        penalty_type: 'major', penalty_minutes: 5, assist1_player_id: null, assist2_player_id: null,
      }),
    }));
    expect(toast.success).toHaveBeenCalledWith('Penalty saved');
    expect(document.body.textContent).toContain('Recorded goals: 0–0');
    await click('Delete penalty');
    expect(rpc).toHaveBeenLastCalledWith('correct_game_event_atomic', expect.objectContaining({
      p_operation: 'delete', p_game_id: gameId, p_event_id: eventId,
    }));
    expect(toast.success).toHaveBeenCalledWith('Penalty deleted');
    expect(document.querySelector('[aria-label="Delete penalty"]')).toBeNull();
    expect(document.body.textContent).toContain('Recorded goals: 0–0');
  });

  it('saves an away goal first, reloads after close, deletes, and requires a matching confirmed score', async () => {
    rpc.mockImplementation(async (name, args) => {
      if (name === 'correct_game_event_atomic') {
        if (args.p_operation === 'delete') events = [{ ...awayGoal, deleted_at: 'deleted' }];
        else events.push({ ...args.p_event as object, id: [eventId, away, home][events.length], deleted_at: null });
        return { data: { game_id: gameId, event_id: events.at(-1)?.id }, error: null };
      }
      return { data: { game_id: gameId, status: 'completed', home_score: 1, away_score: 1 }, error: null };
    });
    await render();
    await addGoal('away');
    expect(rpc).toHaveBeenCalledWith('correct_game_event_atomic', expect.objectContaining({
      p_operation: 'add', p_game_id: gameId, p_event: expect.objectContaining({ team_id: away, team_type: 'away' }),
    }));
    expect(success).not.toHaveBeenCalled();
    await render(false);
    await render();
    expect(document.body.textContent).toContain('Saved score: 1–1');
    expect(document.body.textContent).toContain('Recorded goals: 0–1');
    expect(button(complete).disabled).toBe(true);
    expect(confirmation().disabled).toBe(true);
    expect(toast.success).toHaveBeenCalledWith('Goal saved');
    await click('Delete goal');
    expect(rpc).toHaveBeenLastCalledWith('correct_game_event_atomic', expect.objectContaining({
      p_operation: 'delete', p_event_id: eventId,
    }));
    expect(document.body.textContent).toContain('Recorded goals: 0–0');
    await addGoal('away');
    await addGoal('home');
    expect(document.body.textContent).toContain('Recorded goals: 1–1');
    expect(button(complete).disabled).toBe(true);
    await act(async () => confirmation().click());
    expect(button(complete).disabled).toBe(false);
    await click(complete);
    expect(rpc).toHaveBeenLastCalledWith('finalize_admin_game_stats_atomic', {
      p_game_id: gameId, p_changed_by: admin, p_goal_capture_complete: true,
    });
    expect(success).toHaveBeenCalledWith({ status: 'completed', homeScore: 1, awayScore: 1 });
  });

  it('distinguishes blank from explicit zero and never finalizes from a failed reload', async () => {
    game.home_score = null;
    game.away_score = null;
    await render();
    expect(document.body.textContent).toContain('Saved score: —–—');
    expect(document.body.textContent).toContain('Use Edit to save both scores');
    expect(confirmation().disabled).toBe(true);
    await render(false);
    game.home_score = game.away_score = 0;
    await render();
    await act(async () => confirmation().click());
    expect(button(complete).disabled).toBe(false);
    await render(false);
    readFailed = true;
    await render();
    expect(document.body.textContent).toContain('Failed to load events');
    expect(confirmation()).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('stages a deletion and addition together, with no completed single writes, and reports the final score', async () => {
    game.status = 'completed';
    events = [awayGoal];
    await render();
    await click('Stage event deletion');
    await addGoal('away');
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValue({ data: { game_id: gameId, home_score: 0, away_score: 1, operation_count: 2 }, error: null });
    await click('Apply Corrections');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('correct_game_events_batch_atomic', expect.objectContaining({
      p_operations: [{ operation: 'delete', event_id: eventId },
        { operation: 'add', event: expect.objectContaining({ team_id: away }) }],
    }));
    expect(success).toHaveBeenCalledWith({ status: 'completed', homeScore: 0, awayScore: 1 });
  });
});

async function renderPage(page: 'list' | 'detail') {
  const current = { ...game } as Game;
  await act(async () => {
    root.render(page === 'list'
      ? <GamesListClient initialGames={[current]} leagueId={league} initialSeasons={[]} initialTeams={[]} />
      : <GameDetailClient game={current} leagueId={league} />);
  });
}

async function changeInput(id: string, value: string) {
  const input = document.body.querySelector<HTMLInputElement>(`#${id}`);
  if (!input) throw new Error(`Missing input ${id}`);

  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )?.set;
    setter?.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
}

const entry = 'Enter goals & complete game';

describe('game list and detail entry points', () => {
  it('exposes Edit Stats before completion and resumes from the separate Complete Game control', async () => {
    game.home_score = 0;
    await renderPage('list');
    expect(button('Edit Stats')).not.toBe(button('Complete Game'));
    await click('Edit Stats');
    expect(window.confirm).not.toHaveBeenCalled();
    rpc.mockImplementationOnce(async () => {
      events = [awayGoal];
      return { data: { game_id: gameId, event_id: eventId }, error: null };
    });
    await addGoal('away');
    await click('Close');
    expect(game.status).toBe('in_progress');
    await click('Complete Game');
    expect(document.body.textContent).toContain('Recorded goals: 0–1');
    expect(adminFinalizeStuckGame).not.toHaveBeenCalled();
    expect(updateGame).not.toHaveBeenCalled();
    expect(button(complete).disabled).toBe(true);
  });

  it('asks before starting a scheduled game from Edit Stats and never marks it complete', async () => {
    game.status = 'scheduled';
    await renderPage('list');
    jest.mocked(window.confirm).mockReturnValueOnce(false);
    await click('Edit Stats');
    expect(updateGame).not.toHaveBeenCalled();
    await click('Edit Stats');
    expect(updateGame).toHaveBeenCalledWith(gameId, { status: 'in_progress' });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(entry);
    expect(adminFinalizeStuckGame).not.toHaveBeenCalled();
  });

  it.each(['list', 'detail'] as const)('opens goals from %s, saves partial progress, reopens and completes explicitly', async (page) => {
    game.home_score = 0;
    await renderPage(page);
    const open = page === 'list' ? 'Complete Game' : entry;
    await click(open);
    expect(adminFinalizeStuckGame).not.toHaveBeenCalled();
    expect(window.confirm).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(entry);
    rpc.mockImplementationOnce(async () => {
      events = [awayGoal];
      return { data: { game_id: gameId, event_id: eventId }, error: null };
    });
    await addGoal('away');
    await click('Close');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click(open);
    expect(document.body.textContent).toContain('Recorded goals: 0–1');
    expect(button(complete).disabled).toBe(true);
    await act(async () => confirmation().click());
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await click(complete);
    expect(toast.error).toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(toast.success).not.toHaveBeenCalledWith(expect.stringContaining('Game completed'));
    rpc.mockImplementationOnce(async () => {
      game.status = 'completed';
      return { data: { game_id: gameId, status: 'completed', home_score: 0, away_score: 1 }, error: null };
    });
    await click(complete);
    expect(toast.success).toHaveBeenCalledWith('Game completed. Final score: 0 - 1');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click('Edit Stats');
    expect(button('Apply Corrections').disabled).toBe(true);
    expect(confirmation()).toBeNull();
  });

  it.each(['list', 'detail'] as const)('recovers a blank score through Edit on %s and reloads the new target', async (page) => {
    game.home_score = game.away_score = null;
    await renderPage(page);
    const open = page === 'list' ? 'Complete Game' : entry;
    await click(open);
    expect(document.body.textContent).toContain('Use Edit to save both scores');
    await click('Edit score');
    await changeInput('homeScore', '0');
    await changeInput('awayScore', '1');
    await click('Save Changes');
    expect(updateGame).toHaveBeenCalledWith(gameId, expect.objectContaining({ home_score: 0, away_score: 1 }));
    await click(open);
    expect(document.body.textContent).toContain('Saved score: 0–1');
    expect(button(complete).disabled).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(['in_progress', 'pending_verification'])('keeps submitted %s games on confirmed lifecycle finalization', async (status) => {
    game.status = status;
    submitted = true;
    await renderPage('list');
    await click('Complete Game');
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(adminFinalizeStuckGame).toHaveBeenCalledWith(gameId);
    expect(toast.success).toHaveBeenCalledWith('Game completed successfully');
    expect(confirmation()).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('fails closed on ownership lookup error and never guesses which finalizer to run', async () => {
    ownershipFailed = true;
    await renderPage('list');
    await click('Complete Game');
    expect(adminFinalizeStuckGame).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('does not announce success when the submission lifecycle still reports pending', async () => {
    submitted = true;
    jest.mocked(adminFinalizeStuckGame).mockResolvedValueOnce({ success: true, data: { status: 'pending_verification' } });
    await renderPage('list');
    await click('Complete Game');
    expect(toast.error).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('opens Edit instead of marking a blank scheduled game complete; leaves existing goals and status alone', async () => {
    game.status = 'scheduled';
    game.home_score = game.away_score = null;
    events = [awayGoal];
    await renderPage('list');
    await click('Complete Game');
    expect(updateGame).not.toHaveBeenCalled();
    expect(adminFinalizeStuckGame).not.toHaveBeenCalled();
    expect(button('Save Changes')).toBeDefined();
    expect(toast.success).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('preserves an explicit scheduled 0–0 and only updates the status after confirmation', async () => {
    game.status = 'scheduled';
    game.home_score = game.away_score = 0;
    await renderPage('list');
    await click('Complete Game');
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(updateGame).toHaveBeenCalledWith(gameId, { status: 'completed' },
      expect.objectContaining({ league_id: league, home_score: 0, away_score: 0 }));
    expect(toast.success).toHaveBeenCalledWith('Game completed successfully');
  });

  it.each(['list', 'detail'] as const)('uses the refreshed score, not stale %s props, when opening Edit', async (page) => {
    await renderPage(page);
    game.home_score = null;
    game.away_score = 2;
    await click(page === 'list' ? 'Complete Game' : entry);
    expect(document.body.textContent).toContain('Saved score: —–2');
    await click('Edit score');
    expect(document.querySelector<HTMLInputElement>('#homeScore')?.value).toBe('');
    expect(document.querySelector<HTMLInputElement>('#awayScore')?.value).toBe('2');
    expect(updateGame).not.toHaveBeenCalled();
  });

  it.each(['lost', 'empty', 'malformed', 'transport'])('locks a committed batch after a %s reply and retries only that payload', async (failure) => {
    game.status = 'completed';
    events = [awayGoal];
    await renderPage('detail');
    await click('Edit Stats');
    await addGoal('home');
    const receipt = { game_id: gameId, operation_count: 1, home_score: 1, away_score: 1 };
    const committed = new Set<unknown>();
    rpc.mockImplementation(async (_, args) => {
      if (committed.has(args.p_request_id)) return { data: receipt, error: null };
      committed.add(args.p_request_id);
      events.push({ ...awayGoal, id: home, team_id: home, team_type: 'home' });
      if (failure === 'lost') throw new Error('response lost');
      if (failure === 'transport') return { data: null, error: { code: '', message: 'fetch failed' } };
      return { data: failure === 'empty' ? null : { ...receipt, operation_count: 2 }, error: null };
    });
    await click('Apply Corrections');
    const first = structuredClone(rpc.mock.calls[0]);
    expect(first[1].p_request_id).toEqual(expect.any(String));
    for (const reopen of [false, true]) {
      if (reopen) {
        await click('Close');
        await click('Edit Stats');
      }
      for (const label of ['Add Event', 'Undo staged correction', 'Stage event deletion']) {
        expect(button(label).disabled).toBe(true);
        await click(label);
      }
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain('may already have been applied');
      expect(document.body.textContent).toContain('Pending corrections (1)');
      expect(rpc).toHaveBeenCalledTimes(1);
    }
    await click('Retry same corrections');
    expect(rpc.mock.calls).toEqual([first, first]);
    expect(events).toHaveLength(2);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click('Edit Stats');
    expect(button('Add Event').disabled).toBe(false);
    expect(button('Apply Corrections').disabled).toBe(true);
  });

  it('unlocks an uncertain batch only when its exact retry proves the winner change was rejected', async () => {
    game.status = 'completed';
    events = [awayGoal];
    await renderPage('detail');
    await click('Edit Stats');
    await addGoal('home');
    rpc.mockRejectedValueOnce(new Error('reply lost')).mockResolvedValueOnce({ data: null, error: {
      code: '23514', message: 'Winner-changing correction of a completed playoff game requires bracket repair',
    } });
    await click('Apply Corrections');
    expect(button('Add Event').disabled).toBe(true);
    await click('Close');
    await click('Edit Stats');
    // A preflight rejection cannot rule out a commit on the previous attempt.
    game.status = 'in_progress';
    await click('Retry same corrections');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(button('Add Event').disabled).toBe(true);
    game.status = 'completed';
    await click('Retry same corrections');
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('playoff winner'));
    expect(button('Add Event').disabled).toBe(false);
    expect(button('Undo staged correction').disabled).toBe(false);
    await click('Undo staged correction');
    expect(button('Apply Corrections').disabled).toBe(true);
  });

  it('keeps a rejected playoff batch intact across close and reopen, then retries the identical request', async () => {
    game.status = 'completed';
    events = [awayGoal];
    await renderPage('detail');
    await click('Edit Stats');
    await click('Stage event deletion');
    await addGoal('home');
    rpc.mockResolvedValue({ data: null, error: {
      code: '23514', message: 'Winner-changing correction of a completed playoff game requires bracket repair',
    } });
    await click('Apply Corrections');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('playoff winner'));
    expect(document.body.textContent).toContain('Pending corrections (2)');
    await click('Close');
    await click('Edit Stats');
    expect(document.body.textContent).toContain('Pending corrections (2)');
    await click('Apply Corrections');
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
    expect(button('Add Event').disabled).toBe(false);
    await click('Undo staged correction');
    expect(document.body.textContent).toContain('Pending corrections (1)');
    expect(toast.success).not.toHaveBeenCalledWith(expect.stringContaining('Corrections applied'));
  });

  it('reloads the ledger after an unconfirmed single write instead of encouraging a duplicate goal', async () => {
    await renderPage('detail');
    await click(entry);
    rpc.mockImplementationOnce(async () => {
      events = [awayGoal];
      return { data: null, error: null };
    });
    await addGoal('away');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
    expect(document.body.textContent).toContain('Recorded goals: 0–1');
    expect(document.body.textContent).not.toContain('Add New Event');
    expect(button(complete).disabled).toBe(true);
  });
});
