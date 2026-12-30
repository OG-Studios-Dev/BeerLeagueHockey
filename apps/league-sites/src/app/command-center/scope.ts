import { filterVisibleSiteSeasons } from '@/lib/all-time-stats';
import { pickOperationalSeason } from '@/lib/seasons/operational';
import { COMMAND_CENTER_HOST, COMMAND_CENTER_HOME_HEADER } from '@/lib/command-center-routing';
import { PLAYER_ARTWORK_LEAGUE_ID } from './artwork';

export const SLUG = 'hockey-life';

export function commandCenterMetadata(stage: string | undefined) {
  const live = stage === 'production';
  return {
    title: 'Command Center | Hockey Life',
    description: 'Friends. Beers. Good Times. Hockey Life standings, scores, schedule, stats and weekly Three Stars.',
    robots: { index: live, follow: live },
    alternates: live ? { canonical: `https://${COMMAND_CENTER_HOST}/` } : undefined,
  };
}

type CatalogItem = { id: string; name: string; league_id: string; status: string; start_date?: string };

export function canAccessCommandCenter(
  requestHeaders: Pick<Headers, 'get'>,
  stage: string | undefined,
  previewHosts: readonly (string | undefined)[],
) {
  const host = requestHeaders.get('host');
  if (stage === 'production') {
    return host === COMMAND_CENTER_HOST && requestHeaders.get(COMMAND_CENTER_HOME_HEADER) === '1';
  }
  return stage === 'preview' && !!host && host.endsWith('.vercel.app') && previewHosts.includes(host);
}

export function resolveScope<T extends CatalogItem>(
  slug: string, leagueId: string, subscribed: boolean,
  catalog: T[], requested?: string | string[],
) {
  if (slug !== SLUG || leagueId !== PLAYER_ARTWORK_LEAGUE_ID || !subscribed) return null;
  const visible = filterVisibleSiteSeasons(catalog).filter(row => row.league_id === leagueId &&
    ['active', 'playoffs', 'completed', 'upcoming'].includes(row.status));
  const season = requested === undefined ? pickOperationalSeason(visible) : visible.find(row => row.id === requested);
  if (!season) return null;
  return { season, seasons: visible.map(({ id, name }) => ({ id, name })) };
}
