import 'server-only';
import { createHash } from 'node:crypto';

const SOURCE_PREFIX='https://ntplczcmhvfkijjxavdl.supabase.co/storage/v1/object/public/';
function sourceObject(raw:unknown) {
  if(typeof raw!=='string' || raw.length>8192 || !raw.startsWith(SOURCE_PREFIX))throw Error('INVALID_PHOTO_INTAKE');
  const [bucket,...parts]=raw.slice(SOURCE_PREFIX.length).split('/');
  if ((bucket!=='player-avatars' && bucket!=='player-photos') || !parts.length ||
      parts.some(p=>!p || p==='.' || p==='..' || /[^a-zA-Z0-9_.-]/.test(p)))throw Error('INVALID_PHOTO_INTAKE');
  return {bucket,key:parts.join('/')};
}

/** Versioned artwork-only projection. Never add these fields to canonical fact digests. */
interface TeamColourSource {
  leagueId: string;
  teamId: string;
  primaryColor: string;
  secondaryColor: string;
}
interface TeamJerseyPalette extends TeamColourSource {
  schemaVersion: 1;
  policyVersion: 'hockey-life-team-kit-v1';
  bodyColor: string;
  trimColor: string;
}
function resolveTeamJerseyPalette(source: TeamColourSource): TeamJerseyPalette {
  if (!source || typeof source.leagueId !== 'string' || !source.leagueId.trim()
    || typeof source.teamId !== 'string' || !source.teamId.trim()) throw new Error('Missing authoritative league/team identity for artwork.');
  for (const colour of [source.primaryColor, source.secondaryColor]) {
    if (typeof colour !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(colour)) throw new Error('Missing or invalid authoritative team colour.');
  }
  const override = source.leagueId === 'd6e55507-6eae-4d94-978c-47c6c30a36f1'
    && source.teamId === '093f611c-0cdc-4509-afde-9c661b5833c9';
  return {schemaVersion:1, policyVersion:'hockey-life-team-kit-v1', leagueId:source.leagueId,
    teamId:source.teamId, primaryColor:source.primaryColor, secondaryColor:source.secondaryColor,
    bodyColor:override ? '#000000' : source.primaryColor.toUpperCase(),
    trimColor:override ? source.primaryColor.toUpperCase() : source.secondaryColor.toUpperCase()};
}

