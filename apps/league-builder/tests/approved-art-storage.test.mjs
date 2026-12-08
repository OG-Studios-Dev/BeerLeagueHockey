import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const key='not-a-real-service-key', origin='https://abcdefghijklmnopqrst.supabase.co';
const bucket='newspaper-media-private', base=origin+'/storage/v1', folder=base+'/object/'+bucket+'/reviewed-art/v1/';
function scenario() {
  const bytes=Buffer.from('synthetic transport only'), h=sha(bytes);
  const raw=JSON.stringify({assets:[{outputSha256:h,outputBytes:bytes.length}],teamAssets:[],curatedStars:[]});
  const cfg={projectUrl:origin,serviceKey:key,pin:sha(raw)};
  const data=new Map([[base+'/bucket/'+bucket,[JSON.stringify({id:bucket,public:false}),'application/json']],
    [folder+cfg.pin+'.json',[raw,'application/json']], [folder+h+'.png',[bytes,'image/png']]]);
  const calls=[];const fetcher=async(url,init)=>{calls.push(url); assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');
    assert.equal(init.headers.apikey,key);assert.equal(init.headers.Authorization,'Bearer '+key);assert.ok(init.signal instanceof AbortSignal);
    const [b,type]=data.get(url)??[null,'application/json']; return new Response(b,{status:b===null?404:200,headers:{'content-type':type}});};
  const parse=b=>JSON.parse(b), png=()=>{};
  return {cfg,data,fetcher,parse,png,calls,h,bytes,raw};
}
const moduleURL=new URL('../src/lib/hockey-life-times/approved-art-storage.ts',import.meta.url);
async function load(){return import(moduleURL.href);}
test('reads only the private bucket and pinned objects, using authenticated GETs',async()=>{
  const api=await load().catch(e=>{if(e.code==='ERR_MODULE_NOT_FOUND')return {};throw e;});
  assert.equal(typeof api.loadPinnedArtStorage,'function','bounded private Storage reader is missing');
  const s=scenario();const out=await api.loadPinnedArtStorage(s.cfg,s.parse,s.png,s.fetcher);
  assert.deepEqual(out.catalog,s.parse(s.raw));assert.deepEqual(out.images.get(s.h),s.bytes);
  assert.deepEqual(s.calls,[base+'/bucket/'+bucket,folder+s.cfg.pin+'.json',folder+s.h+'.png',base+'/bucket/'+bucket]);
});const refusal={message:'Approved artwork catalog unavailable or untrusted.'};
test('refuses invalid pins, schemes, non-project origins and key before transport',async t=>{
 const {loadPinnedArtStorage:load}=await import(moduleURL.href);
 for(const [k,v] of [['pin',undefined],['pin','../not-a-pin'],['pin','0'.repeat(63)+'\n'],['projectUrl',origin+'/'],['projectUrl',origin+'@other.example'],['projectUrl','http://localhost'],['projectUrl',origin+'\n'],['serviceKey','']])
  await t.test(k+':'+String(v),async()=>{const s=scenario();await assert.rejects(load({...s.cfg,[k]:v},s.parse,s.png,s.fetcher),refusal);assert.equal(s.calls.length,0);});
});
test('rejects before the first image on missing, public, wrong or ambiguous input',async t=>{
 const {loadPinnedArtStorage:load}=await import(moduleURL.href);
 for(const [name,edit] of Object.entries({
  'absent bucket':s=>s.data.delete(base+'/bucket/'+bucket),
  'public bucket':s=>s.data.set(base+'/bucket/'+bucket,[JSON.stringify({id:bucket,public:true}),'application/json']),
  'other bucket':s=>s.data.set(base+'/bucket/'+bucket,[JSON.stringify({id:'other',public:false}),'application/json']),
  'no proof of privacy':s=>s.data.set(base+'/bucket/'+bucket,[JSON.stringify({id:bucket}),'application/json']),
  'oversized bucket metadata':s=>s.data.set(base+'/bucket/'+bucket,[' '.repeat(32769),'application/json']),
  'absent catalogue':s=>s.data.delete(folder+s.cfg.pin+'.json'),
  'bad catalogue MIME':s=>s.data.set(folder+s.cfg.pin+'.json',[s.raw,'text/html']),
  'unmatched pin':s=>s.data.set(folder+s.cfg.pin+'.json',[s.raw+' ','application/json']),
  'oversized catalog':s=>s.data.set(folder+s.cfg.pin+'.json',[' '.repeat(1024*1024+1),'application/json']),
  'traversal':s=>{s.parse=()=>({assets:[{outputSha256:'../foreign',outputBytes:2}],teamAssets:[],curatedStars:[]});},
  'too many entries':s=>{s.parse=()=>({assets:Array(257).fill({outputSha256:s.h,outputBytes:1}),teamAssets:[],curatedStars:[]});},
  'duplicate':s=>{s.parse=()=>({assets:Array(2).fill({outputSha256:s.h,outputBytes:1}),teamAssets:[],curatedStars:[]});},
  'per-image budget':s=>{s.parse=()=>({assets:[{outputSha256:s.h,outputBytes:16*1024*1024+1}],teamAssets:[],curatedStars:[]});},
  'total budget':s=>{s.parse=()=>({assets:Array.from({length:5},(_,i)=>({outputSha256:sha(String(i)),outputBytes:16*1024*1024})),teamAssets:[],curatedStars:[]});},
 }))await t.test(name,async()=>{const s=scenario();edit(s);await assert.rejects(load(s.cfg,s.parse,s.png,s.fetcher),refusal);assert.equal(s.calls.some(k=>k.endsWith('.png')),false);});
});
test('requires complete exact private object streams even for unused rows; no retry',async t=>{
 const {loadPinnedArtStorage:load}=await import(moduleURL.href);
 for(const name of ['missing','wrong MIME','changed bytes','oversize','truncated','declared short','redirect','partial','read error','PNG validator refusal','bucket goes public'])await t.test(name,async()=>{
   const s=scenario();let checks=0;const transport=async(url,init)=>{
     const res=await s.fetcher(url,init);if(!url.endsWith('.png')){if(url===base+'/bucket/'+bucket && ++checks===2 && name==='bucket goes public')return Response.json({id:bucket,public:true});return res;}
     if(name==='read error')throw Error('private upstream debug detail must not escape');
     if(name==='PNG validator refusal')s.png=()=>{throw Error('private decode detail');};
     return new Response(name==='missing'?null:name==='oversize'?Buffer.concat([s.bytes,s.bytes]):name==='truncated'?s.bytes.subarray(1):name==='changed bytes'?Buffer.alloc(s.bytes.length):s.bytes,
      {status:name==='missing'?404:name==='redirect'?307:name==='partial'?206:200,headers:{'content-type':name==='wrong MIME'?'image/svg+xml':'image/png',...(name==='declared short'?{'content-length':String(s.bytes.length-1)}:{})}});
   };
   await assert.rejects(load(s.cfg,s.parse,(b,r)=>s.png(b,r),transport),refusal);assert.equal(s.calls.filter(k=>k.endsWith('.png')).length,1);
 });
});
test('an aborted pending stream cancels its reader; no object or callback after cancellation',async()=>{
 const {loadPinnedArtStorage:load}=await import(moduleURL.href),s=scenario(),controller=new AbortController();let resolveStart,cancel=0;
 const started=new Promise(r=>resolveStart=r);const task=load(s.cfg,s.parse,s.png,async()=>new Response(new ReadableStream({pull(){resolveStart();},cancel(){cancel++;}}),{headers:{'content-type':'application/json'}}),controller.signal);
 await started;controller.abort();await assert.rejects(task,refusal);assert.equal(cancel,1);
});
