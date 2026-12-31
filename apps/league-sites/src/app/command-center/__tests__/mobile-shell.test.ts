import React, { act } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { Dashboard } from '../Dashboard'
import type { Board, Game, PanelProps, View } from '../types'

jest.mock('../MobileGames', () => ({
  MobileGames: ({ data, open }: PreviewProps) => React.createElement(React.Fragment, null,
    preview('games', 'upcoming', data, open), preview('game-results', 'schedule', data, open)),
}), { virtual: true })
jest.mock('../MobileRankings', () => ({
  MobileStars: ({ data, open }: PreviewProps) => preview('stars', 'stars', data, open),
  MobileStandings: ({ data, open }: PreviewProps) => preview('table', 'standings', data, open),
  MobileLeaders: ({ data, open }: PreviewProps) => preview('leaders', 'stats', data, open),
}), { virtual: true })
jest.mock('../MobileMedia', () => ({
  MobileDigest: ({ data, open }: PreviewProps) => React.createElement(React.Fragment, null,
    preview('scores', 'schedule', data, open), preview('news', 'news', data, open)),
  MobilePhotos: ({ data, open }: PreviewProps) => preview('photos', 'photos', data, open),
}), { virtual: true })
jest.mock('../SportsPanels', () => ({
  SportsPanels: ({ data, view, index }: PanelProps) => React.createElement('p', null, [data.season.id, view, index].join(':')),
}))
jest.mock('../MediaPanels', () => ({
  MediaPanels: ({ data, view, index }: PanelProps) => React.createElement('p', null, [data.season.id, view, index].join(':')),
}))

type PreviewProps = { data: Board; open: (view: View, trigger: HTMLButtonElement, index?: number) => void }
function preview(id: string, view: View, data: Board, open: PreviewProps['open']) {
  return React.createElement('section', { id, 'data-season': data.season.id },
    (id !== 'scores' || data.games.some(game => game.status === 'final')) && React.createElement('button', {
      onClick: (event: React.MouseEvent<HTMLButtonElement>) => open(view, event.currentTarget, 2),
    }, 'Expand ' + id))
}

const { JSDOM } = process.getBuiltinModule('module').createRequire(require.resolve('isomorphic-dompurify'))('jsdom')
const current = { id: 'winter', name: 'Winter season' }
const prior = { id: 'fall', name: 'Fall season' }
const clockStart = Date.now()
const club = { id: 'club', name: 'Club', logo: null, color: null }
const opener: Game = {
  id: 'opener', at: new Date(clockStart + 60_000).toISOString(), venue: null,
  home: club, away: club, homeScore: null, awayScore: null, status: 'scheduled', type: 'regular',
}
const data: Board = {
  season: current, seasons: [current, prior], zone: 'America/Toronto',
  games: [opener], standings: [], players: [], stories: [], photos: [], weeks: [], unavailable: [],
}
const recap: Board = {
  ...data, season: prior,
  games: [{ ...opener, id: 'final', at: new Date(clockStart - 60_000).toISOString(), status: 'final', homeScore: 2, awayScore: 1 }],
}
const dashboard = React.createElement(Dashboard, { data, recap })

let window: Window & typeof globalThis
let document: Document
let container: HTMLElement
let root: ReturnType<typeof createRoot>
const scrollTo = jest.fn()
const scrollIntoView = jest.fn()

beforeEach(() => {
  window = new JSDOM('<div id="root"></div>', { url: 'https://example.test/hockey-life?keep=1' }).window
  document = window.document
  container = document.getElementById('root')!
  Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true })
  window.HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.open = true }
  window.HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.open) return
    this.open = false
    this.dispatchEvent(new window.Event('close'))
  }
  window.scrollTo = scrollTo
  window.HTMLElement.prototype.scrollIntoView = scrollIntoView
  scrollTo.mockClear()
  scrollIntoView.mockClear()
})

afterEach(() => {
  if (root) act(() => root.unmount())
  window.close()
  jest.useRealTimers()
  for (const key of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, key)
})

