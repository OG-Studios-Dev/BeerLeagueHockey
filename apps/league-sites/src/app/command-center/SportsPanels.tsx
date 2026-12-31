'use client'

import React, {useId, useMemo, useRef, useState} from 'react'
import type {Board, Club, Game, PanelProps, Player} from './types'
import {
  playerRows, playerValue, positioning, positioningValue, raceParts, raceScale, scheduleGroups, teamOptions,
} from './sports-model'
import type {PlayerMetric, PlayerRole, PositionMetric, ScheduleView} from './sports-model'

const columns: Record<PlayerRole, [PlayerMetric, string, string][]> = {
  skater: [
    ['gp', 'GP', 'Games played'], ['g', 'G', 'Goals'], ['a', 'A', 'Assists'],
    ['pts', 'PTS', 'Points'], ['gpg', 'G/GP', 'Goals per game'], ['ppg', 'PTS/GP', 'Points per game'],
  ],
  goalie: [['ggp', 'GP', 'Games played'], ['ga', 'GA', 'Goals against'], ['gaa', 'GAA', 'Goals-against average']],
}

const categories: Record<PositionMetric, {name: string; unit: string}> = {
  gf: {name: 'Goals for', unit: 'GF'},
  ga: {name: 'Goals against', unit: 'GA'},
  diff: {name: 'Goal differential', unit: '+/−'},
}
const categoryKeys: PositionMetric[] = ['gf', 'ga', 'diff']
const clubColors = ['#7cecf5', '#c0a7ff', '#ffb178', '#a7dfa0']

