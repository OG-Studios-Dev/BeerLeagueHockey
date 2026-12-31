import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MobileDigest, MobilePhotos } from '../MobileMedia'
import { MediaPanels } from '../MediaPanels'
import type { Board, Game, Story } from '../types'

const { JSDOM } = process.getBuiltinModule('module').createRequire(require.resolve('isomorphic-dompurify'))('jsdom')
const season = { id: 'test-season', name: 'Test season' }
const board: Board = {
  season, seasons: [season], zone: 'America/Toronto',
  games: [], standings: [], players: [], stories: [], photos: [], weeks: [], unavailable: [],
}
const home = { id: 'home', name: 'Home Club', logo: null, color: null }
const away = { id: 'away', name: 'Away Club', logo: null, color: null }
const final: Game = {
  id: 'final', at: '2026-02-08T01:00:00Z', away, home, awayScore: 0, homeScore: 7,
  status: 'final', type: 'regular', venue: null,
}
const older: Story = {
  id: 'earlier', url: 'https://hockey-life.beerleaguehockey.ca/hockey-life/news/earlier',
  title: 'Earlier article', published: '2026-02-06T12:00:00Z', excerpt: null, image: null,
}
const latest: Story = {
  ...older, id: 'latest', url: 'https://hockey-life.beerleaguehockey.ca/hockey-life/news/road-to-the-championship',
  title: 'The road to the championship continues', published: '2026-02-07T12:00:00Z',
  image: 'https://cdn.example.com/articles/skaters.webp', excerpt: 'The teams return to the ice.',
}

let document: Document
let window: Window & typeof globalThis
let root: ReturnType<typeof createRoot>
const open = jest.fn()

beforeEach(() => {
  const dom = new JSDOM('<div id="root"></div>')
  window = dom.window
  document = window.document
  Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true })
  root = createRoot(document.getElementById('root')!)
  open.mockClear()
})

afterEach(() => {
  act(() => root.unmount())
  window.close()
  Reflect.deleteProperty(globalThis, 'window')
  Reflect.deleteProperty(globalThis, 'document')
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
})

test('a failed photo shows a readable fallback and never prevents advancing in the feed or viewer', () => {
  const photos = ['one', 'two'].map(id => ({ id, url: `https://example.org/${id}.webp`, alt: id }))
  const data = { ...board, photos }
  act(() => root.render(React.createElement(React.Fragment, null,
    React.createElement(MobilePhotos, { data, open }),
    React.createElement(MediaPanels, { data, view: 'photos', index: 0 }))))
  for (const selector of ['.feature img', '.film img', '.cc-media img', '.cc-film img']) {
    const image = document.querySelector<HTMLImageElement>(selector)!
    act(() => { image.dispatchEvent(new window.Event('error')) })
  }
  expect(document.querySelector('.feature')?.textContent).toContain('Photo unavailable')
  expect(document.querySelector('.cc-media')?.textContent).toContain('Photo unavailable')
  expect(document.querySelector('.film button')?.textContent).toBe('1')
  expect(document.querySelector('.cc-film button')?.textContent).toBe('1')
  act(() => {
    document.querySelector<HTMLButtonElement>('.film button:nth-child(2)')!.click()
    document.querySelector<HTMLButtonElement>('.cc-photo-next')!.click()
  })
  expect(document.querySelector('.feature img')?.getAttribute('alt')).toBe('two')
  expect(document.querySelector('.cc-media img')?.getAttribute('alt')).toBe('two')
})

function swipe(button: HTMLElement, startX: number, endX: number, endY = 0) {
  for (const [name, x, y] of [['touchstart', startX, 0], ['touchend', endX, endY]] as const) {
    const touch = { identifier: 1, clientX: x, clientY: y }
    const event = new window.Event(name, { bubbles: true })
    Object.defineProperties(event, {
      touches: { value: name === 'touchstart' ? [touch] : [] },
      changedTouches: { value: [touch] },
    })
    act(() => button.dispatchEvent(event))
  }
}

test('groups every complete final from the latest local date and opens results', () => {
  const games: Game[] = [
    { ...final, id: 'previous', at: '2026-02-07T04:00:00Z', homeScore: 99 },
    { ...final, id: 'incomplete', at: '2026-02-09T04:00:00Z', homeScore: null },
    { ...final, id: 'live', at: '2026-02-10T04:00:00Z', status: 'live', homeScore: 88 },
    { ...final, id: 'midnight', at: '2026-02-08T03:00:00Z', awayScore: 3, homeScore: 2 },
    final,
    { ...final, id: 'early', at: '2026-02-07T22:00:00Z', awayScore: 4, homeScore: 5 },
  ]
  act(() => root.render(React.createElement(MobileDigest, { data: { ...board, games }, open })))
  expect(document.querySelector('#scores .caption')?.textContent).toBe('Final scores · Feb 7')
  const scores = document.querySelector<HTMLButtonElement>('#scores .score')!
  expect([...scores.querySelectorAll('em')].map(separator => separator.parentElement?.textContent))
    .toEqual(['4–5', '0–7', '3–2'])
  expect(scores.getAttribute('aria-label')).toContain('Away Club 0, Home Club 7')
  act(() => scores.click())
  expect(open).toHaveBeenCalledWith('schedule', scores)
})

