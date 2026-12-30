import type { Game, Player, Week } from './types'

export function nextGame(games: Game[], now: number): Game | undefined {
  return games
    .filter(game => game.status === 'scheduled' && Date.parse(game.at) >= now)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0]
}

export function latestFinals(games: Game[], zone: string): Game[] {
  const completed = games
    .filter(game => game.status === 'final' && game.awayScore !== null && game.homeScore !== null && Number.isFinite(Date.parse(game.at)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const latest = completed[completed.length - 1]
  if (!latest) return []
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: zone, dateStyle: 'short' })
  const day = formatter.format(new Date(latest.at))
  return completed.filter(game => formatter.format(new Date(game.at)) === day)
}

export function rankLeaders(players: Player[]) {
  const ranked = players
    .flatMap(player => player.skater && player.pts !== null && (player.pts > 0 || (player.gp ?? 0) > 0) ? [{ player, points: player.pts }] : [])
    .sort((a, b) => b.points - a.points || a.player.name.localeCompare(b.player.name) || a.player.id.localeCompare(b.player.id))
  const cutoff = ranked[9]?.points ?? -Infinity
  let rank = 0
  return ranked.filter(row => row.points >= cutoff).map((row, index) => {
    if (row.points !== ranked[index - 1]?.points) rank = index + 1
    return { ...row, rank }
  })
}

export function initialWeek(weeks: Week[]): number {
  return Math.max(0, weeks.findIndex(week => week.stars.length > 0))
}
