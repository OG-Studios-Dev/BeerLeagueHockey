import React from 'react';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getLeagueBySlug, getSeasons, hasPlatformSubscription } from '@/lib/data';
import { resolveLeagueTimezone } from '@/lib/league-timezone';
import { PLAYER_ARTWORK_LEAGUE_ID } from './artwork';
import { loadCore } from './core';
import { loadMobileRecap } from './mobile-recap';
import { loadWeeks } from './stars';
import { commandCenterMetadata, canAccessCommandCenter, resolveScope, SLUG } from './scope';
import { Dashboard } from './Dashboard';
import type { Week } from './types';
import './dashboard.css';
import './panels.css';
import './media.css';
import './mobile.css';

export const dynamic = 'force-dynamic';
export const metadata = commandCenterMetadata(process.env.VERCEL_ENV);

type Props = { searchParams: Promise<{ season?: string | string[] }> };
export default async function CommandCenter({ searchParams }: Props) {
  const requestHeaders = await headers();
  if (!canAccessCommandCenter(requestHeaders, process.env.VERCEL_ENV, [
    process.env.VERCEL_URL,
    process.env.VERCEL_BRANCH_URL,
  ])) notFound();
  const league = await getLeagueBySlug(SLUG, { strict: true });
  if (!league || league.status !== 'active' || league.slug !== SLUG || league.id !== PLAYER_ARTWORK_LEAGUE_ID) notFound();
  const subscribed = await hasPlatformSubscription(league.id);
  if (!subscribed) notFound();
  const catalog = await getSeasons(league.id, { strict: true });
  const requested = (await searchParams).season;
  const operational = resolveScope(league.slug, league.id, subscribed, catalog);
  const scope = requested === undefined ? operational : resolveScope(league.slug, league.id, subscribed, catalog, requested);
  if (!scope) notFound();
  const { season, seasons } = scope;
  const zone = resolveLeagueTimezone(league.timezone);
  const data = await loadCore(league, season, zone);
  let weeks: Week[] = [];
  try {
    weeks = await loadWeeks(league.id, season.id, zone, data.games, data.players);
  } catch {
    // Never infer weekly winners from points or render incomplete leaderboards.
    data.unavailable.push('stars');
  }
  const recap = season.id === operational?.season.id ? await loadMobileRecap(league, scope, catalog, zone, data) : undefined;
  return <Dashboard key={season.id} data={{ ...data, weeks, zone, seasons,
    season: { id: season.id, name: season.name } }} recap={recap} />;
}
