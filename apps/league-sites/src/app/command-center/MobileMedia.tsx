'use client'

import { MediaImage } from './MediaPanels'
import React, { useState } from 'react'
import { latestFinals } from './dashboard-model'
import { articleLink, imageLink, slideIndex } from './media-model'
import { Crest, Head, Icon, useSwipe, type MobileOpen } from './mobile-ui'
import type { Board } from './types'

type Props = { data: Board; open: MobileOpen }
const filmSize = 6

export function MobileDigest({ data, open }: Props) {
  const finals = latestFinals(data.games, data.zone)
  const day = new Intl.DateTimeFormat('en-US', { timeZone: data.zone, month: 'short', day: 'numeric' })
  const finalDate = finals[0] && day.format(new Date(finals[0].at))
  const index = data.stories.reduce((newest, story, position) => (
    newest < 0 || Date.parse(story.published) > Date.parse(data.stories[newest].published) ? position : newest
  ), -1)
  const story = data.stories[index]
  const url = articleLink(story?.url ?? null)
  const championship = url && story.title === `HLT: Championships - ${data.season.name}`
    && data.weeks.some(week => week.articleId === story.id && week.url === url)
  const cover = championship ? '/command-center/silver.webp' : imageLink(story?.image)
  const headline = story && <>
    {cover && <MediaImage src={cover} lazy />}
    <div>
      <small><time dateTime={story.published}>{day.format(new Date(story.published))}</time></small>
      <h3>{story.title}</h3>
      {story.excerpt && <p>{story.excerpt}</p>}
      {url && <div className="read">Read story <Icon name="read" /></div>}
    </div>
  </>

  return <>
    <section id="scores" aria-label="Final scores">
      <p className="caption">Final scores{finalDate && ` · ${finalDate}`}</p>
      {finals.length > 0 ? (
        <button type="button" className="score" style={{ flexWrap: 'wrap' }} aria-haspopup="dialog"
          aria-label={`See results for ${finalDate}. ${finals.map(game => `${game.away.name} ${game.awayScore}, ${game.home.name} ${game.homeScore}`).join('. ')}`}
          onClick={event => open('schedule', event.currentTarget)}>
          {finals.map(game => <div key={game.id} style={{ flexBasis: 138 }}>
            <Crest club={game.away} />
            <span>{game.awayScore}<em>–</em>{game.homeScore}</span>
            <Crest club={game.home} />
          </div>)}
        </button>
      ) : <p>{data.unavailable.includes('games') ? 'Results unavailable' : 'No final scores yet'}</p>}
    </section>

    <section id="news">
      <Head title="News" view="news" open={(view, trigger) => open(view, trigger, Math.max(0, index))} />
      <div className="newsbox">
        {story ? (
          url ? <a className="headline" href={url} target="_blank" rel="noopener noreferrer">{headline}</a>
            : <div className="headline">{headline}</div>
        ) : <p>{data.unavailable.includes('stories') ? 'News unavailable' : 'No published news yet'}</p>}
      </div>
    </section>
  </>
}

export function MobilePhotos({ data, open }: Props) {
  const { photos } = data
  const count = photos.length
  const [selected, setSelected] = useState(0)
  const index = Math.max(0, Math.min(selected, count - 1))
  const photo = photos[index]
  const src = imageLink(photo?.url)
  const start = Math.min(Math.floor(index / filmSize) * filmSize, Math.max(0, count - filmSize))
  const step = (direction: number) => setSelected(current => slideIndex(Math.min(current, count - 1), direction, count))
  const swipe = useSwipe(step)

  return <section id="photos">
    <Head title="League photos" view="photos" open={(view, trigger) => open(view, trigger, index)} />
    {photo ? <>
      <button type="button" className="feature" aria-haspopup="dialog" aria-keyshortcuts="ArrowLeft ArrowRight"
        aria-label={`Open photo ${index + 1} of ${count}: ${photo.alt || 'League photo'}`}
        {...swipe}
        onClick={event => open('photos', event.currentTarget, index)}
        onKeyDown={event => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          step(event.key === 'ArrowLeft' ? -1 : 1)
        }}>
        {src ? <MediaImage src={src} alt={photo.alt} lazy fallback="Photo unavailable" /> : 'Photo unavailable'}
        <span><Icon name="pic" />{index + 1} / {count}</span>
      </button>
      <div className="film" role="group" aria-label="Photo thumbnails" style={{ touchAction: 'pan-y' }} {...swipe}>
        {photos.slice(start, start + filmSize).map((item, offset) => {
          const position = start + offset
          const thumbnail = imageLink(item.url)
          return <button type="button" key={item.id} aria-label={`Photo ${position + 1}`}
            aria-pressed={position === index} onClick={() => setSelected(position)}>
            {thumbnail ? <MediaImage src={thumbnail} lazy fallback={position + 1} /> : position + 1}
          </button>
        })}
      </div>
    </> : <p>{data.unavailable.includes('photos') ? 'Photos unavailable' : 'No league photos yet'}</p>}
  </section>
}
