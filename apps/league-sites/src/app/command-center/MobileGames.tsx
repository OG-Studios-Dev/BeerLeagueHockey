'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { nextGame } from './dashboard-model'
import { Crest, Head, useSwipe, type MobileOpen } from './mobile-ui'
import { scheduleGroups } from './sports-model'
import type { Board, Game } from './types'

function useScheduleClock(games: Game[]) {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    function refresh() {
      clearTimeout(timer)
      const time = Date.now()
      setNow(time)
      const next = nextGame(games, time)
      if (next) {
        timer = setTimeout(refresh, Math.min(Date.parse(next.at) - time + 1, 60_000))
      }
    }

    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [games])
  return now
}

function tint(color: string | null) {
  return color && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color) ? color : '#33465c'
}

function GameNight({ games, zone, open }: { games: Game[]; zone: string; open: MobileOpen }) {
  const [selected, setSelected] = useState<string>()
  const selectedIndex = games.findIndex(game => game.id === selected)
  const firstLive = games.findIndex(game => game.status === 'live')
  const index = selectedIndex < 0 ? Math.max(0, firstLive) : selectedIndex
  const swipe = useSwipe(step => {
    const next = games[index + step]
    if (next) setSelected(next.id)
  })
  const game = games[index]
  const at = new Date(game.at)
  const shortDate = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, weekday: 'short', month: 'short', day: 'numeric',
  }).format(at)
  const fullDate = new Intl.DateTimeFormat('en-US', { timeZone: zone, dateStyle: 'full' }).format(at)
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' })
  const zonedClock = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  })
  const venue = game.venue?.replace(' - ', ' · ') || 'Venue TBD'
  const live = game.status === 'live'
  const hasScore = live && game.awayScore !== null && game.homeScore !== null
  const matchup = `${game.away.name} at ${game.home.name}`
  const liveScore = hasScore ? `. Score: ${game.away.name} ${game.awayScore}, ${game.home.name} ${game.homeScore}` : ''

  return <>
    <button type="button" className="match" aria-haspopup="dialog"
      aria-label={`${live ? 'Live. ' : ''}${matchup}${liveScore}. ${fullDate}. ${venue}. ${zonedClock.format(at)}. Open full schedule`}
      onClick={event => open('upcoming', event.currentTarget)} {...swipe}>
      <div className="facts">
        <span>{shortDate}</span>
        <span>{venue}</span>
        <span>{live && <>Live<br /></>}<time dateTime={game.at}>{clock.format(at)}</time></span>
      </div>
      <div className="scene">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="arena" src="/command-center/ice-base.webp" alt="" draggable={false} />
        <i className="tint-left" aria-hidden="true" style={{ backgroundColor: tint(game.away.color) }} />
        <i className="tint-right" aria-hidden="true" style={{ backgroundColor: tint(game.home.color) }} />
        <div className="logos" aria-hidden="true"><Crest club={game.away} /><Crest club={game.home} /></div>
        <span className="versus" aria-hidden="true">{hasScore ? `${game.awayScore} – ${game.homeScore}` : 'VS'}</span>
      </div>
    </button>
    {games.length > 1 && <div className="pager" role="group" aria-label="Games this night">
      {games.map((item, position) => <button type="button" key={item.id} aria-pressed={position === index}
        aria-label={`Game ${position + 1} of ${games.length}. ${item.away.name} at ${item.home.name}, ${clock.format(new Date(item.at))}`}
        onClick={() => setSelected(item.id)} />)}
    </div>}
  </>
}

export function MobileGames({ data, open }: { data: Board; open: MobileOpen }) {
  const now = useScheduleClock(data.games)
  const nights = useMemo(() => now === null ? [] : scheduleGroups(data.games, 'upcoming', '', data.zone, now),
    [data.games, data.zone, now])
  if (now === null) return null

  const liveNight = nights.find(night => night.games.some(game => game.status === 'live'))
  const night = liveNight ?? nights[0]
  const unavailable = data.unavailable.includes('games')
  const hasResults = data.games.some(game => game.status === 'final')
  if (!night && !unavailable && hasResults && data.games.every(game => game.status === 'final')) return null

  const opening = data.games.every(game => game.status === 'scheduled' && Date.parse(game.at) >= now)
  const title = liveNight ? 'Live games' : night && opening ? 'Opening night' : 'Next game night'

  return <section id="games">
    <Head title={title} view="upcoming" open={open} />
    {night ? <GameNight key={`${data.season.id}:${night.key}`} games={night.games} zone={data.zone} open={open} />
      : <div className="slab">
        <p className="cc-empty">{unavailable ? 'Schedule unavailable' : hasResults ? 'No more upcoming games' : 'No upcoming games'}</p>
        {hasResults && <button type="button" aria-haspopup="dialog" onClick={event => open('schedule', event.currentTarget)}>View results</button>}
      </div>}
  </section>
}
