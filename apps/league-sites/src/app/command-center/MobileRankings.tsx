'use client'

import React, { useEffect, useRef, useState } from 'react'
import { Avatar, Crest, Head, Icon, Medal, useSwipe } from './mobile-ui'
import type { MobileOpen } from './mobile-ui'
import { imageLink, slideIndex } from './media-model'
import { raceParts } from './sports-model'
import type { Board, Player, Star } from './types'

type Props = { data: Board; open: MobileOpen }

const metrics = [
  ['pts', 'Points'], ['g', 'Goals'], ['a', 'Assists'], ['gaa', 'GAA'],
] as const
type Metric = (typeof metrics)[number][0]

function publishedClub(star: Star, player: Player | undefined) {
  const matches = player?.teams.filter(club => club.name === star.team) ?? []
  return matches.length === 1 ? matches[0] : undefined
}

function StarArtwork({ star }: { star: Star }) {
  const fallback = star.goalie ? '/command-center/goalie.png' : '/command-center/neutral.png'
  const source = imageLink(star.artwork)
  const [failed, setFailed] = useState(false)

  // eslint-disable-next-line @next/next/no-img-element -- Display approved public artwork at its original URL.
  return <img className="athlete" src={!failed && source ? source : fallback} alt="" draggable={false}
    onError={() => setFailed(true)} />
}

function StarName({ name }: { name: string }) {
  const lastLine = useRef<HTMLElement>(null)
  const parts = name.trim().split(/\s+/)
  const first = parts.length > 1 ? parts.shift() : undefined

  useEffect(() => {
    const line = lastLine.current
    if (!line) return
    let active = true
    function fitName() {
      if (!active || !line?.clientWidth) return
      line.style.fontSize = ''
      let size = Math.ceil(parseFloat(window.getComputedStyle(line).fontSize))
      while (line.scrollWidth > line.clientWidth && size > 19) {
        size -= 1
        line.style.fontSize = `${size}px`
      }
    }
    fitName()
    void document.fonts?.ready.then(fitName)
    window.addEventListener('resize', fitName)
    return () => {
      active = false
      window.removeEventListener('resize', fitName)
    }
  }, [name])

  return <h3 className="name">{first && <><i>{first}</i>{' '}</>}<b ref={lastLine}>{parts.join(' ')}</b></h3>
}

export function MobileStars({ data, open }: Props) {
  const weeks = data.weeks.flatMap((week, index) => week.articleId && week.stars.length ? [{ week, index }] : [])
  const [selection, setSelection] = useState({ season: data.season.id, position: 0 })
  const position = selection.season === data.season.id ? slideIndex(selection.position, 0, weeks.length) : 0
  const selected = weeks[position]
  const players = new Map(data.players.map(player => [player.id, player]))
  const [first, ...others] = selected?.week.stars.slice(0, 3) ?? []
  const firstClub = first && publishedClub(first, players.get(first.id))
  const date = selected && new Date(selected.week.day + 'T12:00:00Z')
  const dateLabel = date && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: data.zone }).format(date)
    : selected?.week.label

  function move(step: number) {
    setSelection(current => ({
      season: data.season.id,
      position: slideIndex(current.season === data.season.id ? current.position : 0, step, weeks.length),
    }))
  }

  const swipe = useSwipe(move)
  const openStars: MobileOpen = (view, trigger) => open(view, trigger, selected?.index)

  return <section id="stars">
    <Head title="Three stars" view="stars" open={openStars}>
      {selected && <div className="week">
        <button type="button" className="back" aria-label="Previous published week" disabled={weeks.length < 2}
          onClick={() => move(1)}><Icon name="arrow" /></button>
        <time dateTime={selected.week.day} aria-live="polite" title={selected.week.label}>{dateLabel}</time>
        <button type="button" aria-label="Next published week" disabled={weeks.length < 2}
          onClick={() => move(-1)}><Icon name="arrow" /></button>
      </div>}
    </Head>
    {first ? <div className="slab">
      <div className="topstar" {...swipe}>
        <div className="starcopy">
          <div className="tag"><Medal rank={1} /> First star</div>
          <StarName name={first.name} />
          <div className="club">{firstClub && <Crest club={firstClub} />}{first.team}</div>
          <div className="performance">
            <div><b>{first.g}</b><small>Goals</small></div>
            <div><b>{first.a}</b><small>Assists</small></div>
            <div><b>{first.pts}</b><small>Points</small></div>
          </div>
        </div>
        <StarArtwork key={JSON.stringify([first.id, first.artwork])} star={first} />
      </div>
      <div className="picks">{others.map((star, index) => {
        const player = players.get(star.id)
        const club = publishedClub(star, player)
        return <div className="mini" key={star.id}>
          <Medal rank={index + 2} />
          <Avatar player={{ id: star.id, name: star.name, avatar: player?.avatar, teams: club ? [club] : [] }} />
          <b>{star.name}</b><small>{star.g} G · {star.a} A</small><strong aria-label={`${star.pts} points`}>{star.pts}</strong>
        </div>
      })}</div>
    </div> : <p className="direction" role="status">
      {data.unavailable.includes('weeks') || data.unavailable.includes('stars') ? 'Three Stars unavailable' : 'No published selections'}
    </p>}
  </section>
}

