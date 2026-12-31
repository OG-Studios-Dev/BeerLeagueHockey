'use client'

/* eslint-disable @next/next/no-img-element -- The league mark is local dashboard artwork. */
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { MediaPanels } from './MediaPanels'
import { MobileGames } from './MobileGames'
import { MobileDigest, MobilePhotos } from './MobileMedia'
import { MobileLeaders, MobileStandings, MobileStars } from './MobileRankings'
import { Icon, type MobileOpen } from './mobile-ui'
import { SportsPanels } from './SportsPanels'
import type { Board, View } from './types'

const mark = '/command-center/mark.webp'
const titles: Record<View | 'more', string> = {
  upcoming: 'Schedule',
  schedule: 'Final Scores',
  stars: 'Three Stars',
  standings: 'Standings',
  stats: 'League Leaders',
  news: 'News',
  photos: 'League Photos',
  more: 'More',
}

const jumps = [
  ['stars', 'stars'], ['table', 'standings'], ['leaders', 'stats'],
  ['scores', 'schedule'], ['news', 'news'], ['photos', 'photos'],
] as const
type Tab = 'home' | 'table' | 'leaders'
type Jump = 'home' | typeof jumps[number][0]
type Source = 'selected' | 'recap'
type Panel = { view: View; index: number; source: Source; seasonId: string } | { view: 'more' }

function scheduledOpening(games: Board['games']) {
  let opening = Infinity
  for (const game of games) {
    const start = Date.parse(game.at)
    if (game.status !== 'scheduled' || game.homeScore !== null || game.awayScore !== null || !Number.isFinite(start)) {
      return
    }
    opening = Math.min(opening, start)
  }
  return Number.isFinite(opening) ? opening : undefined
}