// Rows are returned intact (including historical receipts) for exact stored-edition membership.
interface ApprovedBase {
  playerId:string; sourcePhotoUrl:string; provenance:string; styleVersion:string; approvalReceiptSha256:string;
  outputBytes:number; outputSha256:string; outputMime:'image/png'; width:number; height:number;
  privatePath:string; publicPath:string; publicUrl:string;
}
interface TeamBinding {teamJersey:TeamJerseyPalette; teamJerseySha256:string}
interface LegacyGame extends ApprovedBase {side:'left'|'right'; sourcePhotoSha256:string}
interface TeamGame extends LegacyGame, TeamBinding {framePolicy:string}
type ApprovedGameAsset=LegacyGame | TeamGame | (TeamGame & {identityPortraitSnapshotSha256:string});
interface ApprovedCuratedStarAsset extends ApprovedBase, TeamBinding {
  provenance:'curated-team-star-artwork-v1'; identityPortraitSnapshotSha256:string;
}
interface Catalog {version:1;assets:ApprovedGameAsset[];teamAssets:ApprovedGameAsset[];curatedStars:ApprovedCuratedStarAsset[]}
const bad=():never=>{throw Error('Approved artwork catalog unavailable or untrusted.');};
function check(value:unknown):asserts value {if(!value) bad();}
const digest=(b:Buffer|string)=>createHash('sha256').update(b).digest('hex');
const hash=(v:unknown):v is string=>typeof v==='string' && v.length===64 && /^[a-f0-9]+$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string' && v.length===36 && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const obj=(v:unknown):v is Record<string,unknown>=>!!v && typeof v==='object' && !Array.isArray(v);
const boundedText=(v:unknown)=>typeof v==='string' && v.trim().length>0 && v.length<=256;
const size=(v:unknown,limit:number):v is number=>typeof v==='number' && Number.isSafeInteger(v) && v>=1 && v<=limit;
const perFile=16*1024*1024;
// Compare JSON data, not realm-local Object prototypes. Do not invoke toJSON or getters.
function sameJson(left:unknown,right:unknown):boolean {
  if(left===right) return true;
  if(!left || !right || typeof left!=='object' || typeof right!=='object' || Array.isArray(left)!==Array.isArray(right)) return false;
  const proto=Object.getPrototypeOf(right);
  if(!Array.isArray(right) && proto!==null && (Object.getPrototypeOf(proto)!==null || Reflect.ownKeys(proto).some(k=>!Object.hasOwn(Object.prototype,k)))) return false;
  const keys=Reflect.ownKeys(left);
  return keys.length===Reflect.ownKeys(right).length && keys.every(k=>{
    const d=Object.getOwnPropertyDescriptor(right,k);
    return !!d && 'value' in d && sameJson(Reflect.get(left,k),d.value);
  });
}
function freeze(value:unknown,depth=0):void {
  check(depth<=8);
  if(value && typeof value==='object') {
    for(const [k,v] of Object.entries(value)) {
      check(k!=='__proto__' && k!=='constructor' && k!=='prototype'); freeze(v,depth+1);
    }
    Object.freeze(value);
  }
}
export function parseCatalog(bytes:Buffer):Catalog {
  const c:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  // Require the exact compact UTF-8 JSON serialization; never accept shadowed duplicate keys.
  check(Buffer.from(JSON.stringify(c),'utf8').equals(bytes));
  check(obj(c) && c.version===1 && Object.keys(c).sort().join(',')==='assets,curatedStars,teamAssets,version');
  const seenHash=new Set<string>(), stars=new Set<string>(); let length=0, expanded=0;
  for(const group of ['assets','teamAssets','curatedStars'] as const) {
    const rows=c[group];check(Array.isArray(rows));
    const pairs=new Map<string,Record<string,unknown>[]>();
    for(const a of rows) {
      check(obj(a) && uuid(a.playerId) && boundedText(a.provenance) && boundedText(a.styleVersion));
      sourceObject(a.sourcePhotoUrl);
      check(hash(a.approvalReceiptSha256) && hash(a.outputSha256) && !seenHash.has(a.outputSha256));seenHash.add(a.outputSha256);
      check(a.outputMime==='image/png' && size(a.outputBytes,perFile) && size(a.width,4096) && size(a.height,4096));
      length+=a.outputBytes;expanded+=(1+a.width*3)*a.height;
      check(seenHash.size<=256 && length<=64*1024*1024 && expanded<=256*1024*1024);
      check(a.privatePath===`outputs/v1/${a.outputSha256}.png` && a.publicPath===`approved/v1/${a.outputSha256}.png` && a.publicUrl===SOURCE_PREFIX+'newspaper-media-public/'+a.publicPath);
      for(const [k,v] of Object.entries(a)) if(k.endsWith('Sha256')) check(hash(v));
      if(group!=='assets') {
        check(obj(a.teamJersey) && uuid(a.teamJersey.leagueId) && uuid(a.teamJersey.teamId));
        const palette=resolveTeamJerseyPalette(a.teamJersey as unknown as TeamJerseyPalette);
        check(sameJson(a.teamJersey,palette) && a.teamJerseySha256===digest(JSON.stringify(palette)));
      } else check(!('teamJersey' in a) && !('teamJerseySha256' in a));
      if(group==='curatedStars') {
        check(hash(a.sourceArtifactSha256) && hash(a.approvedPreviewSha256));
        const key=JSON.stringify([a.playerId,a.sourcePhotoUrl,a.teamJerseySha256]);
        check(a.provenance==='curated-team-star-artwork-v1' && !('side' in a) && hash(a.identityPortraitSnapshotSha256) && !stars.has(key));stars.add(key);
      } else {
        check(a.provenance!=='curated-team-star-artwork-v1' && a.provenance!=='team-jersey-generated-v1' && (a.side==='left'||a.side==='right') && hash(a.sourcePhotoSha256));
        if(group==='teamAssets') check(boundedText(a.framePolicy));
        const key=JSON.stringify([a.playerId,a.sourcePhotoUrl,a.teamJerseySha256]);
        const pair=pairs.get(key)??[];check(pair.length<2);pair.push(a);pairs.set(key,pair);
      }
    }
    for(const pair of pairs.values()) {
      const [a,b]=pair;
      check(pair.length===2 && a.side!==b.side && a.provenance===b.provenance && a.styleVersion===b.styleVersion &&
        a.framePolicy===b.framePolicy && a.sourcePhotoSha256===b.sourcePhotoSha256 && a.identityPortraitSnapshotSha256===b.identityPortraitSnapshotSha256);
    }
  }
  freeze(c); return c as unknown as Catalog;
}
