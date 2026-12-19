/** @jest-environment node */
import { JSDOM } from 'jsdom';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { Root } from 'react-dom/client';
import type { StatCorrectionBatchOperation } from '../../../lib/actions/stat-corrections';
import * as statCorrectionQueue from '../stat-correction-queue';
import { getPendingOperationsForGame, togglePendingDelete } from '../stat-correction-queue';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' });
const browserWindow = dom.window;
for (const key of [
  'window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'NodeFilter',
  'MutationObserver', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLButtonElement',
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

/* eslint-disable @typescript-eslint/no-explicit-any, react/display-name -- render the real modal with lightweight DOM primitives */
jest.mock('@/components/ui/button', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return { Button: (props: any) => React.createElement('button', props, props.children) };
});
jest.mock('@/components/ui/dialog', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const wrapper = (tag: string) => (props: any) => React.createElement(tag, props, props.children);
  return {
    Dialog: ({ open, children }: any) => open ? React.createElement(React.Fragment, null, children) : null,
    DialogContent: wrapper('div'), DialogDescription: wrapper('div'), DialogFooter: wrapper('div'),
    DialogHeader: wrapper('div'), DialogTitle: wrapper('h2'),
  };
});
jest.mock('@/components/ui/label', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return { Label: (props: any) => React.createElement('label', props, props.children) };
});
jest.mock('@/components/ui/input', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return { Input: (props: any) => React.createElement('input', props) };
});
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
jest.mock('@/lib/actions/stat-corrections', () => ({
  getGameEventsForCorrection: jest.fn(),
  correctGameEventsBatch: jest.fn(),
}));
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));

let act: typeof import('react').act;
let createRoot: typeof import('react-dom/client').createRoot;
let StatCorrectionModal: typeof import('../stat-correction-modal').StatCorrectionModal;
let getGameEventsForCorrection: any;
let correctGameEventsBatch: any;
let toast: { error: jest.Mock; success: jest.Mock };
let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  act = (await import('react')).act;
  ({ createRoot } = await import('react-dom/client'));
  ({ StatCorrectionModal } = await import('../stat-correction-modal'));
  ({ getGameEventsForCorrection, correctGameEventsBatch } = await import('../../../lib/actions/stat-corrections') as any);
  ({ toast } = await import('sonner') as any);
});

