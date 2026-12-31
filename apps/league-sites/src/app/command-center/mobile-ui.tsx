/* eslint-disable @next/next/no-img-element -- small public league graphics and transparent overlays */
import React, { useRef, useState } from 'react'
import type { Club, Player, View } from './types'

export type MobileOpen = (view: View, trigger: HTMLButtonElement, index?: number) => void

export function Head({ title, view, open, children }: {
  title: string; view: View; open: MobileOpen; children?: React.ReactNode
}) {
  return <div className="head">
    <h2><span>{title}</span></h2>
    {children}
    <button type="button" className="more" aria-haspopup="dialog"
      aria-label={`Expand ${view === 'upcoming' ? 'schedule' : title}`}
      onClick={event => open(view, event.currentTarget)}>
      <img src="/command-center/ice-chev.webp" alt="" />
    </button>
  </div>
}

const paths = {
  games: 'M4 5h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V6q0-1 1-1M7 3v4m10-4v4M3 10h18M7 14h1m3 0h1m3 0h1M7 17h1m3 0h1',
  table: 'M7 3h10v5c0 8-10 8-10 0zM7 5H3v2c0 3 2 5 5 5m9-7h4v2c0 3-2 5-5 5m-4 2v3m-4 4h8M9 21l1-3h4l1 3',
  leaders: 'M3 20V10h3v10zM10.5 20V3h3v17zM18 20v-7h3v7z',
  more: 'M4 12h.1M12 12h.1M20 12h.1',
  close: 'm6 6 12 12M6 18 18 6',
  arrow: 'm8 5 7 7-7 7',
  down: 'm5 9 7 7 7-7',
  tick: 'm5 12 4 4L19 5',
  read: 'M4 12h15m-6-6 6 6-6 6',
  pic: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2m-2 12 6-6 10 10M14 15l3-3 4 4',
}

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeLinecap="round" strokeLinejoin="round" strokeWidth={name === 'more' ? 3.8 : name === 'tick' ? 3 : 1.8}
    className={name === 'tick' ? 'tick' : undefined}>
    <path d={paths[name]} />
  </svg>
}

export function Medal({ rank }: { rank: number }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24">
    <path fill={['', '#ffda8a', '#c9ddf2', '#e4a07e'][rank]} d="M12 0l3.6 7.4L24 8.8l-6 6 1.4 8.4-7.4-4-7.4 4L6 14.8l-6-6 8.4-1.4z" />
    <path d="M12 0v12L0 8.8l8.4-1.4zM12 12l12-3.2-6 6 1.4 8.4zM12 12v7.2l-7.4 4z" fill="#fff" opacity=".35" />
    {rank !== 1 && <text textAnchor="middle" fontFamily="Inter" fontWeight="900" fontSize="12" x="12" y="16.7" fill="#111932">{rank}</text>}
  </svg>
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()
}

export function Crest({ club }: { club: Club }) {
  const [failed, setFailed] = useState<string | null>(null)
  return club.logo && club.logo !== failed
    ? <img src={club.logo} alt={club.name} draggable={false} onError={() => setFailed(club.logo)} />
    : <span className="crest-fallback" role="img" aria-label={club.name}>{initials(club.name)}</span>
}

export function Avatar({ player }: { player: Pick<Player, 'id' | 'name'> & Partial<Pick<Player, 'avatar' | 'teams'>> }) {
  const [failed, setFailed] = useState<string | null>(null)
  const [failedBadge, setFailedBadge] = useState<string | null>(null)
  const club = player.teams?.[0]
  return <span className="avatar" aria-hidden="true">
    {player.avatar && failed !== player.avatar
      ? <img src={player.avatar} alt="" className="face" onError={() => setFailed(player.avatar ?? null)} />
      : initials(player.name)}
    {club?.logo && failedBadge !== club.logo &&
      <img src={club.logo} className="badge" alt="" onError={() => setFailedBadge(club.logo)} />}
  </span>
}

/** Leave vertical scrolling and pinch zoom to the browser. Suppress only the click following a swipe. */
export function useSwipe(step: (n: number) => void) {
  const start = useRef<{ x: number; y: number } | null>(null)
  const suppressUntil = useRef(0)
  return {
    onTouchStart(event: React.TouchEvent<HTMLElement>) {
      const touch = event.touches[0]
      start.current = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null
      suppressUntil.current = 0
    },
    onTouchCancel() { start.current = null },
    onTouchEnd(event: React.TouchEvent<HTMLElement>) {
      const origin = start.current
      start.current = null
      const touch = event.changedTouches[0]
      if (!origin || !touch || event.touches.length) return
      const dx = touch.clientX - origin.x, dy = touch.clientY - origin.y
      if (Math.abs(dx) < 38 || Math.abs(dx) < Math.abs(dy) * 1.3) return
      suppressUntil.current = performance.now() + 300
      step(dx < 0 ? 1 : -1)
    },
    onClickCapture(event: React.MouseEvent<HTMLElement>) {
      if (event.detail && performance.now() < suppressUntil.current) {
        event.preventDefault()
        event.stopPropagation()
        suppressUntil.current = 0
      }
    },
  }
}
