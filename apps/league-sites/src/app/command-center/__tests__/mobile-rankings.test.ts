import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Board, Club, Player, Star } from '../types'

const { JSDOM } = process.getBuiltinModule('module').createRequire(require.resolve('isomorphic-dompurify'))('jsdom')
const season = { id: 'season', name: 'Test Season' }
const board: Board = {
  season, seasons: [season], zone: 'America/Toronto', games: [], standings: [], players: [],
  stories: [], photos: [], weeks: [], unavailable: [],
}
const club: Club = { id: 'ice', name: 'Ice', logo: 'https://example.org/ice.png', color: null }
const other: Club = { id: 'snow', name: 'Snow', logo: 'https://example.org/snow.png', color: null }
const star: Star = { id: 'one', name: 'Alex Smith', team: 'Ice', g: 2, a: 1, pts: 3, artwork: null, goalie: false }

function skater(id: string, pts: number | null, extra: Partial<Player> = {}): Player {
  return { id, name: id, pts, avatar: null, teams: [], skater: true, goalie: false,
    gp: 3, g: pts === null ? null : Math.max(0, pts - 1), a: pts === null ? null : Math.min(1, pts),
    ggp: null, ga: null, gaa: null, ...extra }
}

let document: Document
let window: Window & typeof globalThis
let closeWindow: () => void
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  const dom = new JSDOM('<div id="root"></div>')
  window = dom.window
  document = dom.window.document
  closeWindow = () => dom.window.close()
  Object.assign(globalThis, { window: dom.window, document, IS_REACT_ACT_ENVIRONMENT: true })
  root = createRoot(document.getElementById('root')!)
})

afterEach(() => {
  act(() => root.unmount())
  closeWindow()
  Reflect.deleteProperty(globalThis, 'window')
  Reflect.deleteProperty(globalThis, 'document')
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
})

function render(component: 'MobileStars' | 'MobileStandings' | 'MobileLeaders', data: Board) {
  const Rankings = jest.requireActual<typeof import('../MobileRankings')>('../MobileRankings')
  const open = jest.fn()
  act(() => root.render(React.createElement(Rankings[component], { data, open })))
  return open
}

function click(selector: string) {
  const button = document.querySelector<HTMLButtonElement>(selector)!
  act(() => button.click())
  return button
}

test('published weeks cycle and a star crest must match the published team and player ID', () => {
  const weeks = [
    { label: 'Week 3', day: '2026-10-22', articleId: null, url: null, stars: [] },
    { label: 'Week 2', day: '2026-10-15', articleId: 'two', url: null, stars: [star,
      { ...star, id: 'mini', name: 'Jamie Doe' }] },
    { label: 'Week 1', day: '2026-10-08', articleId: 'one', url: null,
      stars: [{ ...star, id: 'different-id', team: 'Snow', goalie: true }] },
  ]
  render('MobileStars', { ...board, weeks, players: [
    skater(star.id, 5, { name: 'A different recorded name', teams: [other, club] }),
    skater('mini', 3, { teams: [other], avatar: 'https://example.org/jamie.png' }),
  ] })
  expect(document.querySelector('#stars .week time')?.getAttribute('datetime')).toBe('2026-10-15')
  expect(document.querySelector('.starcopy .name')?.textContent).toMatch(/Alex\s+Smith/)
  expect(document.querySelector('.starcopy .club img')?.getAttribute('src')).toBe(club.logo)
  expect(document.querySelector('.topstar .athlete')?.getAttribute('src')).toBe('/command-center/neutral.png')
  expect(document.querySelector('.picks .mini .avatar .face')?.getAttribute('src')).toBe('https://example.org/jamie.png')
  expect(document.querySelector('.picks .mini .avatar .badge')).toBeNull()
  click('button[aria-label="Previous published week"]')
  expect(document.querySelector('#stars .week time')?.getAttribute('datetime')).toBe('2026-10-08')
  expect(document.querySelector('.starcopy .club')?.textContent).toBe('Snow')
  expect(document.querySelector('.starcopy .club img')).toBeNull()
  expect(document.querySelector('.topstar .athlete')?.getAttribute('src')).toBe('/command-center/goalie.png')
  click('button[aria-label="Next published week"]')
  expect(document.querySelector('#stars .week time')?.getAttribute('datetime')).toBe('2026-10-15')

  const card = document.querySelector('.topstar')!
  act(() => {
    card.dispatchEvent(new window.TouchEvent('touchstart', { bubbles: true, touches: [{ clientX: 200, clientY: 30 } as Touch] }))
    card.dispatchEvent(new window.TouchEvent('touchend', { bubbles: true, changedTouches: [{ clientX: 90, clientY: 32 } as Touch] }))
  })
  expect(document.querySelector('#stars .week time')?.getAttribute('datetime')).toBe('2026-10-08')
})

