import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Dashboard } from '../Dashboard'
import type { Board } from '../types'

// Use the DOM already installed for isomorphic-dompurify.
const { JSDOM } = process.getBuiltinModule('module').createRequire(require.resolve('isomorphic-dompurify'))('jsdom')
const winter = { id: 'winter', name: 'Winter 2027' }
const fall = { id: '145ac7ee-99fb-4a50-a0b5-37f24e9991f3', name: 'Fall 2026' }
const board: Board = {
  season: winter, seasons: [winter, fall], zone: 'America/Toronto',
  games: [], standings: [], players: [], stories: [], photos: [], weeks: [], unavailable: [],
}

let document: Document
let window: Window & typeof globalThis
let root: ReturnType<typeof createRoot>
let closeWindow: () => void

beforeEach(() => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://hockey-life.beerleaguehockey.ca/hockey-life' })
  window = dom.window
  document = window.document
  closeWindow = () => dom.window.close()
  Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true })
  // JSDOM lacks the modal methods. Model the open state and close event.
  window.HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true
  }
  window.HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.open) return
    this.open = false
    this.dispatchEvent(new window.Event('close'))
  }
  root = createRoot(document.getElementById('root')!)
  act(() => root.render(React.createElement(Dashboard, { data: board })))
})

afterEach(() => {
  act(() => root.unmount())
  closeWindow()
  Reflect.deleteProperty(globalThis, 'window')
  Reflect.deleteProperty(globalThis, 'document')
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
})

function leagueButton() {
  const button = document.querySelector<HTMLButtonElement>('button[aria-label="League menu"]')
  expect(button).not.toBeNull()
  return button!
}

test('League menu opens with focus and provides real same-host links', () => {
  const button = leagueButton()
  const dialog = document.getElementById(button.getAttribute('aria-controls')!) as HTMLDialogElement
  expect(dialog.open).toBe(false)
  expect(button.getAttribute('aria-expanded')).toBe('false')

  act(() => button.click())
  expect(dialog.open).toBe(true)
  expect(button.getAttribute('aria-expanded')).toBe('true')
  expect(dialog.querySelector('h2')?.textContent).toBe('League')
  const links = Array.from(dialog.querySelectorAll('a'))
  expect(links.map(link => link.getAttribute('href'))).toEqual([
    '/?classic=1', '/hockey-life/teams', '/hockey-life/me', '/hockey-life/captain',
  ])
  expect(links[0].textContent).toMatch(/classic.*log\s?in/i)
  expect(links.every(link => new URL(link.href).host === window.location.host)).toBe(true)
  expect(document.activeElement).toBe(links[0])

  // The browser emits a cancel event when Escape closes a native modal.
  act(() => dialog.dispatchEvent(new window.Event('cancel', { cancelable: true })))
  expect(dialog.open).toBe(false)
  expect(button.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(button)

  act(() => button.click())
  act(() => dialog.querySelector<HTMLButtonElement>('button[aria-label="Close League menu"]')!.click())
  expect(dialog.open).toBe(false)
  expect(document.activeElement).toBe(button)
})

test.each([false, true])('the season selector exposes Fall data with zero-stat player rows present: %s', withPlayer => {
  if (withPlayer) {
    const player = {
      id: 'skater', name: 'Skater', avatar: null, teams: [], skater: true, goalie: false,
      gp: 0, g: 0, a: 0, pts: 0, ggp: null, ga: null, gaa: null,
    }
    act(() => root.render(React.createElement(Dashboard, { data: { ...board, players: [player] } })))
  }
  const season = document.querySelector<HTMLSelectElement>('select[aria-label="Season"]')!
  expect(season.value).toBe(winter.id)
  expect(Array.from(season.options).map(option => [option.value, option.text])).toEqual([
    [winter.id, winter.name], [fall.id, fall.name],
  ])
  const hint = document.getElementById(season.getAttribute('aria-describedby')!)
  expect(hint?.textContent).toBe('Choose Fall 2026 in the season selector')
})

test('the existing Schedule control opens its own dialog with the original heading', () => {
  const schedule = Array.from(document.querySelectorAll('nav button')).find(button => button.textContent === 'Schedule') as HTMLButtonElement
  act(() => schedule.click())
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!
  expect(dialog.querySelector('h2')?.textContent).toBe('Schedule')
})
