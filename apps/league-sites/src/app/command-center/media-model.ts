import type {Star, Story, Week} from './types'

type Recipient = Star & {total:number; medals:[number, number, number]; rank:number}

export function leaderboard(weeks: Week[]) {
  const recipients = new Map<string, Recipient>()
  for (const week of weeks) {
    week.stars.slice(0, 3).forEach((star, place) => {
      const recipient = recipients.get(star.id) ?? {...star, total:0, medals:[0, 0, 0], rank:0}
      recipient.total++
      recipient.medals[place]++
      recipients.set(star.id, recipient)
    })
  }
  const rows = [...recipients.values()].sort((a, b) => b.total - a.total
    || (a.name.split(' ').at(-1) ?? '').localeCompare(b.name.split(' ').at(-1) ?? '', 'en-CA')
    || a.name.localeCompare(b.name, 'en-CA') || a.id.localeCompare(b.id))
  rows.forEach((row, index) => {
    const previous = rows[index - 1]
    row.rank = previous?.total === row.total ? previous.rank : index + 1
  })
  return rows
}

export function historyFor(weeks: Week[], recipientId: string | null) {
  return recipientId === null ? weeks : weeks.filter(week => week.stars.some(star => star.id === recipientId))
}

export function articleLink(link: string | null) {
  return link && /^https:\/\/hockey-life\.beerleaguehockey\.ca\/hockey-life\/news\/[a-z\d][a-z\d._~-]{0,159}$/i.test(link)
    ? link : null
}

export function weekRecap(week: Week, stories: ReadonlyMap<string, Story>) {
  if (!week.articleId) return null
  return articleLink(stories.get(week.articleId)?.url ?? null) ?? articleLink(week.url)
}

export function imageLink(link: string | null | undefined) {
  if (!link) return null
  try {
    const url = new URL(link)
    const path = decodeURIComponent(url.pathname)
    if (!link.startsWith('https://') || url.username || url.password || link.includes('\\')
      || !url.hostname.includes('.') || /^(?:\[|\d+\.\d+\.\d+\.\d+$)/.test(url.hostname)
      || /\.(?:local|internal|localhost)$/.test(url.hostname)
      || /\/(?:auth|authenticated|private|sign|signed)(?:\/|$)/i.test(path)
      || (/\/storage\/v1\//i.test(path) && !/\/storage\/v1\/(?:object|render\/image)\/public\//i.test(path))
      || [...url.searchParams.keys()].some(key => /token|sign|credential|expires|policy|(?:^|[-_])key(?:$|[-_])|^x-amz-|^x-goog-|^sig$|^se$/i.test(key))) return null
    return url.href
  } catch {
    return null
  }
}

export function slideIndex(index: number, step: number, count: number) {
  return count ? ((index + step) % count + count) % count : 0
}

export function swipeStep(x: number, y: number) {
  return Math.abs(x) >= 40 && Math.abs(x) > Math.abs(y) ? (x < 0 ? 1 : -1) : 0
}
