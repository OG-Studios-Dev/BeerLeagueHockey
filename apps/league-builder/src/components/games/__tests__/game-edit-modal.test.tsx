/** @jest-environment node */
import { JSDOM } from 'jsdom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { Root } from 'react-dom/client';
import type { Game } from '@/lib/actions/games';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost',
});
const browserWindow = dom.window;
for (const key of [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'Element',
  'Node',
  'NodeFilter',
  'MutationObserver',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLFormElement',
  'Event',
  'MouseEvent',
  'KeyboardEvent',
  'PointerEvent',
  'CustomEvent',
  'getComputedStyle',
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: key === 'getComputedStyle'
      ? browserWindow.getComputedStyle.bind(browserWindow)
      : key in browserWindow
        ? browserWindow[key as keyof typeof browserWindow]
        : browserWindow,
    writable: true,
  });
}
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
  configurable: true,
  value: true,
  writable: true,
});

type GameActionMocks = {
  updateGame: jest.MockedFunction<typeof import('@/lib/actions/games').updateGame>;
  rescheduleGame: jest.MockedFunction<typeof import('@/lib/actions/games').rescheduleGame>;
};

let act: typeof import('react').act;
let createRoot: typeof import('react-dom/client').createRoot;
let GameEditModal: typeof import('../game-edit-modal').GameEditModal;
let gameActions: GameActionMocks;
let toast: { error: jest.Mock; success: jest.Mock };

jest.mock('@/lib/actions/games', () => ({
  updateGame: jest.fn(),
  rescheduleGame: jest.fn(),
}));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));

beforeAll(async () => {
  act = (await import('react')).act;
  ({ createRoot } = await import('react-dom/client'));
  ({ GameEditModal } = await import('../game-edit-modal'));
  gameActions = await import('@/lib/actions/games') as unknown as GameActionMocks;
  ({ toast } = await import('sonner') as unknown as {
    toast: { error: jest.Mock; success: jest.Mock };
  });
});

function gameWithNullScores(overrides: Partial<Game> = {}): Game {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    league_id: '00000000-0000-4000-8000-000000000002',
    season_id: '00000000-0000-4000-8000-000000000003',
    home_team_id: '00000000-0000-4000-8000-000000000004',
    away_team_id: '00000000-0000-4000-8000-000000000005',
    home_score: null,
    away_score: null,
    status: 'completed',
    scheduled_at: '2026-10-01T19:00:00.000Z',
    location: 'Test Arena',
    is_rescheduled: false,
    original_scheduled_at: null,
    rescheduled_at: null,
    cancelled_at: null,
    cancellation_reason: null,
    round_number: null,
    game_number: null,
    created_at: '2026-10-01T19:00:00.000Z',
    updated_at: '2026-10-01T19:00:00.000Z',
    home_team: {
      id: '00000000-0000-4000-8000-000000000004',
      name: 'Home Team',
      short_name: 'HOME',
      primary_color: '#123456',
      logo_url: null,
    },
    away_team: {
      id: '00000000-0000-4000-8000-000000000005',
      name: 'Away Team',
      short_name: 'AWAY',
      primary_color: '#654321',
      logo_url: null,
    },
    ...overrides,
  } as unknown as Game;
}

let container: HTMLDivElement;
let root: Root;

