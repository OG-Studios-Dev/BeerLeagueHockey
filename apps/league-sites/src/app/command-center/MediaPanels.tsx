'use client'

import React, {useEffect, useId, useMemo, useRef, useState} from 'react'
import type {Board, PanelProps, Star} from './types'
import {articleLink, historyFor, imageLink, leaderboard, slideIndex, swipeStep, weekRecap} from './media-model'

const places = ['First', 'Second', 'Third']

function Medal({place, number = false}: {place:number; number?:boolean}) {
  return <svg className="cc-media-medal" data-place={place} aria-hidden="true" viewBox="0 0 26 28">
    <path d="M7 1h5l4 12-5 1zM14 1h5l-4 13-5-1z" fill="currentColor" opacity=".6"/>
    <circle cx="13" cy="18" r="9" fill="currentColor"/>
    <circle cx="13" cy="18" r="6.5" fill="none" stroke="#152238" strokeOpacity=".42"/>
    {number
      ? <text x="13" y="21" textAnchor="middle" fontSize="9" fontWeight="800" fill="#172238">{place+1}</text>
      : <path d="m13 14 1.2 2.5 2.8.4-2 1.9.5 2.7-2.5-1.2-2.5 1.2.5-2.7-2-1.9 2.8-.4z" fill="#172238"/>}
  </svg>
}

export function MediaImage({src, alt = '', className, lazy, fallback = null}: {
  src:string; alt?:string; className?:string; lazy?:boolean; fallback?:React.ReactNode
}) {
  const [unavailable, setUnavailable] = useState<string | null>(null)
  if (src === unavailable) return <>{fallback}</>
  // eslint-disable-next-line @next/next/no-img-element -- Render approved public media at its original URL.
  return <img src={src} alt={alt} className={className} loading={lazy ? 'lazy' : undefined}
    decoding="async" draggable={false} onError={() => setUnavailable(src)}/>
}

function dateLabel(date: string, timeZone: string) {
  const parsed = new Date(date)
  return Number.isFinite(parsed.getTime())
    ? new Intl.DateTimeFormat('en-CA', {month:'short', day:'numeric', timeZone}).format(parsed) : ''
}

