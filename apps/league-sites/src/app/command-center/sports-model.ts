import type { Club, Game, Player, Standing } from './types'

export type PlayerRole = 'skater' | 'goalie'
export type PlayerMetric = 'gp' | 'g' | 'a' | 'pts' | 'gpg' | 'ppg' | 'ggp' | 'ga' | 'gaa'
export type ScheduleView = 'results' | 'upcoming'
export type PositionMetric = 'gf' | 'ga' | 'diff'

const names = new Intl.Collator('en-CA', {sensitivity: 'base'})

function normalized(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-CA')
}

export function playerValue(player: Player, key: PlayerMetric) {
  if (key === 'gpg' || key === 'ppg') {
    const numerator = player[key === 'gpg' ? 'g' : 'pts']
    return player.gp !== null && player.gp > 0 && Number.isFinite(player.gp)
      && numerator !== null && Number.isFinite(numerator) ? numerator / player.gp : null
  }
  return Number.isFinite(player[key]) ? player[key] : null
}

export function playerRows(
  players: Player[], role: PlayerRole, query: string, team: string, key: PlayerMetric, direction: 1 | -1,
) {
  const term = normalized(query.trim())
  const rows = players
    .filter(player => player[role] && normalized(player.name).includes(term)
      && (!team || player.teams.some(club => club.id === team)))
    .map(player => {
      const played = role === 'skater' ? player.gp : player.ggp
      return {player, value: played === 0 ? null : playerValue(player, key)}
    })
    .sort((left, right) => {
      if (left.value === null && right.value !== null) return 1
      if (right.value === null && left.value !== null) return -1
      return direction * ((left.value ?? 0) - (right.value ?? 0))
        || names.compare(left.player.name, right.player.name)
        || left.player.id.localeCompare(right.player.id)
    })
  let rank = 0
  return rows.map((row, index) => {
    if (row.value !== rows[index - 1]?.value) rank = index + 1
    return {player: row.player, rank: row.value === null ? null : rank}
  })
}

export function raceParts({g, a}: Player) {
  return g !== null && a !== null && Number.isFinite(g) && Number.isFinite(a) && g >= 0 && a >= 0
    ? {goals: g, assists: a}
    : null
}

export function raceScale(players: Player[]) {
  return players.reduce((max, player) => {
    const parts = player.skater && raceParts(player)
    return parts ? Math.max(max, parts.goals + parts.assists) : max
  }, 0)
}

export function teamOptions(standings: Standing[], clubs: Club[]) {
  const teams = new Map<string, Club>()
  for (const club of [...standings.map(row => row.team), ...clubs]) teams.set(club.id, club)
  return [...teams.values()].sort((left, right) => names.compare(left.name, right.name) || left.id.localeCompare(right.id))
}

export function positioningValue(row: Standing, metric: PositionMetric) {
  return metric === 'diff' ? row.gf - row.ga : row[metric]
}

export function positioning(standings: Standing[], key: PositionMetric) {
  const overall = [...standings].sort((left, right) => left.rank - right.rank)
  const direction = key === 'ga' ? 1 : -1
  const ranked = [...overall].sort((left, right) => direction * (positioningValue(left, key) - positioningValue(right, key)))
  return {overall, ranked}
}

export function scheduleGroups(games: Game[], view: ScheduleView, team: string, zone: string, now = Number.NEGATIVE_INFINITY) {
  const calendar = new Intl.DateTimeFormat('en-CA', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'})
  const date = new Intl.DateTimeFormat('en-US', {timeZone: zone, month: 'long', day: 'numeric', year: 'numeric'})
  const groups = new Map<string, {key: string; label: string; games: Game[]}>()
  const direction = view === 'results' ? -1 : 1
  const matches = games.filter(game => (!team || game.away.id === team || game.home.id === team)
    && (view === 'results' ? game.status === 'final' : game.status === 'scheduled' || game.status === 'live'))
    .map(game => ({game, time: Date.parse(game.at)}))
    .filter(({game, time}) => Number.isFinite(time) && (game.status !== 'scheduled' || time >= now))
    .sort((left, right) => direction * (left.time - right.time) || left.game.id.localeCompare(right.game.id))
  for (const {game, time} of matches) {
    const parts = calendar.formatToParts(time)
    const key = ['year', 'month', 'day'].map(part => parts.find(item => item.type === part)?.value).join('-')
    const group = groups.get(key) ?? {key, label: date.format(time), games: []}
    group.games.push(game)
    groups.set(key, group)
  }
  return [...groups.values()]
}