async function renderModal(game = gameWithNullScores()) {
  await act(async () => {
    root.render(
      <GameEditModal game={game} open onOpenChange={jest.fn()} />,
    );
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

async function submitForm() {
  const form = document.body.querySelector('form');
  if (!form) throw new Error('Missing edit form');

  await act(async () => {
    form.dispatchEvent(new window.Event('submit', {
      bubbles: true,
      cancelable: true,
    }));
  });
}

describe('GameEditModal', () => {
  beforeEach(() => {
    toast.error.mockReset();
    toast.success.mockReset();
    gameActions.updateGame.mockReset().mockResolvedValue({
      success: true,
      data: gameWithNullScores(),
    });
    gameActions.rescheduleGame.mockReset().mockResolvedValue({
      success: true,
      data: gameWithNullScores(),
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('opens with empty score fields when both persisted scores are null', async () => {
    await renderModal();

    expect(document.body.textContent).toContain('Edit Game');
    expect(document.querySelector<HTMLInputElement>('#homeScore')?.value).toBe('');
    expect(document.querySelector<HTMLInputElement>('#awayScore')?.value).toBe('');
  });

  it('updates location with empty null scores without submitting NaN scores', async () => {
    await renderModal();
    await changeInput('location', 'Updated Arena');
    await submitForm();

    expect(gameActions.updateGame).toHaveBeenCalledWith(
      gameWithNullScores().id,
      { location: 'Updated Arena' },
    );
    expect(gameActions.rescheduleGame).not.toHaveBeenCalled();
  });

  it('reschedules with blank null scores without a score write', async () => {
    await renderModal(gameWithNullScores({ status: 'scheduled' }));
    await changeInput('scheduledAt', '2026-10-02T19:00');
    await submitForm();

    expect(gameActions.rescheduleGame).toHaveBeenCalledTimes(1);
    expect(gameActions.updateGame).not.toHaveBeenCalled();
  });

  it('rejects a cleared partial score attempt before rescheduling', async () => {
    await renderModal(gameWithNullScores({ status: 'scheduled' }));
    await changeInput('homeScore', '1');
    await changeInput('homeScore', '');
    await changeInput('scheduledAt', '2026-10-02T19:00');
    await submitForm();

    expect(toast.error).toHaveBeenCalledWith(
      'Enter both scores as whole numbers between 0 and 99',
    );
    expect(gameActions.rescheduleGame).not.toHaveBeenCalled();
    expect(gameActions.updateGame).not.toHaveBeenCalled();
  });

  it.each([
    ['one score missing', '1', ''],
    ['decimal score', '1.5', '2'],
    ['negative score', '-1', '2'],
    ['score above the maximum', '100', '2'],
  ])('does not write after a reschedule when scores are invalid (%s)', async (_case, home, away) => {
    await renderModal(gameWithNullScores({ status: 'scheduled' }));
    await changeInput('scheduledAt', '2026-10-02T19:00');
    await changeInput('homeScore', home);
    await changeInput('awayScore', away);
    await submitForm();

    expect(toast.error).toHaveBeenCalledWith(
      'Enter both scores as whole numbers between 0 and 99',
    );
    expect(gameActions.rescheduleGame).not.toHaveBeenCalled();
    expect(gameActions.updateGame).not.toHaveBeenCalled();
  });

  it('accepts a 0-0 score entry', async () => {
    await renderModal();
    await changeInput('homeScore', '0');
    await changeInput('awayScore', '0');
    await submitForm();

    expect(gameActions.updateGame).toHaveBeenCalledWith(
      gameWithNullScores().id,
      expect.objectContaining({ home_score: 0, away_score: 0 }),
    );
  });

  it('accepts the configured maximum score', async () => {
    await renderModal();
    await changeInput('homeScore', '99');
    await changeInput('awayScore', '0');
    await submitForm();

    expect(gameActions.updateGame).toHaveBeenCalledWith(
      gameWithNullScores().id,
      expect.objectContaining({ home_score: 99, away_score: 0 }),
    );
  });

  it('does not overwrite a saved in-progress score on a location-only edit', async () => {
    await renderModal(gameWithNullScores({ status: 'in_progress', home_score: 2, away_score: 3 }));
    await changeInput('location', 'New rink');
    await submitForm();
    expect(gameActions.updateGame).toHaveBeenCalledWith(gameWithNullScores().id, { location: 'New rink' });
  });

  it('publishes the score receipt rather than the earlier blank reschedule receipt on reopen', async () => {
    const game = gameWithNullScores({ status: 'in_progress' });
    const rescheduled = { ...game, scheduled_at: '2026-10-02T19:00:00.000Z' };
    const scored = { ...rescheduled, home_score: 0, away_score: 2 };
    gameActions.rescheduleGame.mockResolvedValueOnce({ success: true, data: rescheduled });
    gameActions.updateGame.mockResolvedValueOnce({ success: true, data: scored });
    const onSuccess = jest.fn();
    await act(async () => {
      root.render(<GameEditModal game={game} open onOpenChange={jest.fn()} onSuccess={onSuccess} />);
    });
    await changeInput('scheduledAt', '2026-10-02T19:00');
    await changeInput('homeScore', '0');
    await changeInput('awayScore', '2');
    await submitForm();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith(scored);
  });
});