export function MobileDashboard({ data, recap }: { data: Board; recap?: Board }) {
  const wrap = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const dismiss = useRef<HTMLButtonElement>(null)
  const schedule = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const pendingJump = useRef<Jump | null>(null)
  const dialogId = useId()
  const headingId = useId()
  const [panel, setPanel] = useState<Panel | null>(null)
  const [tab, setTab] = useState<Tab>('home')
  const [checkedAt, setCheckedAt] = useState(Date.now)
  const opening = recap ? scheduledOpening(data.games) : undefined
  const deadline = opening !== undefined && checkedAt < opening ? opening : undefined
  const activeRecap = deadline === undefined ? undefined : recap
  const previewData = activeRecap ?? data
  const panelBoard = panel && panel.view !== 'more' && (panel.source === 'recap' ? activeRecap : data)
  const panelData = panel && panel.view !== 'more' && panelBoard && panelBoard.season.id === panel.seasonId
    ? panelBoard : undefined

  useLayoutEffect(() => {
    const expiresAt = deadline
    if (expiresAt === undefined) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      clearTimeout(timer)
      const now = Date.now()
      if (now >= expiresAt) setCheckedAt(now)
      else timer = setTimeout(refresh, Math.min(expiresAt - now, 2_147_483_647))
    }

    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [deadline])

  useEffect(() => {
    function syncTab() {
      const marker = Math.min(140, window.innerHeight / 3)
      const visible = (['table', 'leaders'] as const).find(id => {
        const bounds = wrap.current?.querySelector('#' + id)?.getBoundingClientRect()
        return bounds && bounds.top <= marker && bounds.bottom > marker
      })
      setTab(visible ?? 'home')
    }
    syncTab()
    window.addEventListener('scroll', syncTab, { passive: true })
    window.addEventListener('resize', syncTab)
    return () => {
      window.removeEventListener('scroll', syncTab)
      window.removeEventListener('resize', syncTab)
    }
  }, [])

  useLayoutEffect(() => {
    const element = dialog.current
    if (!panel || !element) return
    if (panel.view !== 'more' && !panelData) {
      if (element.open) element.close()
      else {
        opener.current = null
        // A request invalidated before showModal has no native close event.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setPanel(null)
      }
      return
    }
    if (element.open) return
    if (panel.view !== 'more' && panel.source === 'recap' && deadline !== undefined) {
      const now = Date.now()
      if (now >= deadline) {
        setCheckedAt(now)
        return
      }
    }
    opener.current?.focus({ preventScroll: true })
    element.showModal()
    dismiss.current?.focus({ preventScroll: true })
  }, [panel, panelData, deadline])

  const present = (next: Panel, trigger: HTMLButtonElement) => {
    if (panel) return
    opener.current = trigger
    setPanel(next)
  }
  const openFrom = (source: Source): MobileOpen => (view, trigger, index = 0) => {
    if (source === 'recap' && deadline !== undefined) {
      const now = Date.now()
      if (now >= deadline) {
        setCheckedAt(now)
        return
      }
    }
    present({ view, index, source, seasonId: (source === 'recap' ? previewData : data).season.id }, trigger)
  }
  const openSelected = openFrom('selected')
  const openPreview = openFrom(activeRecap ? 'recap' : 'selected')
  const jump = (id: Jump) => {
    setTab(id === 'table' || id === 'leaders' ? id : 'home')
    if (id === 'home') window.scrollTo({ top: 0, behavior: 'instant' })
    else wrap.current?.querySelector('#' + id)?.scrollIntoView?.({ block: 'start', behavior: 'instant' })
  }
  const close = () => dialog.current?.close()
  const closeAndJump = (id: Jump) => {
    pendingJump.current = id
    close()
  }
  const handleClose = () => {
    setPanel(null)
    const trigger = opener.current
    const restoreFocus = trigger?.isConnected ? trigger : schedule.current
    restoreFocus?.focus({ preventScroll: true })
    opener.current = null
    const target = pendingJump.current
    pendingJump.current = null
    if (target) jump(target)
  }

  const isMedia = panel?.view === 'stars' || panel?.view === 'news' || panel?.view === 'photos'

  return <div className="hlcc hl-mobile">
    <div className="wrap" ref={wrap}>
      <header>
        <a className="identity" href="/" aria-label="Hockey Life public site">
          <img src={mark} alt="" /><strong>HOCKEY<span> LIFE</span></strong>
        </a>
        <div className="season">
          <Icon name="games" /><span aria-hidden="true">{data.season.name}</span><Icon name="down" />
          <select aria-label="Season" value={data.season.id} onChange={event => {
            const url = new URL(window.location.href)
            url.searchParams.set('season', event.currentTarget.value)
            window.location.assign(url.href)
          }}>
            {data.seasons.map(season => <option value={season.id} key={season.id}>{season.name}</option>)}
          </select>
        </div>
      </header>
      <main aria-label="Hockey Life Command Center">
        <MobileGames data={data} open={openSelected} />
        {activeRecap && <div className="recap"><span>{activeRecap.season.name} recap</span></div>}
        <MobileStars data={previewData} open={openPreview} />
        <MobileStandings data={previewData} open={openPreview} />
        <MobileLeaders data={previewData} open={openPreview} />
        <MobileDigest data={previewData} open={openPreview} />
        <MobilePhotos data={data} open={openSelected} />
      </main>
      <nav className="dock" aria-label="League navigation">
        <button type="button" className="table" aria-pressed={tab === 'table'} onClick={() => jump('table')}>
          <Icon name="table" />Standings
        </button>
        <button type="button" className="games" ref={schedule} aria-haspopup="dialog" aria-controls={dialogId}
          onClick={event => openSelected('upcoming', event.currentTarget)}>
          <Icon name="games" />Schedule
        </button>
        <button type="button" className="home" aria-label="Home" aria-pressed={tab === 'home'} onClick={() => jump('home')}>
          <span className="medallion"><img src={mark} alt="" /></span>
        </button>
        <button type="button" className="leaders" aria-pressed={tab === 'leaders'} onClick={() => jump('leaders')}>
          <Icon name="leaders" />Stats
        </button>
        <button type="button" className="more" aria-haspopup="dialog" aria-controls={dialogId}
          aria-expanded={panel?.view === 'more'} onClick={event => present({ view: 'more' }, event.currentTarget)}>
          <Icon name="more" />More
        </button>
      </nav>
    </div>
    <dialog ref={dialog} id={dialogId} className="cc-dialog" aria-labelledby={headingId} aria-describedby="context"
      onCancel={event => { event.preventDefault(); close() }}
      onClose={handleClose}
      onClick={event => {
        if (event.target !== event.currentTarget) return
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close()
      }}>
      <div className="handle" aria-hidden="true" />
      <header className="cc-modal-head sheethead">
        <div>
          <div id="context">{panel && (panel.view === 'more' ? 'Hockey Life' : panelData?.season.name)}</div>
          <h2 id={headingId} className="cc-stencil"><span>{panel && titles[panel.view]}</span></h2>
        </div>
        <button type="button" className="cc-dismiss close" ref={dismiss} onClick={close} aria-label="Close dialog">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </header>
      <div className="cc-body" id="pane">
        {panel?.view === 'more' && <div className="jumplist">
          {jumps.map(([id, view]) => <button type="button" className="jump" key={id} onClick={() => closeAndJump(id)}>
            {titles[view]}<Icon name="arrow" />
          </button>)}
          <div className="cc-league-links">
            <a href="/?classic=1">Classic site &amp; login <small>Registration when open</small></a>
            <a href="/hockey-life/teams">Teams</a>
            <a href="/hockey-life/me">My account</a>
            <a href="/hockey-life/captain">Captain</a>
          </div>
        </div>}
        {panel && panel.view !== 'more' && panelData && (isMedia
          ? <MediaPanels data={panelData} view={panel.view} index={panel.index} />
          : <SportsPanels data={panelData} view={panel.view} index={panel.index} />)}
      </div>
    </dialog>
  </div>
}
