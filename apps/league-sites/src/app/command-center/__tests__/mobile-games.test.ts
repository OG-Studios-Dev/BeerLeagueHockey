import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { MobileGames } from '../MobileGames'
import type { Board, Game } from '../types'

const { JSDOM } = process.getBuiltinModule('module').createRequire(require.resolve('isomorphic-dompurify'))('jsdom')
const season = { id: 'winter', name: 'Winter' }
const board: Board = {
  season, seasons: [season], zone: 'America/Toronto', games: [], standings: [],
  players: [], stories: [], photos: [], weeks: [], unavailable: [],
}

function game(id: string, at: string, status: Game['status'] = 'scheduled'): Game {
  return {
    id, at, status, venue: 'Community Arena - Rink 2', type: 'regular',
    away: { id: 'away', name: `Visitors ${id}`, logo: null, color: '#123456' },
    home: { id: 'home', name: 'Hosts', logo: null, color: 'red' },
    awayScore: status === 'final' || status === 'live' ? 0 : null,
    homeScore: status === 'final' || status === 'live' ? 2 : null,
  }
}

const open = jest.fn()
let dom: InstanceType<typeof JSDOM>
let container: HTMLElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2027-01-04T23:00:00Z') })
  open.mockClear()
  dom = new JSDOM('<main></main>')
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  container = document.querySelector('main')!
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  dom.window.close()
  for (const key of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, key)
  jest.useRealTimers()
})

function render(games: Game[], unavailable: string[] = []) {
  act(() => root.render(React.createElement(MobileGames, { data: { ...board, games, unavailable }, open })))
}

function match() {
  return container.querySelector<HTMLButtonElement>('.match')!
}

function dots() {
  return Array.from(container.querySelectorAll<HTMLButtonElement>('.pager button'))
}

function gesture(button: HTMLButtonElement, from: [number, number], to: [number, number]) {
  for (const [type, [x, y]] of [['touchstart', from], ['touchend', to]] as const) {
    const changedTouches = [{ identifier: 0, clientX: x, clientY: y, target: button }]
    const touches = type === 'touchstart' ? changedTouches : []
    const event = new dom.window.TouchEvent(type, {
      bubbles: true, cancelable: true, touches, targetTouches: touches, changedTouches,
    })
    button.dispatchEvent(event)
  }
}

test('only the earliest local game night appears, in chronological order with usable swipe and pager controls', () => {
  render([
    game('later-night', '2027-01-05T23:00:00Z'),
    game('late', '2027-01-05T03:00:00Z'),
    game('early', '2027-01-04T23:30:00Z'),
  ])
  expect(container.querySelector('h2')?.textContent).toBe('Opening night')
  expect(dots()).toHaveLength(2)
  expect(match().getAttribute('aria-label')).toMatch(/Visitors early at Hosts.*Monday, January 4, 2027.*Community Arena.*Rink 2.*6:30 PM.*Open.*schedule/i)
  expect(match().querySelector('.scene > img.arena')?.getAttribute('src')).toBe('/command-center/ice-base.webp')
  expect(match().querySelector<HTMLElement>('.scene > .tint-left')?.style.backgroundColor).toBe('rgb(18, 52, 86)')
  expect(match().querySelector<HTMLElement>('.scene > .tint-right')?.style.backgroundColor).toBe('rgb(51, 70, 92)')

  act(() => gesture(match(), [220, 40], [80, 45]))
  expect(dots().map(dot => dot.getAttribute('aria-pressed'))).toEqual(['false', 'true'])
  expect(match().getAttribute('aria-label')).toMatch(/Visitors late.*10:00 PM/i)
  act(() => match().dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })))
  expect(open).not.toHaveBeenCalled()

  act(() => gesture(match(), [80, 40], [220, 45]))
  expect(dots()[0].getAttribute('aria-pressed')).toBe('true')
  act(() => gesture(match(), [220, 40], [200, 140]))
  expect(dots()[0].getAttribute('aria-pressed')).toBe('true')

  act(() => dots()[1].click())
  expect(match().getAttribute('aria-label')).toContain('Visitors late')
  act(() => match().click())
  expect(open).toHaveBeenCalledWith('upcoming', match())
})

test('live play leads, live score is accessible, and expired scheduled or pending games are excluded', () => {
  render([
    game('live', '2027-01-04T22:00:00Z', 'live'),
    game('expired', '2027-01-04T22:30:00Z'),
    game('pending', '2027-01-04T23:15:00Z', 'pending'),
    game('next', '2027-01-05T01:00:00Z'),
  ])
  expect(container.querySelector('h2')?.textContent).toMatch(/live/i)
  expect(match().getAttribute('aria-label')).toMatch(/live.*Visitors live.*0.*Hosts.*2/i)
  expect(dots()).toHaveLength(2)
  act(() => dots()[1].click())
  expect(match().getAttribute('aria-label')).toMatch(/Visitors next/)
  expect(match().getAttribute('aria-label')).not.toMatch(/\blive\b/i)
})

test('initial markup is clock-independent and the mounted clock drops games as they expire', () => {
  const first = game('first', '2027-01-04T23:00:05Z')
  const next = game('next', '2027-01-05T23:00:00Z')
  const element = React.createElement(MobileGames, { data: { ...board, games: [first, next] }, open })
  const initial = renderToString(element)
  jest.setSystemTime(new Date('2027-01-05T23:00:01Z'))
  expect(renderToString(element)).toBe(initial)
  jest.setSystemTime(new Date('2027-01-04T23:00:00Z'))

  render([next, first])
  expect(match().getAttribute('aria-label')).toContain('Visitors first')
  act(() => jest.advanceTimersByTime(6000))
  expect(match().getAttribute('aria-label')).toContain('Visitors next')
  expect(container.querySelector('h2')?.textContent).toBe('Next game night')
})

test('empty and unavailable seasons explain the state, partial seasons link to results, and completed seasons omit the hero', () => {
  const final = game('final', '2027-01-03T23:00:00Z', 'final')
  render([])
  expect(container.textContent).toMatch(/No upcoming games/i)
  render([], ['games'])
  expect(container.textContent).toMatch(/Schedule unavailable/i)
  render([final, game('pending', '2027-01-04T22:30:00Z', 'pending')])
  expect(container.textContent).toMatch(/No more upcoming games/i)
  const results = Array.from(container.querySelectorAll('button')).find(button => /results/i.test(button.textContent ?? ''))!
  act(() => results.click())
  expect(open).toHaveBeenCalledWith('schedule', results)
  render([final])
  expect(container.querySelector('#games')).toBeNull()
})
