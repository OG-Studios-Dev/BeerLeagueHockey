import { POST } from '@/app/api/hockey-life-times/check-private-art/route';
import { createClient, createServiceRoleClient } from '@/lib/supabase/server';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn(), createServiceRoleClient: jest.fn() }));
const origin = 'https://www.beerleaguehockey.ca';
const project = 'https://ntplczcmhvfkijjxavdl.supabase.co';
const url = origin + '/api/hockey-life-times/check-private-art';
const unavailable = { verified: false };
const success = { verified: true, legacy: 4, team: 4, curated: 3 };
const hash = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const request = (o = origin, u = url, body?: string) => new Request(u, {
  method: 'POST', body, headers: { origin: o, 'content-type': 'application/x-www-form-urlencoded' },
});
async function result(req: Request, status: number, body: object) {
  const r = await POST(req);
  expect(r.status).toBe(status);
  expect(r.headers.get('cache-control')).toContain('no-store');
  expect(await r.json()).toEqual(body);
}
// One generated RGB pixel per object. No fixtures from an actual catalog.
function png(pixel: number) {
  function chunk(tag: string, bytes: Buffer) {
    const block = Buffer.concat([Buffer.from(tag), bytes]);
    let crc = 0xffffffff;
    for (const b of block) { crc ^= b; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
    const size = Buffer.alloc(4), end = Buffer.alloc(4);
    size.writeUInt32BE(bytes.length); end.writeUInt32BE((~crc) >>> 0);
    return Buffer.concat([size, block, end]);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', Buffer.from('00000001000000010802000000','hex')),
    chunk('IDAT', deflateSync(Buffer.from([0,pixel,0,0]))), chunk('IEND', Buffer.alloc(0))]);
}
function library(badPng = false) {
  const images = new Map<string, Buffer>();
  const uuid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const teamJersey = {schemaVersion: 1, policyVersion: 'hockey-life-team-kit-v1', leagueId: uuid(100), teamId: uuid(200),
    primaryColor: '#AAAAAA', secondaryColor: '#BBBBBB', bodyColor: '#AAAAAA', trimColor: '#BBBBBB'};
  function row(i: number) {
    const bytes = badPng && i === 10 ? Buffer.from('not PNG') : png(i), h = hash(bytes);
    images.set(h, bytes);
    const playerId = uuid(i < 8 ? Math.floor(i / 2) + 1 : i);
    const base = { playerId, sourcePhotoUrl: project+'/storage/v1/object/public/player-photos/synthetic.png',
      styleVersion: 'synthetic', approvalReceiptSha256: hash('approval'), outputBytes: bytes.length, outputSha256: h,
      outputMime: 'image/png', width: 1, height: 1, privatePath: `outputs/v1/${h}.png`, publicPath: `approved/v1/${h}.png`,
      publicUrl: project+`/storage/v1/object/public/newspaper-media-public/approved/v1/${h}.png` };
    const team = { teamJersey, teamJerseySha256: hash(JSON.stringify(teamJersey)) };
    return i < 8 ? { ...base, provenance:'synthetic-game', sourcePhotoSha256:hash('source'), side:i%2?'right':'left', ...(i>=4?{...team,framePolicy:'test'}:{}) } :
      { ...base, ...team, provenance:'curated-team-star-artwork-v1', sourceArtifactSha256:hash('artifact'), approvedPreviewSha256:hash('preview'), identityPortraitSnapshotSha256:hash('snapshot') };
  }
  const rows = Array.from({length:11},(_,i)=>row(i));
  const catalog = {version:1,assets:rows.slice(0,4),teamAssets:rows.slice(4,8),curatedStars:rows.slice(8)};
  return {images,catalog};
}
const envKeys = ['VERCEL_ENV','HLT_APPROVED_ART_CATALOG_SHA256','NEXT_PUBLIC_SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY'] as const;
const prior = envKeys.map(k => process.env[k]);
let actor: string | null, admin: boolean;
const originalFetch = globalThis.fetch;
let getUser: jest.Mock;
beforeEach(() => {
  jest.clearAllMocks(); actor = 'test-admin'; admin = true;
  process.env.VERCEL_ENV = 'production'; process.env.NEXT_PUBLIC_SUPABASE_URL = project;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-only';
  globalThis.fetch = jest.fn(async () => { throw Error('unexpected request'); });
  getUser = jest.fn(async () => ({data:{user:actor ? {id:actor}:null},error:null}));
  (createClient as jest.Mock).mockResolvedValue({auth:{getUser}});
  (createServiceRoleClient as jest.Mock).mockImplementation(() => ({from:(table:string)=>({select:(field:string)=>({eq:(col:string,id:string)=>({maybeSingle:async()=>{
    expect([table,field,col,id]).toEqual(['profiles','is_platform_admin','id',actor]);
    return {data:{is_platform_admin:admin},error:null};
  }})})})}));
});
afterEach(() => { globalThis.fetch = originalFetch; envKeys.forEach((k,i) => { if(prior[i] === undefined) delete process.env[k]; else process.env[k]=prior[i]; }); });
function serve({images,catalog}:ReturnType<typeof library>, transform=(s:string)=>s) {
  const raw=transform(JSON.stringify(catalog)); const pin=hash(raw);
  process.env.HLT_APPROVED_ART_CATALOG_SHA256=pin;
  const bucket='newspaper-media-private', root=project+'/storage/v1/';
  const events: string[]=[];
  globalThis.fetch=async(input,init)=>{
    expect([init?.method,init?.cache,init?.redirect]).toEqual(['GET','no-store','error']);
    const path=String(input), prefix=root+'object/'+bucket+'/reviewed-art/v1/';
    if(path===root+'bucket/'+bucket){events.push('bucket');return Response.json({id:bucket,public:false});}
    if(path===prefix+pin+'.json'){events.push('catalog');return new Response(raw,{headers:{'content-type':'application/json'}});}
    for(const [h,b] of images) if(path===prefix+h+'.png'){events.push('image');return new Response(new Uint8Array(b),{headers:{'content-type':'image/png'}});}
    throw Error('Unexpected fetch');
  };
  return events;
}
it('authenticates the current session and its platform role before Storage', async()=>{
  actor=null; await result(request(),403,unavailable); expect(createServiceRoleClient).not.toHaveBeenCalled();
  actor='ordinary';admin=false;await result(request(),403,unavailable);
  expect(getUser).toHaveBeenCalledTimes(2);expect(globalThis.fetch).not.toHaveBeenCalled();
});
it('refuses other origins, preview hosts, query/body overrides and a different backend',async()=>{
  for(const req of [request('https://example.invalid'),request(origin,url.replace('www.','preview.')),request(origin,url+'?which=other'),request(origin,url,'x=y')]) await result(req,403,unavailable);
  process.env.VERCEL_ENV='preview';await result(request(),403,unavailable);process.env.VERCEL_ENV='production';
  process.env.NEXT_PUBLIC_SUPABASE_URL='https://aaaaaaaaaaaaaaaaaaaa.supabase.co';await result(request(),503,unavailable);
  expect(getUser).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
});
it('reads and validates every object afresh and returns only the fixed inventory',async()=>{
  const events=serve(library());const pass=['bucket','catalog',...Array(11).fill('image'),'bucket'];
  await result(request(),200,success);await result(request(),200,success);expect(events).toEqual([...pass,...pass]);
});
it('accepts a native empty form even when the runtime wraps it in a body stream',async()=>{
  serve(library());
  await result(new Request(url,{method:'POST',headers:{origin},body:new URLSearchParams()}),200,success);
});
it('rejects a valid pinned but differently sized catalog without returning live counts',async()=>{
  const f=library(); f.catalog.curatedStars.pop();serve(f);await result(request(),503,unavailable);
});
it('rejects a hash-correct invalid PNG at the last read',async()=>{
  const events=serve(library(true));await result(request(),503,unavailable);expect(events.filter(e=>e==='image')).toHaveLength(11);
});
it('requires a real pin and canonical catalog before any image fetch',async()=>{
  const e=serve(library(),s=>s+' ');await result(request(),503,unavailable);expect(e).toEqual(['bucket','catalog']);
  delete process.env.HLT_APPROVED_ART_CATALOG_SHA256;await result(request(),503,unavailable);expect(e).toHaveLength(2);
});