test('reserves the trophy for the published championship edition of this season', () => {
  const story = { ...latest, title: `HLT: Championships - ${season.name}` }
  const week = { articleId: story.id, url: story.url, day: '2026-02-07', label: 'Playoffs', stars: [] }
  const render = (weeks: Board['weeks']) => {
    act(() => root.render(React.createElement(MobileDigest, { data: { ...board, weeks, stories: [story] }, open })))
    return document.querySelector('#news .headline img')?.getAttribute('src')
  }
  expect(render([])).toBe(latest.image)
  expect(render([week])).toBe('/command-center/silver.webp')
})

test('uses the published title, canonical link and actual cover for the newest ordinary story', () => {
  act(() => root.render(React.createElement(MobileDigest, { data: { ...board, stories: [older, latest] }, open })))
  const headline = document.querySelector<HTMLAnchorElement>('#news a.headline')!
  expect(headline.getAttribute('href')).toBe(latest.url)
  expect(headline.querySelector('h3')?.textContent).toBe(latest.title)
  expect(headline.querySelector('img')?.getAttribute('src')).toBe(latest.image)
  expect(headline.querySelector('p')?.textContent).toBe(latest.excerpt)

  const more = document.querySelector<HTMLButtonElement>('#news .more')!
  act(() => more.click())
  expect(open).toHaveBeenCalledWith('news', more, 1)
})

test('keeps unsafe articles and images out of the DOM and shows unavailable states', () => {
  const unsafe = { ...latest, url: 'javascript:alert(1)', image: 'https://cdn.example.com/a.webp?token=private' }
  const data = { ...board, stories: [unsafe], unavailable: ['games', 'photos'] }
  act(() => root.render(React.createElement(React.Fragment, null,
    React.createElement(MobileDigest, { data, open }), React.createElement(MobilePhotos, { data, open }),
  )))
  expect(document.querySelector('#scores')?.textContent).toContain('Results unavailable')
  expect(document.querySelector('#photos')?.textContent).toContain('Photos unavailable')
  expect(document.querySelector('#news .headline h3')?.textContent).toBe(unsafe.title)
  expect(document.querySelector('#news .headline a, #news a.headline, #news .headline img')).toBeNull()
})

test('renders six thumbnail images at a time and opens the viewer at the selected source index', () => {
  const photos = Array.from({ length: 14 }, (_, index) => ({
    id: `photo-${index}`, url: `https://cdn.example.com/photos/${index}.webp`, alt: `Rink ${index + 1}`,
  }))
  act(() => root.render(React.createElement(MobilePhotos, { data: { ...board, photos }, open })))
  const feature = document.querySelector<HTMLButtonElement>('#photos .feature')!
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('#photos .film button')]
  const selected = () => buttons().find(button => button.getAttribute('aria-pressed') === 'true')
  expect(buttons()).toHaveLength(6)
  expect(document.querySelectorAll('#photos .feature img, #photos .film img')).toHaveLength(7)
  expect(feature.textContent).toContain('1 / 14')

  act(() => buttons()[5].click())
  swipe(feature, 120, 20, 130)
  expect(feature.textContent).toContain('6 / 14')
  swipe(feature, 120, 20)
  expect(feature.textContent).toContain('7 / 14')
  expect(buttons()).toHaveLength(6)
  expect(selected()?.getAttribute('aria-label')).toBe('Photo 7')

  act(() => feature.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })))
  expect(open).not.toHaveBeenCalled()
  act(() => feature.click())
  expect(open).toHaveBeenLastCalledWith('photos', feature, 6)
  const more = document.querySelector<HTMLButtonElement>('#photos .more')!
  act(() => more.click())
  expect(open).toHaveBeenLastCalledWith('photos', more, 6)

  for (let index = 7; index < photos.length; index++) swipe(feature, 120, 20)
  expect(selected()?.getAttribute('aria-label')).toBe('Photo 14')
  swipe(feature, 120, 20)
  expect(selected()?.getAttribute('aria-label')).toBe('Photo 1')
  swipe(document.querySelector<HTMLElement>('#photos .film')!, 20, 120)
  expect(selected()?.getAttribute('aria-label')).toBe('Photo 14')
  act(() => feature.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
  expect(selected()?.getAttribute('aria-label')).toBe('Photo 1')
})