function viewport(width: number, height: number, legacy = false) {
  let listener: (() => void) | undefined
  const matches = () => width <= 767 || (width > height && height <= 510 && width <= 960)
  const subscribe = jest.fn((...args: unknown[]) => { listener = args.at(-1) as () => void })
  const unsubscribe = jest.fn(() => { listener = undefined })
  window.matchMedia = jest.fn(() => ({
    get matches() { return matches() },
    ...(legacy ? { addListener: subscribe, removeListener: unsubscribe } :
      { addEventListener: subscribe, removeEventListener: unsubscribe }),
  } as unknown as MediaQueryList))
  return {
    resize(nextWidth: number, nextHeight: number) {
      width = nextWidth
      height = nextHeight
      act(() => listener?.())
    },
    unsubscribe,
  }
}

function render(element = dashboard) {
  root = createRoot(container)
  act(() => root.render(element))
}

function button(selector: string, name: string) {
  const match = Array.from(container.querySelectorAll<HTMLButtonElement>(selector)).find(item =>
    (item.getAttribute('aria-label') ?? item.textContent)?.trim() === name)
  expect(match).toBeDefined()
  return match!
}

test('server markup hydrates at phone width and the shell follows landscape and desktop changes', () => {
  const media = viewport(767, 900)
  container.innerHTML = renderToString(dashboard)
  expect(container.querySelector('.hl-mobile')).toBeNull()
  const errors: unknown[] = []
  act(() => { root = hydrateRoot(container, dashboard, { onRecoverableError: error => errors.push(error) }) })
  expect(errors).toEqual([])
  expect(container.querySelector('.hlcc.hl-mobile > .wrap > nav.dock')).not.toBeNull()
  expect(container.querySelector('.hlcc.hl-mobile > .wrap + dialog.cc-dialog')).not.toBeNull()
  expect(window.matchMedia).toHaveBeenCalledWith('(max-width: 767px), (orientation: landscape) and (max-height: 510px) and (max-width: 960px)')
  media.resize(960, 510)
  expect(container.querySelector('.hl-mobile')).not.toBeNull()
  media.resize(960, 511)
  expect(container.querySelector('.hl-mobile')).toBeNull()
  media.resize(961, 510)
  expect(container.querySelector('.hl-mobile')).toBeNull()
  media.resize(390, 844)
  expect(container.querySelector('.hl-mobile')).not.toBeNull()
  act(() => root.unmount())
  expect(media.unsubscribe).toHaveBeenCalled()
})

test('legacy media listeners switch shells and a missing matchMedia keeps desktop usable', () => {
  render()
  expect(container.querySelector('.cc-topbar')).not.toBeNull()
  act(() => root.unmount())
  const media = viewport(1000, 850, true)
  render()
  media.resize(844, 390)
  expect(container.querySelector('.hl-mobile')).not.toBeNull()
})

test('renders the native season selector and labels recap previews and expanded panels independently', () => {
  viewport(390, 844)
  render()
  const season = container.querySelector<HTMLSelectElement>('.season select[aria-label="Season"]')!
  expect(season.value).toBe(current.id)
  expect(Array.from(season.options, option => option.text)).toEqual([current.name, prior.name])
  expect(container.querySelector('.recap')?.textContent).toBe('Fall season recap')
  for (const [id, view, board] of [
    ['games', 'upcoming', data], ['game-results', 'schedule', data], ['stars', 'stars', recap], ['table', 'standings', recap],
    ['leaders', 'stats', recap], ['scores', 'schedule', recap], ['news', 'news', recap], ['photos', 'photos', data],
  ] as const) {
    expect(container.querySelector('#' + id)?.getAttribute('data-season')).toBe(board.season.id)
    const trigger = button('#' + id + ' button', 'Expand ' + id)
    const focus = jest.spyOn(trigger, 'focus')
    act(() => trigger.click())
    const dialog = container.querySelector<HTMLDialogElement>('dialog[open]')!
    expect(dialog.querySelector('.cc-modal-head')?.textContent).toContain(board.season.name)
    expect(dialog.querySelector('.cc-body')?.textContent).toBe([board.season.id, view, 2].join(':'))
    expect(document.activeElement).toBe(dialog.querySelector('.cc-dismiss'))
    act(() => dialog.dispatchEvent(new window.Event('cancel', { cancelable: true })))
    expect(dialog.open).toBe(false)
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(document.activeElement).toBe(trigger)
  }
})

