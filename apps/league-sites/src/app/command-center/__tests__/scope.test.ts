import { commandCenterMetadata, canAccessCommandCenter, resolveScope } from '../scope';
const league = 'd6e55507-6eae-4d94-978c-47c6c30a36f1';
const catalog = [
  {id:'next',league_id:league,status:'active',name:'Winter',start_date:'2027-01-07'},
  {id:'fall',league_id:league,status:'completed',name:'Fall',start_date:'2026-10-01'},
  {id:'other',league_id:'foreign',status:'active',name:'No'},
  {id:'hidden',league_id:league,status:'draft',name:'Planning'},
  {id:'archive',league_id:league,status:'completed',name:'Historical Career Baseline (Pre-BLH)'},
];
const resolve = (id?: string | string[], slug = 'hockey-life', tenant = league, sub = true) =>
  resolveScope(slug, tenant, sub, catalog, id);
it('selects active and preserves explicit completed season without leaking private rows',()=>{
  expect(resolve()?.season.id).toBe('next');
  expect(resolve('fall')?.season.id).toBe('fall');
  expect(resolve()?.seasons).toEqual([{id:'next',name:'Winter'},{id:'fall',name:'Fall'}]);
});
it('rejects inaccessible seasons, ambiguous parameters, inactive subscriptions and other tenants',()=>{
  for (const id of ['other','hidden','archive','missing','',['next','fall']]) expect(resolve(id)).toBeNull();
  expect(resolve('fall', 'different')).toBeNull();
  expect(resolve('fall', 'hockey-life', 'x')).toBeNull();
  expect(resolve('fall', 'hockey-life', league, false)).toBeNull();
});

const productionHost = 'hockey-life.beerleaguehockey.ca';
const deploymentHost = 'league-sites-abc123-bridg3.vercel.app';
const branchHost = 'league-sites-git-feature-bridg3.vercel.app';
const previewHosts = [deploymentHost, branchHost];
const access = (stage: string | undefined, host: string, fromHome = false) =>
  canAccessCommandCenter(new Headers({
    host,
    'x-forwarded-host': productionHost,
    ...(fromHome ? { 'x-hockey-life-command-center': '1' } : {}),
  }), stage, previewHosts);

it('allows production only for the exact host and a middleware homepage rewrite', () => {
  expect(access('production', productionHost, true)).toBe(true);
  expect(access('production', productionHost)).toBe(false);
  expect(access('production', 'metro.beerleaguehockey.ca', true)).toBe(false);
  expect(access('production', 'hockey-life.sites.beerleaguehockey.ca', true)).toBe(false);
  expect(access('production', deploymentHost)).toBe(false);
  expect(access(undefined, productionHost, true)).toBe(false);
  expect(access('development', productionHost, true)).toBe(false);
});

it('allows direct access on the configured preview deployment and branch hosts', () => {
  expect(access('preview', deploymentHost)).toBe(true);
  expect(access('preview', branchHost)).toBe(true);
  expect(access('preview', productionHost, true)).toBe(false);
  expect(access('preview', 'metro.beerleaguehockey.ca')).toBe(false);
  expect(access('preview', 'another-project-abc123-bridg3.vercel.app')).toBe(false);
  expect(access('preview', deploymentHost + '.invalid')).toBe(false);
});
it('keeps preview pages out of search without hiding the production homepage', () => {
  expect(commandCenterMetadata('preview').robots.index).toBe(false);
  expect(commandCenterMetadata(undefined).robots.index).toBe(false);
  const live = commandCenterMetadata('production');
  expect(live.robots).toEqual({ index: true, follow: true });
  expect(live.alternates?.canonical).toBe('https://hockey-life.beerleaguehockey.ca/');
});