function Awards({data}: {data:Board}) {
  const [chosen, setChosen] = useState<string|null>(null)
  const [expanded, setExpanded] = useState(false)
  const rankId = useId()
  const historyId = useId()
  const filterButton = useRef<HTMLButtonElement>(null)
  const rankTrigger = useRef<HTMLButtonElement|null>(null)
  const focusFilter = useRef(false)
  const rows = useMemo(() => leaderboard(data.weeks), [data.weeks])
  const storyById = useMemo(() => new Map(data.stories.map(story => [story.id, story])), [data.stories])
  const playerById = useMemo(() => new Map(data.players.map(player => [player.id, player])), [data.players])
  const picked = rows.find(row => row.id === chosen)
  const weeks = historyFor(data.weeks, chosen)
  const recapCount = data.weeks.filter(week => weekRecap(week, storyById)).length
  const leaders = expanded ? rows : rows.filter(row => row.rank === 1)
  const select = (id: string) => setChosen(current => current === id ? null : id)

  useEffect(() => {
    if (!focusFilter.current) return
    focusFilter.current = false
    filterButton.current?.focus()
  }, [chosen])

  function picture(star: Star) {
    return imageLink(playerById.get(star.id)?.avatar) ?? imageLink(star.artwork)
      ?? (star.goalie ? '/command-center/goalie.png' : '/command-center/neutral.png')
  }

  return <div className="cc-media cc-awards">
    <section>
      <div className="cc-media-head">
        <h3>Season leaderboard</h3>
        {rows.some(row => row.rank > 1) && <button type="button" aria-expanded={expanded} aria-controls={rankId}
          onClick={() => setExpanded(open => !open)}>{expanded ? 'Show leaders' : `All ${rows.length} players`}
          <span aria-hidden="true">{expanded ? '⌃' : '⌄'}</span>
        </button>}
      </div>
      {rows.length ? <p className="cc-media-note">Each selection counts as one star. Select a player to see their weeks.</p>
        : <p className="cc-media-note">No published selections this season.</p>}
      <div id={rankId} className={expanded ? 'cc-rank-list cc-rank-all' : 'cc-rank-list'}>
        {leaders.map(row => <button type="button" className="cc-rank" key={row.id} aria-pressed={chosen === row.id}
          aria-controls={historyId} onClick={event => {
            rankTrigger.current = event.currentTarget
            focusFilter.current = chosen !== row.id
            select(row.id)
          }} aria-label={`Rank ${row.rank}, ${row.name}, ${row.total} ${row.total === 1 ? 'star' : 'stars'}, ${row.medals.map((count, place) => `${count} ${places[place].toLowerCase()}`).join(', ')}`}>
          {expanded && <span className="cc-rank-place">{row.rank}</span>}
          <MediaImage src={picture(row)} className="cc-award-avatar" lazy/>
          <span className="cc-rank-person">
            <strong>{row.name}</strong>
            <span className="cc-earned" aria-hidden="true">
              {row.medals.flatMap((count, place) => Array.from({length:count}, (_, n) =>
                <Medal key={`${place}-${n}`} place={place}/>))}
            </span>
          </span>
          <b className="cc-rank-total">{row.total}</b>
        </button>)}
      </div>
    </section>
    <section className="cc-history" id={historyId}>
      <div className="cc-media-head">
        <h3>Weekly history</h3>
        {picked ? <button type="button" ref={filterButton} aria-label={`Clear player filter for ${picked.name}`}
          onClick={() => {setChosen(null); rankTrigger.current?.focus()}}>
          {picked.name} <span aria-hidden="true">×</span>
        </button> : <span className="cc-media-note">{recapCount} recaps · {data.weeks.length} weeks</span>}
      </div>
      <div className="cc-week-grid cc-week-legend" aria-hidden="true">
        <span>Game week</span>
        {places.map((place, index) => <span key={place}><Medal place={index}/>{place} star</span>)}
        <span>Recap</span>
      </div>
      {weeks.map(week => {
        const url = weekRecap(week, storyById)
        return <div className="cc-week-grid cc-award-week" key={`${week.day}:${week.articleId ?? week.label}`}>
          <div className="cc-week-name"><strong>{week.label}</strong><time dateTime={week.day}>{dateLabel(week.day, 'UTC')}</time></div>
          {week.stars.slice(0, 3).map((star, place) => {
            const teams = playerById.get(star.id)?.teams
            const logo = teams?.length === 1 ? imageLink(teams[0].logo) : null
            return <button type="button" className="cc-week-star" key={star.id} aria-pressed={chosen === star.id}
              aria-label={`${places[place]} star, ${star.name}, ${star.g} goals, ${star.a} assists, ${star.pts} points`}
              onClick={() => select(star.id)}>
              <span className="cc-week-medal"><Medal place={place} number/></span>
              {logo && <MediaImage className="cc-week-crest" src={logo} lazy/>}
              <span className="cc-week-person"><strong>{star.name}</strong><small>{star.g} G · {star.a} A · <b>{star.pts} PTS</b></small></span>
            </button>
          })}
          {!week.stars.length && <span className="cc-unawarded">No published selections</span>}
          {url && <a className="cc-recap" href={url} target="_blank" rel="noopener noreferrer" aria-label={`Read ${week.label} recap`}>
            <span className="cc-recap-text">Recap</span><span aria-hidden="true">↗</span>
          </a>}
        </div>
      })}
      {!weeks.length && <p className="cc-media-note">No game weeks to show.</p>}
    </section>
  </div>
}