test('uses the selected season throughout when there is no recap', () => {
  viewport(390, 844)
  render(React.createElement(Dashboard, { data }))
  expect(container.querySelector('.recap')).toBeNull()
  expect(Array.from(container.querySelectorAll('[data-season]'), section => section.getAttribute('data-season')))
    .toEqual(Array(8).fill(current.id))
  act(() => button('#news button', 'Expand news').click())
  expect(container.querySelector('dialog[open] .cc-modal-head')?.textContent).toContain(current.name)
  expect(container.querySelector('dialog[open] .cc-body')?.textContent).toBe('winter:news:2')
})

test('the dock opens Schedule and More, scrolls to sections, and preserves classic routes', () => {
  viewport(390, 844)
  render()
  const dock = '.dock button'
  act(() => button(dock, 'Standings').click())
  expect(scrollIntoView.mock.contexts.at(-1)).toBe(container.querySelector('#table'))
  expect(button(dock, 'Standings').getAttribute('aria-pressed')).toBe('true')
  act(() => button(dock, 'Stats').click())
  expect(scrollIntoView.mock.contexts.at(-1)).toBe(container.querySelector('#leaders'))
  act(() => button(dock, 'Home').click())
  expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }))
  act(() => button(dock, 'Schedule').click())
  expect(container.querySelector('dialog[open] .cc-body')?.textContent).toBe('winter:upcoming:0')
  act(() => button('dialog .cc-dismiss', 'Close dialog').click())
  const more = button(dock, 'More')
  act(() => more.click())
  expect(more.getAttribute('aria-expanded')).toBe('true')
  const dialog = container.querySelector<HTMLDialogElement>('dialog[open]')!
  expect(Array.from(dialog.querySelectorAll('a'), link => link.getAttribute('href'))).toEqual([
    '/?classic=1', '/hockey-life/teams', '/hockey-life/me', '/hockey-life/captain',
  ])
  expect(Array.from(dialog.querySelectorAll('button.jump'), jump => jump.textContent)).toEqual([
    'Three Stars', 'Standings', 'League Leaders', 'Final Scores', 'News', 'League Photos',
  ])
  act(() => button('dialog button.jump', 'League Photos').click())
  expect(dialog.open).toBe(false)
  expect(scrollIntoView.mock.contexts.at(-1)).toBe(container.querySelector('#photos'))
  expect(more.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(more)

  act(() => more.click())
  act(() => dialog.dispatchEvent(new window.MouseEvent('click', { bubbles: true })))
  expect(dialog.open).toBe(true)
  act(() => dialog.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX: 100 })))
  expect(dialog.open).toBe(false)
  expect(document.activeElement).toBe(more)
})

test('expires at the earliest scheduled game and dismisses the open archive panel', () => {
  jest.useFakeTimers({ now: clockStart })
  viewport(390, 844)
  render(React.createElement(Dashboard, {
    data: { ...data, games: [{ ...opener, id: 'second', at: new Date(clockStart + 120_000).toISOString() }, opener] },
    recap,
  }))
  const news = button('#news button', 'Expand news')
  act(() => news.click())
  act(() => jest.advanceTimersByTime(59_999))
  expect(container.querySelector('dialog[open] .cc-body')?.textContent).toBe('fall:news:2')
  act(() => jest.advanceTimersByTime(1))
  expect(container.querySelector('.recap')).toBeNull()
  expect(container.querySelector('dialog[open]')).toBeNull()
  expect(document.activeElement).toBe(news)
  expect(Array.from(container.querySelectorAll('[data-season]'), section => section.getAttribute('data-season')))
    .toEqual(Array(8).fill(current.id))
  act(() => news.click())
  expect(container.querySelector('dialog[open] .cc-body')?.textContent).toBe('winter:news:2')
})

test('rechecks on focus and preserves the selected dock tab and primary panel', () => {
  jest.useFakeTimers({ now: clockStart })
  viewport(390, 844)
  render()
  const dock = '.dock button'
  act(() => button(dock, 'Stats').click())
  act(() => button(dock, 'Schedule').click())
  const dialog = container.querySelector('dialog[open]')
  const close = document.activeElement
  act(() => window.dispatchEvent(new window.Event('focus')))
  expect(container.querySelector('.recap')).not.toBeNull()
  expect(document.activeElement).toBe(close)
  jest.setSystemTime(clockStart + 60_000)
  act(() => window.dispatchEvent(new window.Event('focus')))
  expect(container.querySelector('.recap')).toBeNull()
  expect(container.querySelector('dialog[open]')).toBe(dialog)
  expect(dialog?.querySelector('.cc-body')?.textContent).toBe('winter:upcoming:0')
  expect(document.activeElement).toBe(close)
  expect(button(dock, 'Stats').getAttribute('aria-pressed')).toBe('true')
})

