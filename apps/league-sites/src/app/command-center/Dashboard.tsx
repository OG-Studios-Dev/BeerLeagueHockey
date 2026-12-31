'use client'

/* eslint-disable @next/next/no-img-element -- Public league images and local dashboard artwork are rendered without an optimizer. */
import React, { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Board, Club, Star, View } from './types'
import { initialWeek, latestFinals, nextGame, rankLeaders } from './dashboard-model'
import { MediaPanels } from './MediaPanels'
import { SportsPanels } from './SportsPanels'
import { MobileDashboard } from './MobileDashboard'

const mobileQuery = '(max-width: 767px), (orientation: landscape) and (max-height: 510px) and (max-width: 960px)'

function mobileMedia() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(mobileQuery) : undefined
}

function subscribeMobile(onChange: () => void) {
  const media = mobileMedia()
  if (media?.addEventListener) {
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }
  if (media?.addListener) {
    media.addListener(onChange)
    return () => media.removeListener(onChange)
  }
  if (typeof window === 'undefined') return () => {}
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

const getMobile = () => mobileMedia()?.matches ?? false
const getServerMobile = () => false

export function Dashboard({ data, recap }: { data: Board; recap?: Board }) {
  const mobile = useSyncExternalStore(subscribeMobile, getMobile, getServerMobile)
  return mobile ? <MobileDashboard data={data} recap={recap} /> : <DesktopDashboard data={data} />
}

const art = '/command-center/'
const titles: Record<View, string> = {
  upcoming: 'Next Game', schedule: 'Schedule', standings: 'Standings',
  stats: 'League Leaders', stars: 'Three Stars', news: 'News', photos: 'League Photos',
}
const nav: [View, string][] = [
  ['schedule', 'Schedule'], ['standings', 'Standings'], ['stats', 'Stats'],
  ['stars', '3 Stars'], ['news', 'News'], ['photos', 'Photos'],
]
const fallSeasonId = '145ac7ee-99fb-4a50-a0b5-37f24e9991f3'
type Open = (view: View, trigger: HTMLButtonElement, index?: number) => void
type Selection = { index: number; setIndex: (index: number) => void }

function publicImage(src: string | null | undefined): string | undefined {
  if (!src) return undefined
  try {
    const url = new URL(src)
    if (url.protocol !== 'https:' || url.username || url.password || /\/storage\/v1\/(?:object|render\/image)\/(?!public\/)/i.test(url.pathname)) return undefined
    if (Array.from(url.searchParams.keys()).some(key => /token|signature|credential|policy|^sig$/i.test(key))) return undefined
    return src
  } catch {
    return undefined
  }
}

function Crest({ club }: { club: Club }) {
  const logo = publicImage(club.logo)
  return logo ? <img className="cc-crest" src={logo} alt={club.name} /> :
    <span className="cc-crest cc-initials" aria-label={club.name} title={club.name}>{initials(club.name)}</span>
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()
}

function Icon({ name }: { name: 'left' | 'right' | 'down' | 'arrow' | 'calendar' | 'close' | 'photo' | 'menu' }) {
  const paths = {
    left: 'm15 5-7 7 7 7', right: 'm9 5 7 7-7 7', arrow: 'M3 12h17m-7-7 7 7-7 7',
    calendar: 'M3 9h18M7 2v5m10-5v5M7 14h2m5 0h2', close: 'm6 6 12 12M18 6 6 18',
    photo: 'm3 18 6-6 4 4 3-3 5 5M10 8h.01', menu: 'M4 6h16M4 12h16M4 18h16', down: 'm5 9 7 7 7-7',
  }
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    {(name === 'calendar' || name === 'photo') && <rect x="3" y={name === 'calendar' ? '4' : '3'} width="18" height={name === 'calendar' ? '17' : '18'} rx="3" />}
    <path d={paths[name]} />
  </svg>
}

function LeagueMenu() {
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const firstLink = useRef<HTMLAnchorElement>(null)
  const dialogId = useId()
  const headingId = useId()
  const [expanded, setExpanded] = useState(false)
  const close = () => dialog.current?.close()

  return <>
    <button type="button" ref={trigger} className="cc-league-trigger" aria-label="League menu"
      aria-haspopup="dialog" aria-expanded={expanded} aria-controls={dialogId} onClick={() => {
        dialog.current?.showModal()
        setExpanded(true)
        firstLink.current?.focus()
      }}>
      <Icon name="menu" />
    </button>
    <dialog ref={dialog} id={dialogId} className="cc-dialog cc-league-dialog" aria-labelledby={headingId}
      onCancel={event => { event.preventDefault(); close() }}
      onClose={() => { setExpanded(false); trigger.current?.focus() }}
      onClick={event => {
        if (event.target !== event.currentTarget) return
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close()
      }}>
      <header className="cc-league-heading">
        <h2 id={headingId}>League</h2>
        <button type="button" className="cc-dismiss" onClick={close} aria-label="Close League menu"><Icon name="close" /></button>
      </header>
      <div className="cc-league-links">
        <a ref={firstLink} href="/?classic=1">Classic site &amp; login <small>Registration when open</small></a>
        <a href="/hockey-life/teams">Teams</a>
        <a href="/hockey-life/me">My account</a>
        <a href="/hockey-life/captain">Captain</a>
      </div>
    </dialog>
  </>
}

function Expand({ label, onClick }: { label: string; onClick: React.MouseEventHandler<HTMLButtonElement> }) {
  return <button type="button" className="cc-expand" aria-label={label} aria-haspopup="dialog" onClick={onClick}><img src={art + 'forward.webp'} alt="" /></button>
}

function Head({ view, open, index, children }: { view: View; open: Open; index?: number; children?: React.ReactNode }) {
  return <header className="cc-head">
    <h2 className="cc-stencil">{titles[view]}</h2>
    {children}
    <Expand label={`Expand ${titles[view].toLowerCase()}`} onClick={event => open(view, event.currentTarget, index)} />
  </header>
}

function dateText(date: string, zone: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('en-US', { timeZone: zone, ...options }).format(new Date(date))
}

function StarFigure({ star }: { star: Star }) {
  const fallback = art + (star.goalie ? 'goalie.png' : 'neutral.png')
  return <img className="cc-figure" src={publicImage(star.artwork) ?? fallback} alt="" onError={event => {
    if (event.currentTarget.getAttribute('src') !== fallback) event.currentTarget.src = fallback
  }} />
}

function Award({ place }: { place: number }) {
  return <svg className={`cc-medal cc-medal-${place}`} viewBox="0 0 32 32" aria-hidden="true">
    <path d="m16 2 4.2 9 9.8 1.2-7.2 7 1.9 10-8.7-4.8-8.7 4.8 1.9-10L2 12.2l9.8-1.2z" fill="currentColor" stroke="white" strokeOpacity=".44" />
    {place !== 1 && <text x="16" y="20.5" textAnchor="middle" fontSize="13" fontWeight="800" fill="#152234">{place}</text>}
  </svg>
}

function Stars({ data, open, index, setIndex }: { data: Board; open: Open } & Selection) {
  const week = data.weeks[index]
  const [first, ...others] = week?.stars.slice(0, 3) ?? []
  const words = first?.name.trim().split(/\s+/) ?? []
  const last = words.pop()
  const clubs = first && data.players.find(player => player.id === first.id)?.teams
  const firstClub = clubs && clubs.length === 1 ? clubs[0] : undefined
  return <section className="panel cc-stars">
    <Head view="stars" open={open} index={index}>
      {data.weeks.length > 0 && <div className="cc-dates">
        <button type="button" aria-label="Newer selections" disabled={index === 0} onClick={() => setIndex(index - 1)}><Icon name="left" /></button>
        <span aria-live="polite">{week.label}<span className="cc-date-text"> · {dateText(week.day + 'T12:00:00Z', data.zone, { month: 'short', day: 'numeric' })}</span></span>
        <button type="button" aria-label="Older selections" disabled={index + 1 >= data.weeks.length} onClick={() => setIndex(index + 1)}><Icon name="right" /></button>
      </div>}
    </Head>
    {first ? <>
      <div className="cc-primary">
        <div className="cc-details">
          <div className="cc-first-label"><Award place={1} /> First star</div>
          <div className="cc-nameplate"><span>{words.join(' ')}</span><strong>{last}</strong></div>
          <div className="cc-clubname">{firstClub && <Crest club={firstClub} />}{first.team}</div>
          <div className="cc-totals">
            <span><b>{first.g}</b><small>Goals</small></span>
            <span><b>{first.a}</b><small>Assists</small></span>
            <span><b>{first.pts}</b><small>Points</small></span>
          </div>
        </div>
        <StarFigure key={first.id} star={first} />
      </div>
      {others.length > 0 && <div className="cc-others">{others.map((star, i) => <div className="cc-secondary" key={star.id}>
        <div className="cc-small-figure"><StarFigure star={star} /><Award place={i + 2} /></div>
        <div className="cc-who"><strong>{star.name}</strong><span>{star.g} G · {star.a} A · <b>{star.pts} PTS</b></span></div>
      </div>)}</div>}
    </> : <p className="cc-empty" role="status">{data.unavailable.includes('weeks') || data.unavailable.includes('stars') ? 'Three Stars unavailable' : 'No published selections'}</p>}
  </section>
}

function Standings({ data, open }: { data: Board; open: Open }) {
  const standings = data.standings.slice(0, 4)
  return <section className="panel cc-stand">
    <Head view="standings" open={open} />
    {standings.length ? <>
      <div className="cc-compact" role="table" aria-label={`${data.season.name} standings`}>
        <div className="cc-table-row cc-table-label" role="row">{['#', 'Team', 'GP', 'W', 'L', 'T', 'PTS'].map(label => <span key={label} role="columnheader">{label}</span>)}</div>
        {standings.map(row => <div className="cc-table-row" role="row" key={row.team.id}>
          <span role="cell">{row.rank}</span><span role="cell"><Crest club={row.team} /></span>
          {[row.gp, row.w, row.l, row.t, row.pts].map((value, index) => <span role="cell" key={index}>{value}</span>)}
        </div>)}
      </div>
      <div className="cc-glance">{standings.map(row => <Crest key={row.team.id} club={row.team} />)}</div>
    </> : <p className="cc-empty">{data.unavailable.includes('standings') ? 'Standings unavailable' : 'No standings yet'}</p>}
  </section>
}

function Leaders({ data, open }: { data: Board; open: Open }) {
  const leaders = rankLeaders(data.players)
  const max = Math.max(1, leaders[0]?.points ?? 0)
  return <section className="panel cc-leaders">
    <Head view="stats" open={open} />
    {leaders.length ? <>
      <div className="cc-key"><span>Goals</span><span>Assists</span><b>PTS</b></div>
      <ol className="cc-board" aria-label="Points leaders">
        {leaders.slice(0, 12).map(({ player, rank, points }) => {
          const avatar = publicImage(player.avatar)
          const club = player.teams[0]
          return <li className="cc-leader" key={player.id}>
            <span className="cc-leader-rank">{rank}</span>
            <span className="cc-avatar">{avatar ? <img src={avatar} alt="" /> : initials(player.name)}
              {club && <span className="cc-badge"><Crest club={club} /></span>}
            </span>
            <span className="cc-breakdown"><strong>{player.name}</strong>
              {player.g !== null && player.a !== null ?
                <span className="cc-track" role="img" aria-label={`${player.g} goals, ${player.a} assists`} title={`${player.g} goals · ${player.a} assists`}>
                  <span style={{ width: `${100 * player.g / max}%` }} /><span style={{ width: `${100 * player.a / max}%` }} />
                </span> : <span className="cc-track" role="img" aria-label="Goals and assists breakdown unavailable" />}
            </span>
            <b className="cc-points">{points}</b>
          </li>
        })}
      </ol>
      <div className="cc-glance"><span>{leaders[0].player.name}</span><b>{leaders[0].points} pts</b></div>
    </> : <p className="cc-empty">{data.unavailable.includes('players') ? 'Player stats unavailable' : 'No player stats yet'}</p>}
  </section>
}

function Photos({ data, open, index, setIndex }: { data: Board; open: Open } & Selection) {
  const photo = data.photos[index]
  const image = publicImage(photo?.url)
  return <section className="panel cc-photos">
    <Head view="photos" open={open} index={index} />
    {image ? <>
      <button type="button" className="cc-hero-pic" aria-label="Open selected photo" aria-haspopup="dialog" onClick={event => open('photos', event.currentTarget, index)}>
        <img src={image} alt={photo.alt} /><span className="cc-count"><Icon name="photo" /> {index + 1} / {data.photos.length}</span>
      </button>
      <div className="cc-strip">{data.photos.slice(0, 6).map((item, i) => {
        const src = publicImage(item.url)
        return src && <button type="button" key={item.id} aria-label={`Select photo ${i + 1}`} aria-pressed={i === index} onClick={() => setIndex(i)}><img src={src} alt="" /></button>
      })}</div>
    </> : <p className="cc-empty">{data.unavailable.includes('photos') ? 'Photos unavailable' : 'No league photos yet'}</p>}
  </section>
}

function Digest({ data, open, index, setIndex }: { data: Board; open: Open } & Selection) {
  const story = data.stories[index]
  const image = publicImage(story?.image)
  const finals = latestFinals(data.games, data.zone).slice(0, 2)
  return <section className="panel cc-digest">
    <div className="cc-scores" role="region" aria-label="Latest results">
      <span className="cc-result-date">Finals{finals[0] && <small>{dateText(finals[0].at, data.zone, { month: 'short', day: 'numeric' })}</small>}</span>
      <div className="cc-matchups">{finals.length ? finals.map(game => <button type="button" className="cc-matchup" key={game.id} aria-haspopup="dialog"
        aria-label={`${game.away.name} ${game.awayScore}, ${game.home.name} ${game.homeScore}. View results`} onClick={event => open('schedule', event.currentTarget)}>
        <Crest club={game.away} /><strong>{game.awayScore}</strong><i aria-hidden="true" /><strong>{game.homeScore}</strong><Crest club={game.home} />
      </button>) : <span>{data.unavailable.includes('games') ? 'Results unavailable' : 'No final scores yet'}</span>}</div>
      <Expand label="Expand game results" onClick={event => open('schedule', event.currentTarget)} />
    </div>
    <section className="cc-news">
      <Head view="news" open={open} index={index} />
      {story ? <>
        <div className="cc-feature" aria-live="polite">
          {image && <img className="cc-story-art" src={image} alt="" />}
          <div className="cc-copy">
            <time dateTime={story.published}>{dateText(story.published, data.zone, { month: 'short', day: 'numeric' })}</time>
            <h3>{story.title}</h3>
            <button type="button" className="cc-more" aria-haspopup="dialog" onClick={event => open('news', event.currentTarget, index)}>Read story <Icon name="arrow" /></button>
          </div>
        </div>
        {data.stories.length > 1 && <div className="cc-strip">{data.stories.slice(0, 4).map((item, i) => {
          const src = publicImage(item.image)
          return <button type="button" key={item.id} aria-label={`Select ${item.title}`} aria-pressed={i === index} onClick={() => setIndex(i)}>
            {src ? <img src={src} alt="" /> : <span>{item.title}</span>}
          </button>
        })}</div>}
      </> : <p className="cc-empty">{data.unavailable.includes('stories') ? 'News unavailable' : 'No published stories'}</p>}
    </section>
  </section>
}

function DesktopDashboard({ data }: { data: Board }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const seasonHintId = useId()
  const [panel, setPanel] = useState<{ view: View; index: number } | null>(null)
  const [weekIndex, setWeekIndex] = useState(() => initialWeek(data.weeks))
  const [storyIndex, setStoryIndex] = useState(0)
  const [photoIndex, setPhotoIndex] = useState(0)
  const [now] = useState(Date.now)
  const next = nextGame(data.games, now)
  const otherSeasons = data.seasons.filter(season => season.id !== data.season.id)
  const fall = otherSeasons.find(season => season.id === fallSeasonId)
  const hasPlayerStats = data.players.some(player =>
    [player.gp, player.g, player.a, player.pts, player.ggp, player.ga, player.gaa].some(stat => (stat ?? 0) > 0)
  )
  const seasonHint = !data.games.length && !hasPlayerStats && otherSeasons.length > 0
    ? `Choose ${fall?.name ?? 'another season'} in the season selector`
    : null
  useLayoutEffect(() => {
    if (!panel || !dialog.current || dialog.current.open) return
    dialog.current.showModal()
    closeButton.current?.focus()
  }, [panel])
  const open: Open = (view, trigger, index) => {
    opener.current = trigger
    const selections: Partial<Record<View, number>> = { stars: weekIndex, news: storyIndex, photos: photoIndex }
    setPanel({ view, index: index ?? selections[view] ?? 0 })
  }
  const close = () => dialog.current?.close()
  const media = panel && (panel.view === 'stars' || panel.view === 'news' || panel.view === 'photos')
  return <div className="hlcc">
    <header className="cc-topbar"><div className="cc-wrap cc-topinner">
      <a className="cc-brand" href="/" aria-label="Hockey Life public site"><img src={art + 'mark.webp'} alt="" /><span>Hockey <b>Life</b></span></a>
      <nav aria-label="League">
        <span className="cc-overview" aria-current="page">Overview</span>
        {nav.map(([view, label]) => <button type="button" key={view} aria-haspopup="dialog" onClick={event => open(view, event.currentTarget)}>{label}</button>)}
      </nav>
      <div className="cc-header-actions">
        <div className="cc-season">
          <span className="cc-season-calendar"><Icon name="calendar" /></span>
          <select aria-label="Season" aria-describedby={seasonHint ? seasonHintId : undefined} value={data.season.id} onChange={event => {
            window.location.search = new URLSearchParams({ season: event.currentTarget.value }).toString()
          }}>
            {data.seasons.map(season => <option key={season.id} value={season.id}>{season.name}</option>)}
          </select>
          <span className="cc-season-chevron"><Icon name="down" /></span>
        </div>
        <LeagueMenu />
      </div>
    </div></header>
    <main className="cc-wrap cc-grid" aria-label="Hockey Life Command Center">
      <div className="cc-fixtures"><section className="panel cc-next">
        <Head view="upcoming" open={open} />
        {next ? <>
          <div className="cc-arena"><img className="cc-sheet" src={art + 'arena.webp'} alt="" /><Crest club={next.away} /><strong>VS</strong><Crest club={next.home} /></div>
          <time className="cc-when" dateTime={next.at}>{dateText(next.at, data.zone, { weekday: 'short', month: 'short', day: 'numeric' })}
            <span className="cc-year">, {dateText(next.at, data.zone, { year: 'numeric' })}</span><i>·</i>{dateText(next.at, data.zone, { hour: 'numeric', minute: '2-digit' })}</time>
        </> : <p className="cc-empty"><span>{data.unavailable.includes('games') ? 'Schedule unavailable' : 'No upcoming games'}
          {seasonHint && <span className="cc-season-hint" id={seasonHintId}>{seasonHint}</span>}</span></p>}
      </section>
      <Standings data={data} open={open} />
      <Photos data={data} open={open} index={photoIndex} setIndex={setPhotoIndex} /></div>
      <Leaders data={data} open={open} />
      <div className="cc-dashboard-media"><Stars data={data} open={open} index={weekIndex} setIndex={setWeekIndex} />
        <Digest data={data} open={open} index={storyIndex} setIndex={setStoryIndex} /></div>
    </main>
    <dialog ref={dialog} className="cc-dialog" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close() }}
      onClose={() => { setPanel(null); opener.current?.focus(); opener.current = null }}
      onClick={event => {
        if (event.target !== event.currentTarget) return
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close()
      }}>
      <header className="cc-modal-head"><h2 id={titleId} className="cc-stencil">{panel && titles[panel.view]}</h2>
        <button type="button" ref={closeButton} className="cc-dismiss" onClick={close} aria-label="Close dialog"><Icon name="close" /></button></header>
      <div className="cc-body">{panel && (media ? <MediaPanels data={data} {...panel} /> : <SportsPanels data={data} {...panel} />)}</div>
    </dialog>
  </div>
}
