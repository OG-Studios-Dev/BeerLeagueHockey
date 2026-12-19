/** @jest-environment node */
import { afterEach, beforeAll, expect, it, jest } from '@jest/globals';
import { JSDOM } from 'jsdom';
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { updateGame, type Game } from '../../../lib/actions/games';
import type { ScheduledGame } from '../../../lib/schedule/types';

const { window: browser } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost' });
for (const key of [
  'window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'NodeFilter',
  'MutationObserver', 'HTMLInputElement', 'Event', 'CustomEvent', 'getComputedStyle',
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true, writable: true,
    value: key === 'getComputedStyle' ? browser.getComputedStyle.bind(browser) : browser[key],
  });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }));
jest.mock('next-intl', () => ({ useTranslations: (section: string) => {
  const messages = jest.requireActual<Record<string, Record<string, string>>>('@/messages/en.json');
  return (key: string) => messages[section][key];
} }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/actions/games', () => ({ updateGame: jest.fn() }));
jest.mock('@/lib/schedule/actions', () => ({}));
jest.mock('@/components/schedule-wizard', () => ({}));
jest.mock('@/components/schedule-wizard/ScheduleCalendar', () => ({ ScheduleCalendar: () => null }));
jest.mock('@/components/dashboard/seasons/GameReschedulePanel', () => ({ GameReschedulePanel: () => null }));
jest.mock('@/components/dashboard/seasons/BulkPostponeDateWizard', () => ({ BulkPostponeDateWizard: () => null }));
jest.mock('@/components/dashboard/seasons/BulkMoveVenueWizard', () => ({ BulkMoveVenueWizard: () => null }));
jest.mock('@/components/schedule/ImportScheduleModal', () => ({ ImportScheduleModal: () => null }));
jest.mock('@/components/schedule/AddGameModal', () => ({ AddGameModal: () => null }));

const leagueId = '00000000-0000-4000-8000-000000000011';
const seasonId = '00000000-0000-4000-8000-000000000012';
const gameId = '00000000-0000-4000-8000-000000000013';
const game: ScheduledGame = {
  id: gameId, status: 'in_progress', homeTeamId: 'A', awayTeamId: 'B', homeScore: 2, awayScore: 0,
  scheduledAt: new Date('2026-12-19T19:00:00Z'), roundNumber: 1, gameNumber: 1, location: 'Rink', venueId: null,
};
const teams = ['A', 'B', 'C', 'D'].map(id => ({ id, name: id, shortName: id, divisionId: null, homeVenueId: null }));
let SchedulePageClient: typeof import('../../dashboard/seasons/SchedulePageClient').SchedulePageClient;
let createRoot: typeof import('react-dom/client').createRoot;
let root: Root;

beforeAll(async () => {
  ({ createRoot } = await import('react-dom/client'));
  ({ SchedulePageClient } = await import('../../dashboard/seasons/SchedulePageClient'));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  jest.clearAllMocks();
});

function button(label: string) {
  return Array.from(document.querySelectorAll('button')).find(b => b.textContent === label);
}

async function openSheet(selected: ScheduledGame) {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(
    <SchedulePageClient leagueId={leagueId} seasonId={seasonId} existingGames={[selected]}
      teams={teams} venues={[]} templates={[]} startDate={game.scheduledAt} endDate={game.scheduledAt}
      hasExistingSchedule />
  ));
  await act(async () => button('List')!.click());
  await act(async () => document.querySelector<HTMLTableRowElement>('tbody tr')!.click());
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
}

function expectGoalEntry() {
  const link = document.querySelector('[role="dialog"] a');
  expect(link?.getAttribute('href')).toBe(`/dashboard/leagues/${leagueId}/seasons/${seasonId}/games/${gameId}`);
  expect(link?.textContent).toBe('Enter goals & complete game');
  expect(button('Complete Game')).toBeUndefined();
  expect(button('Save Score')?.disabled).toBe(false);
}

it('links the live schedule sheet to this game for goal entry instead of inline completion', async () => {
  await openSheet(game);
  expectGoalEntry();
});

it('switches to goal entry on start without waiting for a router refresh', async () => {
  await openSheet({ ...game, status: 'scheduled' });
  jest.mocked(updateGame).mockResolvedValueOnce({
    success: true, data: { id: gameId, status: 'in_progress', home_score: 2, away_score: 0 } as Game,
  });
  await act(async () => button('Start Game')!.click());
  expect(updateGame).toHaveBeenCalledWith(gameId, { status: 'in_progress' });
  expectGoalEntry();
  await act(async () => button('Close')!.click());
  await act(async () => document.querySelector<HTMLTableRowElement>('tbody tr')!.click());
  expectGoalEntry();
});

it('does not create a goal entry URL for a game without an ID', async () => {
  await openSheet({ ...game, id: undefined });
  expect(document.querySelector('[role="dialog"] a')).toBeNull();
  expect(button('Complete Game')).toBeUndefined();
});

it('keeps pending verification actions separate from goal entry', async () => {
  await openSheet({ ...game, status: 'pending_verification' });
  expect(document.querySelector('[role="dialog"] a')).toBeNull();
  expect(button('Complete Game')).toBeUndefined();
  expect(button('Finalize now')?.disabled).toBe(false);
  expect(button('Reopen for editing')?.disabled).toBe(false);
});

it('only completes scheduled games with both scores saved and unchanged', async () => {
  await openSheet({ ...game, status: 'scheduled', homeScore: null });
  const complete = () => button('Complete Game')!;
  expect(complete().disabled).toBe(true);
  const home = document.querySelector<HTMLInputElement>('[role="dialog"] input[type=number]')!;
  const editHome = (score: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(home, score);
    home.dispatchEvent(new browser.Event('input', { bubbles: true }));
  });
  await editHome('3');
  expect(complete().disabled).toBe(true);
  const saved = { id: gameId, status: 'scheduled', home_score: 3, away_score: 0 } as Game;
  jest.mocked(updateGame).mockResolvedValueOnce({ success: true, data: saved });
  await act(async () => button('Save Score')!.click());
  expect(updateGame).toHaveBeenCalledWith(gameId, { home_score: 3, away_score: 0 });
  expect(complete().disabled).toBe(false);
  await editHome('4');
  expect(complete().disabled).toBe(true);
  await act(async () => complete().click());
  expect(updateGame).toHaveBeenCalledTimes(1);
  await editHome('3');
  jest.mocked(updateGame).mockResolvedValueOnce({ success: true, data: { ...saved, status: 'completed' } });
  await act(async () => complete().click());
  expect(updateGame).toHaveBeenLastCalledWith(gameId, { status: 'completed', home_score: 3, away_score: 0 });
  expect(button('Complete Game')).toBeUndefined();
});
