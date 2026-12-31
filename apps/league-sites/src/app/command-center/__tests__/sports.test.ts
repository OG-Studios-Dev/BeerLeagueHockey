import React from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { SportsPanels } from '../SportsPanels'
import { playerRows, raceParts, raceScale, positioning, scheduleGroups, teamOptions } from '../sports-model'
import type { Board, Club, Game, Player, Standing, View } from '../types'

const home: Club = {id: 'home', name: 'Wolves', color: null, logo: null}
const away: Club = {id: 'away', name: 'Owls', color: null, logo: null}
const other: Club = {...away, id: 'other'}
const skater: Player = {
  id: '1', name: 'Élodie', avatar: null, teams: [home, away], skater: true,
  goalie: true, gp: 4, g: 3, a: 1, pts: 4, ggp: 1, ga: 2, gaa: 2,
}
const game: Game = {
  id: '1', at: '2027-01-02T01:30:00Z', venue: null, away, home,
  awayScore: 0, homeScore: 2, status: 'final', type: 'regular',
}
const standing: Standing = {team: home, rank: 1, gp: 2, w: 1, l: 0, t: 1, gf: 4, ga: 3, pts: 3}

test('combines role, accent-insensitive search and team identity', () => {
  const players = [skater, {...skater, id: '2', goalie: false}, {...skater, id: '3', teams: [other]}]
  expect(playerRows(players, 'goalie', ' elodie ', away.id, 'gaa', 1).map(row => row.player.id)).toEqual(['1'])
})

test('sorts derived metrics, preserves ties and leaves unknowns unranked', () => {
  const players = [
    skater, {...skater, id: '2', gp: 2, pts: 2}, {...skater, id: '3', pts: 1}, {...skater, id: '4', gp: 0},
  ]
  expect(playerRows(players, 'skater', '', '', 'ppg', -1).map(row => [row.player.id, row.rank]))
    .toEqual([['1', 1], ['2', 1], ['3', 3], ['4', null]])
  expect(playerRows(players, 'skater', '', '', 'ppg', 1).map(row => row.player.id)).toEqual(['3', '1', '2', '4'])
})

test('scales goals and assists against the full skater field', () => {
  const leader = {...skater, id: '2', g: 6, a: 2}
  expect(raceScale([skater, leader, {...leader, skater: false, g: 20}])).toBe(8)
  expect(raceScale([{...skater, a: null}])).toBe(0)
})

test('uses official overall rank and known standings metrics', () => {
  const visitors = {...standing, team: away, rank: 2, gf: 6, ga: 2}
  const input = [visitors, standing]
  const slots = positioning(input, 'ga')
  expect(slots.overall.map(row => row.team.id)).toEqual(['home', 'away'])
  expect(slots.ranked.map(row => row.team.id)).toEqual(['away', 'home'])
  expect(positioning(input, 'diff').ranked.map(row => row.team.id)).toEqual(['away', 'home'])
  expect(positioning([{...visitors, ga: 3}, standing], 'ga').ranked.map(row => row.team.id)).toEqual(['home', 'away'])
})

test('groups real results by Toronto date and orders schedule views', () => {
  const later = {...game, id: '2', at: '2027-01-02T22:00:00Z'}
  const scheduled = {...game, id: '3', status: 'scheduled' as const, awayScore: null, homeScore: null}
  const live = {...game, id: '4', status: 'live' as const, at: later.at}
  const pending = {...game, id: '5', status: 'pending' as const}
  const games = [live, game, pending, scheduled, later]
  const results = scheduleGroups(games, 'results', home.id, 'America/Toronto')
  expect(results.map(day => [day.key, day.games.map(entry => entry.id)]))
    .toEqual([['2027-01-02', ['2']], ['2027-01-01', ['1']]])
  expect(results[1].games[0].awayScore).toBe(0)
  expect(scheduleGroups(games, 'upcoming', away.id, 'America/Toronto').flatMap(day => day.games.map(entry => entry.id)))
    .toEqual(['3', '4'])
  expect(scheduleGroups(games, 'results', other.id, 'America/Toronto')).toEqual([])
})

test('keeps zero-point skaters distinct from unknown breakdowns and uses team IDs', () => {
  expect(raceParts({...skater, g: 0, a: 0})).toEqual({goals: 0, assists: 0})
  expect(raceParts({...skater, g: null, a: 0})).toBeNull()
  expect(teamOptions([standing], [home, away, other]).map(team => team.id)).toEqual(['away', 'other', 'home'])
})

const season = {id: 'current', name: 'Current season'}
const board: Board = {
  season, seasons: [season], zone: 'America/Toronto', games: [game], standings: [standing],
  players: [skater], stories: [], photos: [], weeks: [], unavailable: [],
}

test.each([
  [0, 'Points', 'descending'], [1, 'Goals', 'descending'], [2, 'Assists', 'descending'],
  [3, 'Goals-against average', 'ascending'], [99, 'Points', 'descending'],
] as const)('expanding leaderboard %i starts with %s selected', (index, title, direction) => {
  const html = renderToStaticMarkup(React.createElement(SportsPanels, { data: board, view: 'stats', index }))
  expect(html).toContain(`aria-sort="${direction}"><button type="button" class="sp-sort" aria-label="${title}"`)
})