beforeEach(() => {
  getGameEventsForCorrection.mockReset();
  correctGameEventsBatch.mockReset().mockResolvedValue({ success: true, data: { homeScore: 1, awayScore: 0 } });
  toast.error.mockReset();
  toast.success.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function renderStatCorrectionModal(data: Record<string, unknown>) {
  getGameEventsForCorrection.mockResolvedValue({ success: true, data: { status: 'completed', ...data } });
  await act(async () => {
    root.render(React.createElement(StatCorrectionModal, {
      game: {
        id: '00000000-0000-4000-8000-000000000001',
        status: 'completed',
        home_team: { name: 'Home Team', short_name: 'HOME', primary_color: '#123456' },
        away_team: { name: 'Away Team', short_name: 'AWAY', primary_color: '#654321' },
      } as any,
      open: true,
      onOpenChange: jest.fn(),
    }));
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

function selectForLabel(labelText: string): HTMLSelectElement | null {
  const label = [...document.body.querySelectorAll('label')]
    .find((element) => element.textContent === labelText);
  return label?.parentElement?.querySelector('select') ?? null;
}

async function changeSelect(select: HTMLSelectElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set;
    setter?.call(select, value);
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
}
/* eslint-enable @typescript-eslint/no-explicit-any, react/display-name */

const EVENT_ID = '00000000-0000-4000-8000-000000000005';

const stagedAdd: StatCorrectionBatchOperation = {
  operation: 'add',
  event: {
    eventType: 'goal', period: 1, teamId: '00000000-0000-4000-8000-000000000002',
    teamType: 'home', playerId: '00000000-0000-4000-8000-000000000004',
  },
};

describe('StatCorrectionModal goalie appearance selection', () => {
  it('offers only the defending side appearance, clears it on a team switch, and forwards the selected goalie', async () => {
    const homeTeamId = '00000000-0000-4000-8000-000000000007';
    const awayTeamId = '00000000-0000-4000-8000-000000000008';
    const homeScorerId = '00000000-0000-4000-8000-000000000009';
    const awayScorerId = '00000000-0000-4000-8000-000000000010';
    const homeGoalieId = '00000000-0000-4000-8000-000000000011';
    const awayGoalieId = '00000000-0000-4000-8000-000000000012';
    const unrecordedGoalieId = '00000000-0000-4000-8000-000000000013';
    const mismatchedGoalieId = '00000000-0000-4000-8000-000000000014';
    await renderStatCorrectionModal({
      events: [],
      rosters: [
        { id: homeScorerId, full_name: 'Home Scorer', jersey_number: 10, team_id: homeTeamId, position: 'forward', attendance_status: 'checked_in' },
        { id: awayScorerId, full_name: 'Away Scorer', jersey_number: 20, team_id: awayTeamId, position: 'forward', attendance_status: 'checked_in' },
        { id: unrecordedGoalieId, full_name: 'Unrecorded Goalie', jersey_number: 30, team_id: awayTeamId, position: 'goalie', attendance_status: 'checked_in' },
      ],
      homeTeamId,
      awayTeamId,
      homeScore: 0,
      awayScore: 0,
      seasonId: '00000000-0000-4000-8000-000000000003',
      leagueId: '00000000-0000-4000-8000-000000000002',
      goalieCaptureStatus: 'complete',
      goalieAppearances: [
        { playerId: homeGoalieId, teamId: homeTeamId, teamType: 'home', fullName: 'Home Goalie' },
        { playerId: awayGoalieId, teamId: awayTeamId, teamType: 'away', fullName: 'Away Goalie' },
        { playerId: mismatchedGoalieId, teamId: homeTeamId, teamType: 'away', fullName: 'Cross-team Goalie' },
      ],
    });

    const addEventButtons = [...document.body.querySelectorAll('button')]
      .filter((button) => button.textContent === 'addEvent');
    await act(async () => addEventButtons[0].click());

    const goalieSelect = selectForLabel('goalieInNet');
    expect(goalieSelect).not.toBeNull();
    expect(goalieSelect!.querySelector(`option[value="${awayGoalieId}"]`)).not.toBeNull();
    expect(goalieSelect!.querySelector(`option[value="${homeGoalieId}"]`)).toBeNull();
    expect(goalieSelect!.querySelector(`option[value="${unrecordedGoalieId}"]`)).toBeNull();
    expect(goalieSelect!.querySelector(`option[value="${mismatchedGoalieId}"]`)).toBeNull();
    await changeSelect(selectForLabel('player')!, homeScorerId);
    await changeSelect(goalieSelect!, awayGoalieId);
    await changeSelect(selectForLabel('team')!, 'away');

    const changedGoalieSelect = selectForLabel('goalieInNet')!;
    expect(changedGoalieSelect.value).toBe('');
    expect(changedGoalieSelect.querySelector(`option[value="${homeGoalieId}"]`)).not.toBeNull();
    expect(changedGoalieSelect.querySelector(`option[value="${awayGoalieId}"]`)).toBeNull();
    await changeSelect(selectForLabel('player')!, awayScorerId);
    expect([...document.body.querySelectorAll('button')]
      .filter((button) => button.textContent === 'addEvent').at(-1)?.disabled).toBe(true);

    await changeSelect(changedGoalieSelect, homeGoalieId);
    const submitAddButton = [...document.body.querySelectorAll('button')]
      .filter((button) => button.textContent === 'addEvent').at(-1)!;
    expect(submitAddButton.disabled).toBe(false);
    await act(async () => submitAddButton.click());
    const applyButton = [...document.body.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('applyCorrections'))!;
    await act(async () => {
      applyButton.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(correctGameEventsBatch).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      expect.stringMatching(/^[0-9a-f-]{36}$/i),
      [expect.objectContaining({ operation: 'add', event: expect.objectContaining({
        eventType: 'goal', teamType: 'away', goalieInNetId: homeGoalieId,
      }) })],
      'Admin stat correction',
    );
  });
});

describe('penalty minute validation', () => {
  it.each([0, 1.5, 26])('rejects invalid penalty minutes %s before staging', async (minutes) => {
    const playerId = '00000000-0000-4000-8000-000000000009';
    const homeTeamId = '00000000-0000-4000-8000-000000000007';
    await renderStatCorrectionModal({
      events: [],
      rosters: [{
        id: playerId, full_name: 'Home Player', jersey_number: 10, team_id: homeTeamId,
        position: 'forward', attendance_status: 'checked_in',
      }],
      homeTeamId,
      awayTeamId: '00000000-0000-4000-8000-000000000008',
      homeScore: 0,
      awayScore: 0,
      seasonId: '00000000-0000-4000-8000-000000000003',
      leagueId: '00000000-0000-4000-8000-000000000002',
      goalieCaptureStatus: null,
      goalieAppearances: [],
    });

    const addButtons = [...document.body.querySelectorAll('button')]
      .filter((button) => button.textContent === 'addEvent');
    await act(async () => addButtons[0].click());
    await changeSelect(selectForLabel('eventType')!, 'penalty');
    await changeSelect(selectForLabel('player')!, playerId);

    const minutesInput = document.body.querySelector('input[type="number"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(minutesInput, String(minutes));
      minutesInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    });

    const submitAddButton = [...document.body.querySelectorAll('button')]
      .filter((button) => button.textContent === 'addEvent').at(-1)!;
    expect(submitAddButton.disabled).toBe(false);
    await act(async () => submitAddButton.click());

    expect(toast.error).toHaveBeenCalledWith('invalidPenaltyMinutes');
    expect(minutesInput.getAttribute('min')).toBe('1');
    expect(minutesInput.getAttribute('step')).toBe('1');
    expect(minutesInput.getAttribute('max')).toBe('25');
    expect(toast.success).not.toHaveBeenCalledWith('eventAdded');
    expect(document.body.textContent).not.toContain('pendingCorrections');
  });
});

describe('stat correction staging queue', () => {
  it('keeps the queued batch request identity on retry after a failed response', async () => {
    const playerId = '00000000-0000-4000-8000-000000000009';
    const homeTeamId = '00000000-0000-4000-8000-000000000007';
    await renderStatCorrectionModal({
      events: [],
      rosters: [{
        id: playerId, full_name: 'Home Player', jersey_number: 10, team_id: homeTeamId,
        position: 'forward', attendance_status: 'checked_in',
      }],
      homeTeamId,
      awayTeamId: '00000000-0000-4000-8000-000000000008',
      homeScore: 0,
      awayScore: 0,
      seasonId: '00000000-0000-4000-8000-000000000003',
      leagueId: '00000000-0000-4000-8000-000000000002',
      goalieCaptureStatus: null,
      goalieAppearances: [],
    });
    correctGameEventsBatch
      .mockResolvedValueOnce({ success: false, error: 'Failed to apply stat corrections' })
      .mockResolvedValueOnce({ success: true, data: { homeScore: 1, awayScore: 0 } });

    const addButtons = [...document.body.querySelectorAll('button')]
      .filter((button) => button.textContent === 'addEvent');
    await act(async () => addButtons[0].click());
    await changeSelect(selectForLabel('player')!, playerId);
    const submitAddButton = [...document.body.querySelectorAll('button')]
      .filter((button) => button.textContent === 'addEvent').at(-1)!;
    await act(async () => submitAddButton.click());

    const applyButton = () => [...document.body.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('applyCorrections'))!;
    await act(async () => {
      applyButton().click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      applyButton().click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(correctGameEventsBatch).toHaveBeenCalledTimes(2);
    const firstCall = correctGameEventsBatch.mock.calls[0] as unknown as [string, string, StatCorrectionBatchOperation[], string];
    const retryCall = correctGameEventsBatch.mock.calls[1] as unknown as [string, string, StatCorrectionBatchOperation[], string];
    expect(firstCall[1]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(retryCall[1]).toBe(firstCall[1]);
    expect(retryCall[2]).toEqual(firstCall[2]);
  });

  it('rotates the request identity whenever the staged correction queue changes', async () => {
    const playerId = '00000000-0000-4000-8000-000000000009';
    const homeTeamId = '00000000-0000-4000-8000-000000000007';
    await renderStatCorrectionModal({
      events: [{
        id: EVENT_ID, event_type: 'goal', period: 1, player_name: 'Home Player', player_number: 10,
        assist1_name: null, assist2_name: null, is_power_play: false, is_short_handed: false,
        is_empty_net: false, team_type: 'home', deleted_at: null,
      }],
      rosters: [{
        id: playerId, full_name: 'Home Player', jersey_number: 10, team_id: homeTeamId,
        position: 'forward', attendance_status: 'checked_in',
      }],
      homeTeamId,
      awayTeamId: '00000000-0000-4000-8000-000000000008',
      homeScore: 1,
      awayScore: 0,
      seasonId: '00000000-0000-4000-8000-000000000003',
      leagueId: '00000000-0000-4000-8000-000000000002',
      goalieCaptureStatus: null,
      goalieAppearances: [],
    });
    correctGameEventsBatch.mockResolvedValue({ success: false, error: 'Failed to apply stat corrections' });

    const stageAdd = async () => {
      const addButtons = [...document.body.querySelectorAll('button')]
        .filter((button) => button.textContent === 'addEvent');
      await act(async () => addButtons[0].click());
      await changeSelect(selectForLabel('player')!, playerId);
      const submitAddButton = [...document.body.querySelectorAll('button')]
        .filter((button) => button.textContent === 'addEvent').at(-1)!;
      await act(async () => submitAddButton.click());
    };
    const applyAndCaptureRequestId = async () => {
      const applyButton = [...document.body.querySelectorAll('button')]
        .find((button) => button.textContent?.includes('applyCorrections'))!;
      await act(async () => {
        applyButton.click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      return (correctGameEventsBatch.mock.calls.at(-1) as unknown as [string, string])[1];
    };

    await stageAdd();
    const firstId = await applyAndCaptureRequestId();
    await stageAdd();
    const afterAddId = await applyAndCaptureRequestId();
    const pendingOperationUndos = [...document.body.querySelectorAll<HTMLButtonElement>('button[aria-label="undoCorrection"]')];
    await act(async () => pendingOperationUndos.at(-1)!.click());
    const afterRemoveId = await applyAndCaptureRequestId();

    const stageDelete = document.body.querySelector<HTMLButtonElement>('button[aria-label="stageDelete"]')!;
    await act(async () => stageDelete.click());
    const afterDeleteId = await applyAndCaptureRequestId();
    const undoButtons = [...document.body.querySelectorAll<HTMLButtonElement>('button[aria-label="undoCorrection"]')];
    await act(async () => undoButtons.at(-1)!.click());
    const afterDeleteUndoId = await applyAndCaptureRequestId();

    expect(new Set([firstId, afterAddId, afterRemoveId, afterDeleteId, afterDeleteUndoId]).size).toBe(5);
  });

  it('never carries staged operations into a different game correction modal', () => {
    expect(getPendingOperationsForGame('game-a', 'game-a', [stagedAdd])).toEqual([stagedAdd]);
    expect(getPendingOperationsForGame('game-a', 'game-b', [stagedAdd])).toEqual([]);
  });

  it('stages and then withdraws a delete without losing other staged operations', () => {
    const initial = [stagedAdd];
    const withDelete = togglePendingDelete(initial, EVENT_ID);

    expect(withDelete).toEqual([
      stagedAdd,
      { operation: 'delete', eventId: EVENT_ID },
    ]);
    expect(initial).toEqual([stagedAdd]);
    expect(togglePendingDelete(withDelete, EVENT_ID)).toEqual(initial);
  });

  it('withdraws an added event from the queue before submit', () => {
    const removePendingOperation = Reflect.get(statCorrectionQueue, 'removePendingOperation');
    expect(typeof removePendingOperation).toBe('function');

    const remove = removePendingOperation as (
      operations: StatCorrectionBatchOperation[],
      operationIndex: number,
    ) => StatCorrectionBatchOperation[];
    const remaining: StatCorrectionBatchOperation[] = [
      stagedAdd,
      { operation: 'delete', eventId: EVENT_ID },
    ];

    expect(remove(remaining, 0)).toEqual([{ operation: 'delete', eventId: EVENT_ID }]);
    expect(remaining).toEqual([
      stagedAdd,
      { operation: 'delete', eventId: EVENT_ID },
    ]);
  });
});