function publicImage(source: string | null) {
  if (!source) return null
  try {
    const url = new URL(source)
    if (url.protocol === 'https:' && !url.username && !url.password
      && !url.search && !url.hash && !/\/(?:sign|private|authenticated)\//i.test(url.pathname)) return url.href
  } catch {
    return null
  }
  return null
}

function initialLetters(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase()
}

function Emblem({name, url, portrait = false}: {name: string; url: string | null; portrait?: boolean}) {
  const [failedSource, setFailedSource] = useState<string | null>(null)
  const source = publicImage(url)
  return <span className={portrait ? 'sp-emblem sp-portrait' : 'sp-emblem'} aria-hidden="true">
    {source && source !== failedSource
      // eslint-disable-next-line @next/next/no-img-element -- Load approved public artwork directly.
      ? <img src={source} alt="" loading="lazy" decoding="async" onError={() => setFailedSource(source)} />
      : initialLetters(name)}
  </span>
}

function TeamSelect({teams, team, setTeam}: {teams: Club[]; team: string; setTeam: (id: string) => void}) {
  return <select className="sp-select" aria-label="Filter by team" value={team} onChange={event => setTeam(event.target.value)}>
    <option value="">All teams</option>
    {teams.map(club => <option key={club.id} value={club.id}>{club.name}</option>)}
  </select>
}

function Unknown({label = 'Unknown'}: {label?: string}) {
  return <span className="sp-unknown" aria-label={label}>—</span>
}

function PointsRace({player, max}: {player: Player; max: number}) {
  const parts = raceParts(player)
  if (!parts) return <Unknown label="Unknown points breakdown" />
  const {goals, assists} = parts
  return <span className="sp-track" role="img" aria-label={`${goals} goals, ${assists} assists`}>
    <span style={{width: `${max ? goals / max * 100 : 0}%`}} />
    <span style={{width: `${max ? assists / max * 100 : 0}%`}} />
  </span>
}

function PlayerStats({data, index}: {data: Board; index: number}) {
  const initial = (['pts', 'g', 'a', 'gaa'] as const)[index] ?? 'pts'
  const [role, setRole] = useState<PlayerRole>(initial === 'gaa' ? 'goalie' : 'skater')
  const [sort, setSort] = useState<{key: PlayerMetric; direction: 1 | -1}>({
    key: initial, direction: initial === 'gaa' ? 1 : -1,
  })
  const [query, setQuery] = useState('')
  const [team, setTeam] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const table = useRef<HTMLDivElement>(null)
  const goalieNoteId = useId()
  const teams = useMemo(() => teamOptions(data.standings, data.players.flatMap(player => player.teams)), [data.standings, data.players])
  const rows = useMemo(
    () => playerRows(data.players, role, query, team, sort.key, sort.direction),
    [data.players, role, query, team, sort],
  )
  const max = useMemo(() => raceScale(data.players), [data.players])

  function changeRole(next: PlayerRole) {
    if (next === role) return
    setRole(next)
    setSort({key: next === 'skater' ? 'pts' : 'ggp', direction: -1})
    if (table.current) table.current.scrollLeft = 0
  }

  function sortBy(key: PlayerMetric) {
    setSort(current => ({
      key, direction: key === current.key ? (current.direction === 1 ? -1 : 1) : key === 'gaa' || key === 'ga' ? 1 : -1,
    }))
  }

  function clearSearch() {
    setQuery('')
    search.current?.focus()
  }

  return <div className="sp-root sp-stats">
    <div className="sp-controls sp-stats-controls">
      <div className="sp-switch sp-role-switch" role="group" aria-label="Player role">
        <button type="button" aria-pressed={role === 'skater'} onClick={() => changeRole('skater')}>Skaters</button>
        <button type="button" aria-pressed={role === 'goalie'} onClick={() => changeRole('goalie')}>Goalies</button>
      </div>
      <div className="sp-search">
        <span className="sp-search-icon" aria-hidden="true" />
        <input ref={search} type="search" aria-label="Search players" placeholder="Search players" value={query} onChange={event => setQuery(event.target.value)} />
        {query && <button type="button" aria-label="Clear search" onClick={clearSearch}>×</button>}
      </div>
      <TeamSelect teams={teams} team={team} setTeam={setTeam} />
    </div>
    <div className="sp-meta">
      <span role="status">{rows.length} {role}{rows.length === 1 ? '' : 's'}</span>
      {role === 'skater' && <span className="sp-legend"><span>Goals</span><span>Assists</span></span>}
    </div>
    {role === 'goalie' && <p id={goalieNoteId} className="sp-goalie-note">
      When individual records are missing, totals may be estimated from team results for a sole rostered goalie.
    </p>}
    <div ref={table} className="sp-scroll" role="region" aria-label="Player stats table" tabIndex={0}>
      <table className={`sp-table sp-player-table sp-${role}`}
        aria-label={role === 'skater' ? 'Skater stats' : 'Goalie stats'}
        aria-describedby={role === 'goalie' ? goalieNoteId : undefined}>
        <thead><tr>
          <th scope="col" className="sp-rank" aria-label="Rank">#</th>
          <th scope="col" className="sp-player-cell">Player</th>
          {role === 'skater' && <th scope="col" className="sp-desktop-race">Points race</th>}
          {columns[role].map(([key, label, title]) => <th key={key} scope="col" aria-sort={sort.key === key ? (sort.direction === 1 ? 'ascending' : 'descending') : undefined}>
            <button type="button" className="sp-sort" aria-label={title} title={title} onClick={() => sortBy(key)}>
              {label}{sort.key === key && <span aria-hidden="true">{sort.direction === 1 ? '↑' : '↓'}</span>}
            </button>
          </th>)}
        </tr></thead>
        <tbody>{rows.map(({player, rank}) => <tr key={player.id}>
          <td className="sp-rank">{rank ?? <Unknown label="Unranked" />}</td>
          <th scope="row" className="sp-player-cell">
            <div className="sp-identity">
              <Emblem name={player.name} url={player.avatar} portrait />
              <span className="sp-player-name">
                <strong>{player.name}</strong>
                {player.teams.length > 0 && <small>{player.teams.map(club => club.name).join(' · ')}</small>}
                {role === 'skater' && <span className="sp-mobile-race"><PointsRace player={player} max={max} /></span>}
              </span>
            </div>
          </th>
          {role === 'skater' && <td className="sp-desktop-race"><PointsRace player={player} max={max} /></td>}
          {columns[role].map(([key]) => {
            const value = playerValue(player, key)
            return <td key={key} className={sort.key === key ? 'sp-sorted' : undefined}>
              {value === null ? <Unknown /> : key === 'gpg' || key === 'ppg' || key === 'gaa' ? value.toFixed(2) : value}
            </td>
          })}
        </tr>)}</tbody>
      </table>
    </div>
    {!rows.length && <div className="sp-empty">
      <p>{query || team ? 'No matching players' : `No ${role} stats available`}</p>
      {(query || team) && <button type="button" onClick={() => {setTeam(''); clearSearch()}}>Clear filters</button>}
    </div>}
  </div>
}

function signed(value: number) {
  return value > 0 ? `+${value}` : String(value).replace('-', '−')
}

function TeamName({team}: {team: Club}) {
  return <span className="sp-team"><Emblem name={team.name} url={team.logo} /><span>{team.name}</span></span>
}

function Standings({data}: {data: Board}) {
  const [metric, setMetric] = useState<PositionMetric>('gf')
  const {overall, ranked} = positioning(data.standings, metric)
  if (!overall.length) return <p className="sp-root sp-empty">No standings available</p>
  const positions = new Map(ranked.map((row, index) => [row.team.id, index]))
  const {name, unit} = categories[metric]
  const middle = (row: number) => 25 + row * 50
  return <div className="sp-root sp-standings">
    <div className="sp-scroll" role="region" aria-label="League standings table" tabIndex={0}>
      <table className="sp-table sp-standing-table">
        <caption>{data.season.name}</caption>
        <thead><tr>{['Team', 'GP', 'W', 'L', 'T', 'GF', 'GA', '+/−', 'PTS'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{overall.map(row => <tr key={row.team.id}>
          <th scope="row"><TeamName team={row.team} /></th>
          <td>{row.gp}</td><td>{row.w}</td><td>{row.l}</td><td>{row.t}</td>
          <td>{row.gf}</td><td>{row.ga}</td><td>{signed(row.gf - row.ga)}</td><td>{row.pts}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <section className="sp-position" aria-label="Team positioning">
      <h3>Team positioning</h3>
      <div className="sp-position-head">
        <span>Overall</span>
        <select className="sp-select" aria-label="Positioning category" value={metric} onChange={event => {
          const next = categoryKeys.find(key => key === event.target.value)
          if (next) setMetric(next)
        }}>
          {categoryKeys.map(key => <option key={key} value={key}>{categories[key].name}</option>)}
        </select>
      </div>
      <div className="sp-chart" aria-live="polite">
        <ol aria-label="Overall standings">
          {overall.map(row => <li key={row.team.id}><span className="sp-chart-rank" aria-label={`Rank ${row.rank}`}>{row.rank}</span><TeamName team={row.team} /></li>)}
        </ol>
        <svg viewBox={`0 0 300 ${overall.length * 50}`} preserveAspectRatio="none" aria-hidden="true">
          {overall.map((row, index) => {
            const start = middle(index)
            const end = middle(positions.get(row.team.id) ?? index)
            const color = row.team.color
            return <path key={row.team.id} d={`M 2 ${start} C 130 ${start}, 170 ${end}, 298 ${end}`}
              stroke={color && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color) ? color : clubColors[index % clubColors.length]}
              vectorEffect="non-scaling-stroke" />
          })}
        </svg>
        <ol aria-label={`${name} ranking`}>
          {ranked.map(row => <li key={row.team.id}>
            <TeamName team={row.team} />
            <strong className="sp-chart-value">{metric === 'diff' ? signed(positioningValue(row, metric)) : positioningValue(row, metric)} <small>{unit}</small></strong>
          </li>)}
        </ol>
      </div>
    </section>
  </div>
}

function MatchTeam({team, score, side}: {team: Club; score: number | null; side: 'away' | 'home'}) {
  return <div className={`sp-match-team sp-${side}`}>
    <TeamName team={team} />
    {score !== null && <strong className="sp-score" aria-label={`${team.name} ${score}`}>{score}</strong>}
  </div>
}

function Match({game, time, upcoming}: {game: Game; time: Intl.DateTimeFormat; upcoming: boolean}) {
  const live = game.status === 'live'
  const showScores = game.status === 'final' || live
  return <li className={`sp-game${upcoming && !live ? ' sp-future' : ''}`}>
    <div className="sp-game-details">
      <time dateTime={game.at}>{time.format(new Date(game.at))}</time>
      {game.venue && <span>{game.venue}</span>}
      {live && <strong className="sp-live">Live</strong>}
    </div>
    <div className="sp-match">
      <MatchTeam team={game.away} score={showScores ? game.awayScore : null} side="away" />
      <span className="sp-versus" aria-hidden="true">{showScores ? '–' : 'vs'}</span>
      <MatchTeam team={game.home} score={showScores ? game.homeScore : null} side="home" />
    </div>
  </li>
}

function Schedule({data, initial}: {data: Board; initial: ScheduleView}) {
  const [now] = useState(Date.now)
  const [view, setView] = useState(initial)
  const [team, setTeam] = useState('')
  const upcoming = view === 'upcoming'
  const teams = useMemo(() => teamOptions(data.standings, data.games.flatMap(game => [game.home, game.away])), [data.standings, data.games])
  const groups = useMemo(() => scheduleGroups(data.games, view, team, data.zone, now), [data.games, view, team, data.zone, now])
  const time = useMemo(() => new Intl.DateTimeFormat('en-US', {
    timeZone: data.zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }), [data.zone])

  return <div className="sp-root sp-schedule">
    <div className="sp-controls sp-schedule-controls">
      <div className="sp-switch" role="group" aria-label="Schedule view">
        <button type="button" aria-pressed={!upcoming} onClick={() => setView('results')}>Results</button>
        <button type="button" aria-pressed={upcoming} onClick={() => setView('upcoming')}>Upcoming</button>
      </div>
      <TeamSelect teams={teams} team={team} setTeam={setTeam} />
    </div>
    <div aria-live="polite">
      {groups.map(group => <section key={group.key} className="sp-date-group">
        <h3><time dateTime={group.key}>{group.label}</time></h3>
        <ul>{group.games.map(game => <Match key={game.id} game={game} time={time} upcoming={upcoming} />)}</ul>
      </section>)}
      {!groups.length && <p className="sp-empty">{upcoming ? 'No upcoming games' : 'No results'}{team ? ' for this team' : ''}</p>}
    </div>
  </div>
}

export function SportsPanels({data, view, index}: PanelProps) {
  if (view === 'stats') return <PlayerStats key={data.season.id} data={data} index={index} />
  if (view === 'standings') return <Standings key={data.season.id} data={data} />
  if (view === 'schedule' || view === 'upcoming') {
    return <Schedule key={`${data.season.id}:${view}`} data={data} initial={view === 'upcoming' ? 'upcoming' : 'results'} />
  }
  return null
}