test('standings render the Board standings in order with points and an accessible team crest', () => {
  const row = { team: club, rank: 1, gp: 8, w: 4, l: 3, t: 1, pts: 9, gf: 21, ga: 18 }
  render('MobileStandings', { ...board, standings: Array.from({ length: 5 }, (_, index) => ({
    ...row, rank: index + 1, team: index === 0 ? club : { ...other, id: String(index) },
  })) })
  const rows = document.querySelectorAll('#table .slab.race .statline')
  expect(rows).toHaveLength(6)
  expect(rows[1].querySelector('img')?.alt).toBe('Ice')
  expect(Array.from(rows[1].querySelectorAll('span, strong')).map(node => node.textContent)).toEqual(['8', '4', '3', '1', '9'])
})

test('switching metrics preserves a fifth-place tie and distinguishes unknown values and bars', () => {
  const players = [
    skater('A', 12, { g: 8, a: 4 }), skater('B', 10, { g: null }), skater('C', 8),
    skater('D', 8), skater('E', 5), skater('F', 5), skater('G', 4),
    skater('Unknown', null, { a: null, g: null }), skater('Inactive', 20, { gp: 0 }),
    skater('Fast', null, { goalie: true, skater: false, ggp: 3, gaa: 0 }),
    skater('Slow', null, { goalie: true, skater: false, ggp: 3, gaa: 2.5 }),
    skater('Missing GAA', null, { goalie: true, skater: false, ggp: 3, gaa: null }),
  ]
  const open = render('MobileLeaders', { ...board, players })
  expect(Array.from(document.querySelectorAll('.bars .row > em')).map(node => node.textContent)).toEqual(['1', '2', '3', '3', '5', '5'])
  expect(Array.from(document.querySelectorAll<HTMLElement>('.row:first-child .track i')).map(node => parseFloat(node.style.width))).toEqual([100 * 8 / 12, 100 * 4 / 12])
  expect(document.querySelector('.row:nth-child(2) [aria-label="Points breakdown unavailable"]')?.textContent).toBe('—')
  expect(document.querySelector('.row:nth-child(2) .track i')).toBeNull()
  expect(document.querySelector('.key')?.textContent).toBe('GoalsAssists')
  expect(click('.chips button:nth-child(2)').getAttribute('aria-pressed')).toBe('true')
  expect(document.querySelector<HTMLElement>('.row:first-child .track i')?.style.width).toBe('100%')
  expect(click('.chips button:nth-child(3)').getAttribute('aria-pressed')).toBe('true')
  expect(Array.from(document.querySelectorAll<HTMLElement>('.row:first-child .track i')).map(node => node.style.width)).toEqual(['0%', '100%'])
  expect(click('.chips button:nth-child(4)').getAttribute('aria-pressed')).toBe('true')
  expect(Array.from(document.querySelectorAll('.bars .row strong')).map(node => node.textContent)).toEqual(['0.00', '2.50'])
  expect(document.querySelector('.track')).toBeNull()
  expect(document.querySelector('.direction')?.textContent).toMatch(/estimated from team results/)
  const trigger = click('#leaders .head .more')
  expect(open).toHaveBeenCalledWith('stats', trigger, 3)
})

test('the rankings sections report unavailable data explicitly', () => {
  const data = { ...board, unavailable: ['stars', 'standings', 'players'] }
  for (const [component, selector, message] of [
    ['MobileStars', '#stars', 'Three Stars unavailable'],
    ['MobileStandings', '#table', 'Standings unavailable'],
    ['MobileLeaders', '#leaders', 'Player stats unavailable'],
  ] as const) {
    render(component, data)
    expect(document.querySelector(selector + ' [role="status"]')?.textContent).toBe(message)
  }
})
