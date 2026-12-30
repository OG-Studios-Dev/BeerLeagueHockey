import { latestFinals, nextGame, rankLeaders, initialWeek } from '../dashboard-model'
import type { Club, Game, Player, Week } from '../types'

const team: Club = { id: 'club', name: 'Club', logo: null, color: null }
const game = (at: string, status: Game['status'], awayScore: number | null = null): Game => ({
  id: at, at, venue: null, away: team, home: team, awayScore, homeScore: 0, status, type: 'regular',
})
const player = (name: string, pts: number | null, skater = true): Player => ({
  id: name, name, pts, skater, avatar: null, teams: [], goalie: !skater,
  gp: null, g: null, a: null, ggp: null, ga: null, gaa: null,
})

test('shows only the closest future scheduled game, with a true empty state', () => {
  const now = Date.parse('2026-12-30T06:00:00Z')
  const first = game('2026-12-30T07:00:00Z', 'scheduled')
  const past = game('2026-12-30T05:00:00Z', 'scheduled')
  const pending = game('2026-12-30T06:30:00Z', 'pending')
  expect(nextGame([game('2026-12-31T00:05:00Z', 'scheduled'), first, past, pending], now)).toBe(first)
  expect(nextGame([past, pending], now)).toBeUndefined()
})

test('shows complete finals from the latest league-local day, keeping zero scores', () => {
  const late = game('2026-12-30T03:00:00Z', 'final', 0)
  const early = game('2026-12-29T23:00:00Z', 'final', 4)
  const previous = game('2026-12-29T03:00:00Z', 'final', 1)
  const incomplete = game('2026-12-31T03:00:00Z', 'final')
  expect(latestFinals([previous, early, incomplete, late], 'America/Toronto')).toEqual([early, late])
})

test('keeps all ties at tenth and assigns competition ranks to skaters with known totals', () => {
  const players = Array.from({ length: 10 }, (_, i) => player(String(i), 20 - i))
  const tied = player('Tied', 11)
  expect(rankLeaders([player('Goalie', 99, false), tied, ...players, player('Unknown', null), player('Lower', 10)])
    .map(({ player: ranked, rank }) => [ranked.id, rank]))
    .toEqual([...players.map((p, i) => [p.id, i + 1]), ['Tied', 10]])
})

test('defaults to the latest awarded week while retaining original indexes for week navigation', () => {
  const empty: Week = { label: 'Week 4', day: '2026-12-30', url: null, articleId: null, stars: [] }
  const award: Week = { ...empty, label: 'Week 3', stars: [{ id: 'p', name: 'Player', team: 'Club', g: 1, a: 1, pts: 2, artwork: null, goalie: false }] }
  expect(initialWeek([empty, award, empty])).toBe(1)
  expect(initialWeek([empty])).toBe(0)
  expect(initialWeek([])).toBe(0)
})
test('keeps zero-game roster entries out of the points race without hiding recorded zero points', () => {
  const idle = { ...player('Not yet played', 0), gp: 0 }
  const participant = { ...player('Defenceman', 0), gp: 1 }
  expect(rankLeaders([idle])).toHaveLength(0)
  expect(rankLeaders([idle, participant]).map(r => r.player.name)).toEqual(['Defenceman'])
})