export function MobileStandings({ data, open }: Props) {
  return <section id="table">
    <Head title="Standings" view="standings" open={open}><span className="period">{data.season.name}</span></Head>
    {data.standings.length ? <div className="slab race" role="table" aria-label={`${data.season.name} standings`}>
      <div className="statline" role="row">
        {['TEAM', 'GP', 'W', 'L', 'T', 'PTS'].map(label => <span role="columnheader" key={label}>{label}</span>)}
      </div>
      {data.standings.map(row => <div className="statline" role="row" key={row.team.id}>
        <div role="cell"><Crest club={row.team} /></div>
        <span role="cell">{row.gp}</span><span role="cell">{row.w}</span>
        <span role="cell">{row.l}</span><span role="cell">{row.t}</span><strong role="cell">{row.pts}</strong>
      </div>)}
    </div> : <p className="direction" role="status">{data.unavailable.includes('standings') ? 'Standings unavailable' : 'No standings yet'}</p>}
  </section>
}

function leadingPlayers(players: Player[], metric: Metric) {
  const rows = players.flatMap(player => {
    const goalie = metric === 'gaa'
    const played = goalie ? player.ggp : player.gp
    const value = player[metric]
    return player[goalie ? 'goalie' : 'skater'] && played !== null && Number.isFinite(played) && played > 0
      && value !== null && Number.isFinite(value) && value >= 0 ? [{ player, value }] : []
  }).sort((left, right) => (metric === 'gaa' ? left.value - right.value : right.value - left.value)
    || left.player.name.localeCompare(right.player.name) || left.player.id.localeCompare(right.player.id))

  let rank = 0
  return rows.filter((row, index) => index < 5 || row.value === rows[4]?.value).map((row, index) => {
    if (row.value !== rows[index - 1]?.value) rank = index + 1
    return { ...row, rank }
  })
}

function StatTrack({ player, metric, value, peak }: {
  player: Player; metric: Exclude<Metric, 'gaa'>; value: number; peak: number
}) {
  const parts = raceParts(player)
  const goals = metric === 'g' ? value : metric === 'a' ? 0 : parts?.goals
  const assists = metric === 'a' ? value : metric === 'g' ? 0 : parts?.assists
  if (goals === undefined || assists === undefined || goals + assists !== value) {
    return <small aria-label="Points breakdown unavailable" title="Points breakdown unavailable">—</small>
  }

  const label = metric === 'g' ? `${goals} goals` : metric === 'a' ? `${assists} assists` : `${goals} goals, ${assists} assists`
  return <div className="track" role="img" aria-label={label}>
    <i style={{ width: `${peak ? 100 * goals / peak : 0}%` }} />
    <i style={{ width: `${peak ? 100 * assists / peak : 0}%` }} />
  </div>
}

export function MobileLeaders({ data, open }: Props) {
  const [metric, setMetric] = useState<Metric>('pts')
  const rows = leadingPlayers(data.players, metric)
  const peak = rows[0]?.value ?? 0
  const openStats: MobileOpen = (view, trigger) => open(view, trigger, metrics.findIndex(([key]) => key === metric))

  return <section id="leaders">
    <Head title="League leaders" view="stats" open={openStats}><span className="period">{data.season.name}</span></Head>
    <div className="chips" role="group" aria-label="Leader metric">
      {metrics.map(([key, name]) => <button type="button" key={key} aria-pressed={key === metric}
        onClick={() => setMetric(key)}>{name}{key === metric && <Icon name="tick" />}</button>)}
    </div>
    <div className="bars">
      {rows.map(({ player, value, rank }) => <div className="row" key={player.id}>
        <em aria-label={`Rank ${rank}`}>{rank}</em>
        <Avatar player={{ ...player, teams: player.teams.length === 1 ? player.teams : [] }} />
        <div className="person">
          <div className="player">{player.name}</div>
          {metric !== 'gaa' && <StatTrack player={player} metric={metric} value={value} peak={peak} />}
        </div>
        <strong>{metric === 'gaa' ? value.toFixed(2) : value}</strong>
      </div>)}
      {!rows.length && <p className="direction" role="status">
        {data.unavailable.includes('players') ? 'Player stats unavailable' : metric === 'gaa' ? 'No measured goalie averages yet' : 'No player stats yet'}
      </p>}
      {rows.length > 0 && metric === 'pts' && <div className="key"><span>Goals</span><span>Assists</span></div>}
      {metric === 'gaa' && <p className="direction">When individual records are missing, a lone goalie’s totals may be estimated from team results.</p>}
    </div>
  </section>
}
