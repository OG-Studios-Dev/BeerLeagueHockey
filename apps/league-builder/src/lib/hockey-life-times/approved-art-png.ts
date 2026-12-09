import 'server-only';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';

function fail(message='Invalid approved artwork PNG.'):never {throw Error(message);}
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let c=i;for(let bit=0;bit<8;bit++) c=(c>>>1)^((c&1)?0xedb88320:0);return c>>>0;
});
function crc(bytes:Uint8Array){let c=0xffffffff;for(const b of bytes) c=(c>>>8)^crcTable[(c^b)&255];return (c^0xffffffff)>>>0;}
/** Approved output format: one noninterlaced 8-bit RGB image, not a general PNG decoder. */
export function validatePngContent(bytes:Uint8Array,a:{outputBytes:number;outputSha256:string;width:number;height:number}):void {
  const b=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(b.length!==a.outputBytes || b.length>16*1024*1024 || createHash('sha256').update(b).digest('hex')!==a.outputSha256 ||
    b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a') fail('Approved artwork bytes/hash mismatch.');
  if(!Number.isInteger(a.width) || !Number.isInteger(a.height) || a.width<1 || a.height<1 || a.width>4096 || a.height>4096) fail();
  let pos=8,chunks=0,header=false,palette=false,end=false,endedData=false;const data:Buffer[]=[];
  while(pos<b.length) {
    if(++chunks>4096 || pos+12>b.length) fail();
    const n=b.readUInt32BE(pos);if(pos+12+n>b.length) fail();
    const type=b.toString('latin1',pos+4,pos+8),chunk=b.subarray(pos+8,pos+8+n);
    if(!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type) || crc(b.subarray(pos+4,pos+8+n))!==b.readUInt32BE(pos+8+n)) fail();
    if(!header && type!=='IHDR') fail();
    if(type==='IHDR') {
      if(header || n!==13 || chunk.readUInt32BE(0)!==a.width || chunk.readUInt32BE(4)!==a.height || chunk[8]!==8 || chunk[9]!==2 || chunk[10]!==0 || chunk[11]!==0 || chunk[12]!==0) fail();
      header=true;
    } else if(type==='PLTE') {
      if(palette || data.length || !n || n%3 || n>768) fail();palette=true;
    } else if(type==='IDAT') {if(endedData) fail();data.push(chunk);}
    else if(type==='IEND') {if(n || !data.length || pos+12!==b.length) fail();end=true;}
    else {if(data.length) endedData=true;if(type[0]===type[0].toUpperCase() || ['acTL','fcTL','fdAT'].includes(type)) fail();}
    pos+=12+n;
  }
  if(!end) fail();
  const row=a.width*3+1, size=row*a.height, compressed=Buffer.concat(data);
  // Node returns {buffer,engine} with info:true; older Node typings declare only Buffer.
  const {buffer,engine}=inflateSync(compressed,{maxOutputLength:size,info:true}) as unknown as {buffer:Buffer;engine:{bytesWritten:number}};
  if(buffer.length!==size || engine.bytesWritten!==compressed.length) fail();
  for(let y=0;y<a.height;y++) if(buffer[y*row]>4) fail();
}