function News({data, index}: {data:Board; index:number}) {
  const [selected, setSelected] = useState(index)
  const reader = useRef<HTMLElement>(null)
  const story = data.stories[selected] ?? data.stories[0]
  if (!story) return <p className="cc-media cc-media-note">No published news this season.</p>
  const cover = imageLink(story.image)
  const url = articleLink(story.url)
  return <div className="cc-media cc-news-reader">
    <article className="cc-reader-story" ref={reader} tabIndex={-1} data-cover={Boolean(cover)} aria-live="polite">
      {cover && <MediaImage src={cover} className="cc-reader-cover"/>}
      <div>
        <time dateTime={story.published}>{dateLabel(story.published,data.zone)}</time>
        <h3>{story.title}</h3>
        {story.excerpt && <p>{story.excerpt}</p>}
        {url && <a href={url} target="_blank" rel="noopener noreferrer">Read full article <span aria-hidden="true">↗</span></a>}
      </div>
    </article>
    <div className="cc-editions" aria-label="Published articles">
      {data.stories.map((item, position) => {
        const image = imageLink(item.image)
        return <button type="button" key={item.id} aria-pressed={story.id === item.id}
          onClick={() => {setSelected(position); reader.current?.focus()}}>
          {image && <MediaImage src={image} lazy/>}
          <time dateTime={item.published}>{dateLabel(item.published,data.zone)}</time>
          <strong>{item.title}</strong>
        </button>
      })}
    </div>
  </div>
}

function Photos({data, index}: {data:Board; index:number}) {
  const [selected, setSelected] = useState(() => slideIndex(index,0,data.photos.length))
  const root = useRef<HTMLDivElement>(null)
  const touch = useRef<{x:number; y:number; id:number}|null>(null)
  const count = data.photos.length
  const photo = data.photos[slideIndex(selected,0,count)]
  const src = imageLink(photo?.url)

  useEffect(() => {
    const host = root.current?.closest('dialog') ?? root.current
    const onKey = (event: Event) => {
      if (!(event instanceof KeyboardEvent) || count < 2) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      setSelected(current => slideIndex(current,event.key === 'ArrowLeft' ? -1 : 1,count))
    }
    host?.addEventListener('keydown', onKey)
    return () => host?.removeEventListener('keydown', onKey)
  }, [count])

  if (!photo) return <p className="cc-media cc-media-note">No league photos available.</p>
  const step = (direction: number) => setSelected(current => slideIndex(current,direction,count))
  return <div className="cc-media cc-lightbox" ref={root}>
    <div className="cc-full-photo"
      onTouchStart={event => {
        const start = event.touches[0]
        touch.current = event.touches.length === 1 && start
          ? {x:start.clientX,y:start.clientY,id:start.identifier} : null
      }}
      onTouchCancel={() => {touch.current = null}}
      onTouchEnd={event => {
        const start = touch.current
        touch.current = null
        const end = start && Array.from(event.changedTouches).find(point => point.identifier === start.id)
        if (end && start) step(swipeStep(end.clientX-start.x,end.clientY-start.y))
      }}>
      {src ? <MediaImage src={src} alt={photo.alt || `League photo ${selected+1}`} fallback="Photo unavailable."/>
        : <p className="cc-media-note">Photo unavailable.</p>}
      {count > 1 && <>
        <button type="button" className="cc-photo-prev" aria-label="Previous photo" onClick={() => step(-1)}>‹</button>
        <button type="button" className="cc-photo-next" aria-label="Next photo" onClick={() => step(1)}>›</button>
      </>}
      <span className="cc-photo-count" role="status">{`${slideIndex(selected,0,count)+1} / ${count}`}</span>
    </div>
    {count > 1 && <div className="cc-film" aria-label="Photo thumbnails">
      {data.photos.map((item, position) => {
        const image = imageLink(item.url)
        return <button type="button" key={item.id} aria-label={`Show photo ${position+1}`}
          aria-pressed={item.id === photo.id} onClick={() => setSelected(position)}>
          {image ? <MediaImage src={image} lazy fallback={position+1}/> : position+1}
        </button>
      })}
    </div>}
  </div>
}

export function MediaPanels({data, view, index}:PanelProps) {
  const selectionKey = `${data.season.id}:${index}`
  if (view === 'stars') return <Awards data={data} key={data.season.id}/>
  if (view === 'news') return <News data={data} index={index} key={selectionKey}/>
  if (view === 'photos') return <Photos data={data} index={index} key={selectionKey}/>
  return null
}
