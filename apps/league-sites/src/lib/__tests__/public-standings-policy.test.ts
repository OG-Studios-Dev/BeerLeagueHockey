import { NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { GET } from '@/app/api/public/standings-policy/route';

const leagueId = 'd6e55507-6eae-4d94-978c-47c6c30a36f1';
const seasonId = '145ac7ee-99fb-4a50-a0b5-37f24e9991f3';
const scope = `leagueId=${leagueId}&seasonId=${seasonId}`;
const rules = ['head_to_head','goal_diff','goals_for'];
let db: Record<string, Record<string, unknown>[]>;
let fault = ''; let paid = true;
let calls: {role:string; table:string; params: URLSearchParams}[];
function mockDb(role: string) {
  return createClient('https://test.invalid','test', {global:{fetch: async input => {
    const url = new URL(String(input)); const table = url.pathname.split('/').pop()!;
    const params = url.searchParams; calls.push({role,table,params});
    if (fault === table) return Response.json({message:'private diagnostic'},{status:400});
    const rows = (role === 'guest' && table === 'standings_config' ? [] : db[table]).filter(row =>
      [...params].every(([k,v]) => !v.startsWith('eq.') || String(row[k]) === v.slice(3)));
    return Response.json(rows.map(row => Object.fromEntries(params.get('select')!.split(',').map(k=>[k,row[k]]))));
  }}, auth:{persistSession:false,autoRefreshToken:false}});
}
jest.mock('@/lib/supabase/server',()=>({createClient:()=>mockDb('guest'), createServiceRoleClient:()=>mockDb('server')}));
jest.mock('@/lib/data',()=>({hasPlatformSubscription:()=>paid}));
beforeEach(()=>{
  fault=''; paid=true; calls=[];
  db={leagues:[{id:leagueId,slug:'hockey-life',status:'active',is_public:true}],
    seasons:[{id:seasonId,league_id:leagueId,status:'active'}],
    standings_config:[{league_id:leagueId,season_id:seasonId,tiebreakers:rules,internal:'not-public'}]};
});
async function get(query=scope) {
  return GET(new NextRequest('https://hockey-life.beerleaguehockey.ca/api/public/standings-policy?'+query));
}
test('guest gets exactly the verified policy; only the server reads the scoped rule column',async()=>{
  const res=await get(); expect(res.status).toBe(200);
  expect(await res.json()).toEqual({schemaVersion:1,leagueId,seasonId,policy:'h2h_pct_gd_gf'});
  expect(calls.map(c=>[c.role,c.table])).toEqual([['guest','leagues'],['guest','seasons'],['server','standings_config']]);
  expect(calls[1].params.get('league_id')).toBe(`eq.${leagueId}`);
  expect(Object.fromEntries(calls[2].params)).toEqual({select:'tiebreakers',league_id:`eq.${leagueId}`,season_id:`eq.${seasonId}`});
});
test.each(['',scope+'&expand=settings',scope+'&leagueId='+leagueId,scope.replace(leagueId,seasonId),scope.replace(seasonId,leagueId)])('invalid or unverified scope cannot read any settings: %s',async q=>{
  const res=await get(q);expect([400,404]).toContain(res.status);
  expect(await res.json()).toEqual({error:'Standings policy unavailable.'});expect(calls).toHaveLength(0);
});
test.each(['unpublished','inactive','wrong slug','past','cross-league','unsubscribed'])('does not read config for %s',async reason=>{
  if(reason==='unpublished') db.leagues[0].is_public=false;
  if(reason==='inactive') db.leagues[0].status='draft';
  if(reason==='wrong slug') db.leagues[0].slug='different';
  if(reason==='past') db.seasons[0].status='completed';
  if(reason==='cross-league') db.seasons[0].league_id=seasonId;
  if(reason==='unsubscribed') paid=false;
  expect((await get()).status).toBe(404);expect(calls.some(c=>c.table==='standings_config')).toBe(false);
});
test.each(['leagues','seasons','standings_config','missing','duplicate','malformed','unknown key','duplicate key'])('a failed verification is not standard: %s',async f=>{
  fault=f;
  if(f==='missing') db.standings_config=[];
  if(f==='duplicate') db.standings_config.push(db.standings_config[0]);
  if(f==='unknown key') db.standings_config[0].tiebreakers=['corrupt'];
  if(f==='duplicate key') db.standings_config[0].tiebreakers=['wins','wins'];
  if(f==='malformed') db.standings_config[0].tiebreakers={};
  const res=await get(); expect(res.status).toBe(503);expect(res.headers.get('cache-control')).toBe('no-store');
  expect(await res.json()).toEqual({error:'Standings policy unavailable.'});
});
test('a successfully verified different order emits only standard, including in playoffs',async()=>{
  db.seasons[0].status='playoffs';db.standings_config[0].tiebreakers=['wins','goal_diff'];
  expect(await (await get()).json()).toEqual({schemaVersion:1,leagueId,seasonId,policy:'standard'});
});