test('blocks a pending archive click at opening even before the timer fires', () => {
  jest.useFakeTimers({ now: clockStart })
  viewport(390, 844)
  render()
  jest.setSystemTime(clockStart + 60_000)
  act(() => button('#news button', 'Expand news').click())
  expect(container.querySelector('dialog[open]')).toBeNull()
  expect(container.querySelector('.recap')).toBeNull()
})

test.each(['live', 'pending', 'final'] as const)('ignores a supplied archive when a current game is %s', status => {
  jest.useFakeTimers({ now: clockStart })
  viewport(390, 844)
  render(React.createElement(Dashboard, {
    data: { ...data, games: [opener, { ...opener, id: 'started', status }] }, recap,
  }))
  expect(container.querySelector('.recap')).toBeNull()
  expect(container.querySelector('#news')?.getAttribute('data-season')).toBe(current.id)
  expect(jest.getTimerCount()).toBe(0)
})

test('runs the recap timer only while the server supplies an eligible recap and cleans up on unmount', () => {
  jest.useFakeTimers({ now: clockStart })
  viewport(390, 844)
  render(React.createElement(Dashboard, { data }))
  expect(jest.getTimerCount()).toBe(0)
  act(() => root.render(dashboard))
  expect(jest.getTimerCount()).toBe(1)
  act(() => button('#news button', 'Expand news').click())
  act(() => root.render(React.createElement(Dashboard, { data })))
  expect(container.querySelector('dialog[open]')).toBeNull()
  expect(jest.getTimerCount()).toBe(0)
  act(() => root.render(dashboard))
  expect(jest.getTimerCount()).toBe(1)
  act(() => root.unmount())
  expect(jest.getTimerCount()).toBe(0)
})

test('checks the clock again before presenting a queued archive panel', () => {
  jest.useFakeTimers({ now: clockStart })
  viewport(390, 844)
  render()
  const showModal = jest.spyOn(window.HTMLDialogElement.prototype, 'showModal')
  act(() => {
    button('#news button', 'Expand news').click()
    jest.setSystemTime(clockStart + 60_000)
  })
  expect(showModal).not.toHaveBeenCalled()
  expect(container.querySelector('.recap')).toBeNull()
})

test('visibility changes expire a sleeping tab and restore focus after dismissing the archive', () => {
  jest.useFakeTimers({ now: clockStart })
  viewport(390, 844)
  render()
  const trigger = button('#table button', 'Expand table')
  act(() => trigger.click())
  jest.setSystemTime(clockStart + 60_000)
  act(() => document.dispatchEvent(new window.Event('visibilitychange')))
  expect(container.querySelector('.recap')).toBeNull()
  expect(container.querySelector('dialog[open]')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(jest.getTimerCount()).toBe(0)
})

test('dismisses an open archive panel when a different archive season is supplied', () => {
  jest.useFakeTimers({ now: clockStart })
  viewport(390, 844)
  render()
  act(() => button('#scores button', 'Expand scores').click())
  const replacement = { ...recap, season: { id: 'summer', name: 'Summer season' } }
  act(() => root.render(React.createElement(Dashboard, { data, recap: replacement })))
  expect(container.querySelector('dialog[open]')).toBeNull()
  expect(container.querySelector('.recap')?.textContent).toBe('Summer season recap')
})

test('restores focus to Schedule when the expired results trigger is removed', () => {
  jest.useFakeTimers({ now: clockStart })
  viewport(390, 844)
  render()
  act(() => button('#scores button', 'Expand scores').click())
  act(() => jest.advanceTimersByTime(60_000))
  expect(container.querySelector('#scores button')).toBeNull()
  expect(container.querySelector('dialog[open]')).toBeNull()
  expect(document.activeElement).toBe(button('.dock button', 'Schedule'))
})