function render(view: View, data = board) {
  return renderToStaticMarkup(React.createElement(SportsPanels, {data, view, index: 0}))
}

test('stats renders sortable tables, proportional race segments and an accessible empty result', () => {
  const leader = {...skater, id: '2', g: 6, a: 2, pts: 8, name: 'Leader'}
  const html = render('stats', {...board, players: [skater, leader]})
  expect(html).toContain('aria-sort="descending"')
  expect(html).toContain('aria-label="Search players"')
  expect(html).toContain('aria-label="3 goals, 1 assists"><span style="width:37.5%"></span><span style="width:12.5%"')
  expect(html.indexOf('Leader')).toBeLessThan(html.indexOf('Élodie'))
  expect(render('stats', {...board, players: []})).toContain('No skater stats available')
})

test('standings renders official rank, full metrics and one chart connection per team', () => {
  const html = render('standings', {...board, standings: [{...standing, rank: 2, ga: 7}]})
  expect(html).toContain('<td>2</td><td>1</td><td>0</td><td>1</td><td>4</td><td>7</td><td>−3</td><td>3</td>')
  expect(html).toContain('aria-label="Rank 2"')
  expect(html).toContain('aria-label="Positioning category"')
  expect(html.match(/<path /g)).toHaveLength(1)
})

test('schedule shows real dates, zoned times and scoreless fixtures in the appropriate view', () => {
  const fixture: Game = {...game, id: 'fixture', status: 'scheduled', at: '2027-07-02T01:30:00Z'}
  const data = {...board, games: [game, fixture]}
  const results = render('schedule', data)
  expect(results).toContain('<time dateTime="2027-01-01">January 1, 2027</time>')
  expect(results).toContain('8:30 PM EST')
  expect(results).toContain('aria-label="Owls 0"')
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-01T00:00:00Z'))
  try {
    const upcoming = render('upcoming', data)
    expect(upcoming).toContain('July 1, 2027')
    expect(upcoming).toContain('9:30 PM EDT')
    expect(upcoming).not.toContain('sp-score')
  } finally {
    clock.mockRestore()
  }
})

test('renders player names as text and rejects signed artwork', () => {
  const html = render('stats', {...board, players: [{
    ...skater, name: '<script>name</script>', avatar: 'https://example.com/storage/v1/object/sign/image?token=test',
  }]})
  expect(html).toContain('&lt;script&gt;name&lt;/script&gt;')
  expect(html).not.toContain('token=test')
  expect(html).not.toContain('<script>')
})

test('excludes expired scheduled fixtures while retaining currently live games', () => {
  const now = Date.parse('2027-01-03T00:00:00Z')
  const expired = {...game, id: 'expired', status: 'scheduled' as const}
  const live = {...game, id: 'live', status: 'live' as const}
  const future = {...expired, id: 'future', at: '2027-01-03T20:00:00Z'}
  expect(scheduleGroups([expired, live, future], 'upcoming', '', 'America/Toronto', now)
    .flatMap(day => day.games.map(entry => entry.id))).toEqual(['live', 'future'])
})
test('retains unplayed players but never labels them as league leaders', () => {
  const idle = {...skater, gp:0, g:0, a:0, pts:0, ggp:0, ga:0, gaa:0}
  expect(playerRows([idle], 'skater', '', '', 'pts', -1)[0].rank).toBeNull()
  expect(playerRows([idle], 'goalie', '', '', 'gaa', 1)[0].rank).toBeNull()
})

test('shows the estimation caveat only while viewing goalie stats', async () => {
  const {createRequire} = process.getBuiltinModule('module')!
  const {JSDOM} = createRequire(require.resolve('isomorphic-dompurify'))('jsdom')
  const dom = new JSDOM('<div id="root"></div>')
  const container = dom.window.document.getElementById('root') as HTMLDivElement
  const globals = {window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true}
  const original = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, globals)
  const root = createRoot(container)
  const caveat = 'When individual records are missing, totals may be estimated from team results for a sole rostered goalie.'
  const selectRole = async (name: string) => {
    const button = Array.from(container.querySelectorAll('button')).find(button => button.textContent === name)!
    await React.act(() => button.click())
    expect(button.getAttribute('aria-pressed')).toBe('true')
  }

  try {
    await React.act(() => root.render(React.createElement(SportsPanels, {data: board, view: 'stats', index: 0})))
    expect(container.textContent).not.toContain(caveat)

    await selectRole('Goalies')
    const table = container.querySelector('[aria-label="Goalie stats"]')!
    expect(Array.from(table.querySelectorAll('tbody td')).map(cell => cell.textContent))
      .toEqual(['1', '1', '2', '2.00'])
    const description = table.getAttribute('aria-describedby')
    expect(container.querySelector('p[id]')?.textContent).toBe(caveat)
    expect(dom.window.document.getElementById(description!)?.textContent).toBe(caveat)

    await selectRole('Skaters')
    expect(container.querySelector('[aria-label="Skater stats"]')).not.toBeNull()
    expect(container.textContent).not.toContain(caveat)
  } finally {
    await React.act(() => root.unmount())
    dom.window.close()
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key])
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})