// Browser-local, bounded-memory remux/repair for native VP8/VP9 + Opus WebM.
// Encoded payloads are copied, never transcoded. Unsupported layouts fail closed.
const ID = {EBML:0x1a45dfa3,SEGMENT:0x18538067,SEEK:0x114d9b74,INFO:0x1549a966,
  TRACKS:0x1654ae6b,CLUSTER:0x1f43b675,CUES:0x1c53bb6b,CRC:0xbf,VOID:0xec};
const top = new Set([...Object.values(ID),0x1254c367,0x1043a770,0x1941a469]);
const concat = parts => {
  const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let offset=0;
  for(const part of parts){out.set(part,offset);offset+=part.length;}return out;
};
function vint(bytes,offset,id=false){
  const first=bytes[offset];if(!first)throw Error('Invalid EBML integer');
  let length=1,mask=128;while(!(first&mask)){length++;mask>>=1;}
  if(length>(id?4:8)||offset+length>bytes.length)throw Error('Truncated EBML integer');
  let value=BigInt(id?first:first&(mask-1));
  for(let i=1;i<length;i++)value=value*256n+BigInt(bytes[offset+i]);
  const unknown=!id&&value===(1n<<BigInt(7*length))-1n;
  if(!unknown&&value>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Oversized EBML integer');
  return {value:unknown?null:Number(value),length,unknown};
}
function header(bytes,offset=0){
  const id=vint(bytes,offset,true),size=vint(bytes,offset+id.length);
  const data=offset+id.length+size.length;
  return {id:id.value,offset,data,size:size.value,end:size.unknown?null:data+size.value,unknown:size.unknown};
}
function uint(value,width){
  if(!Number.isSafeInteger(value)||value<0)throw Error('Invalid unsigned EBML value');
  let n=BigInt(value);width||=Math.max(1,Math.ceil(Math.log2(value+1)/8));
  const bytes=new Uint8Array(width);for(let i=width-1;i>=0;i--){bytes[i]=Number(n&255n);n>>=8n;}
  if(n)throw Error('Unsigned EBML overflow');return bytes;
}
function size(value,width=8){
  if(BigInt(value)>=(1n<<BigInt(width*7))-1n)throw Error('EBML size overflow');
  const bytes=uint(value,width);bytes[0]|=1<<(8-width);return bytes;
}
export function element(id,data,width=8){return concat([uint(id),size(data.length,width),data]);}
function unsigned(bytes){let n=0;for(const b of bytes)n=n*256+b;if(!Number.isSafeInteger(n))throw Error('Oversized value');return n;}
function fields(bytes){
  const result=[];for(let at=0;at<bytes.length;){const e=header(bytes,at);
    if(e.unknown||e.end>bytes.length)throw Error('Incomplete metadata element');result.push(e);at=e.end;}
  return result;
}
function padding(total){
  if(total===0)return new Uint8Array();
  for(let width=1;width<=8;width++){const payload=total-1-width;
    if(payload>=0&&BigInt(payload)<(1n<<BigInt(7*width))-1n)return element(ID.VOID,new Uint8Array(payload),width);}
  throw Error('Cannot pad SeekHead');
}

import {ChunkSource as JournalSource} from './journal-source.mjs';
export class ChunkSource extends JournalSource {
  static async open(count,get){
    return Object.setPrototypeOf(await JournalSource.open(count,get),ChunkSource.prototype);
  }
  async header(at){
    const h=header(await this.read(at,Math.min(12,this.size-at)));
    return {...h,offset:at,data:at+h.data,end:h.unknown?null:at+h.end};
  }
}

function trackInfo(bytes){
  const tracks=[];
  for(const entry of fields(bytes).filter(e=>e.id===0xae)){
    const body=bytes.subarray(entry.data,entry.end),track={};
    for(const e of fields(body)){
      const value=body.subarray(e.data,e.end);
      if(e.id===0xd7)track.number=unsigned(value);
      if(e.id===0x83)track.type=unsigned(value);
      if(e.id===0x86)track.codec=new TextDecoder().decode(value);
      if(e.id===0x23e383)track.default_ns=unsigned(value);
      if(e.id===0x56aa)track.delay_ns=unsigned(value);
      if(e.id===0x6d80)throw Error('Encrypted tracks are outside this remuxer');
    }
    if(!track.number||![1,2].includes(track.type)||!['V_VP8','V_VP9','A_OPUS'].includes(track.codec))throw Error('Unsupported WebM track');
    tracks.push(track);
  }
  if(tracks.filter(t=>t.type===1).length!==1||tracks.filter(t=>t.type===2).length>1||new Set(tracks.map(t=>t.number)).size!==tracks.length)throw Error('Expected one video track and at most one audio track');
  return tracks;
}
function opusMs(bytes){
  if(!bytes.length)throw Error('Empty Opus packet');
  const config=bytes[0]>>3,code=bytes[0]&3;
  const count=code===0?1:code<3?2:bytes[1]&63;
  const duration=config>=16?2.5*2**(config&3):config>=12?10*2**(config&1):[10,20,40,60][config&3];
  if(!count||duration*count>120)throw Error('Invalid Opus duration');return duration*count;
}

export async function remuxWebM(source,writer){
  let position=0;
  const write=async data=>{await writer.write(data);position+=data.size??data.length;};
  const copy=async(start,length)=>{
    for(let at=start;at<start+length;){const n=Math.min(1048576,start+length-at);
      await write((await source.read(at,n)).slice());at+=n;}
  };
  const root=await source.header(0);
  if(root.id!==ID.EBML||root.unknown||root.size>4096||root.end>source.size)throw Error('Expected complete WebM EBML header');
  const rootBytes=await source.read(root.data,root.size);
  const doc=fields(rootBytes).find(e=>e.id===0x4282);
  if(!doc||new TextDecoder().decode(rootBytes.subarray(doc.data,doc.end))!=='webm')throw Error('Not a WebM document');
  const segment=await source.header(root.end);
  if(segment.id!==ID.SEGMENT)throw Error('Missing WebM Segment');
  const limit=Math.min(segment.end??source.size,source.size);
  let at=segment.data,info,tracks,trackBytes,scale=1000000;
  while(at<limit){
    const e=await source.header(at);
    if(e.id===ID.CLUSTER)break;
    if(e.unknown||e.end>limit||e.size>1048576)throw Error('Incomplete or oversized WebM metadata');
    if(e.id===ID.INFO){if(info)throw Error('Repeated Info');info=(await source.read(e.data,e.size)).slice();}
    if(e.id===ID.TRACKS){if(tracks)throw Error('Repeated Tracks');trackBytes=(await source.read(e.data,e.size)).slice();tracks=trackInfo(trackBytes);}
    at=e.end;
  }
  if(!info||!tracks)throw Error('Missing complete Info/Tracks');
  const infoFields=fields(info);
  const scaling=infoFields.find(e=>e.id===0x2ad7b1);if(scaling)scale=unsigned(info.subarray(scaling.data,scaling.end));
  if(!scale)throw Error('Invalid timestamp scale');
  const cleanInfo=concat(infoFields.filter(e=>e.id!==0x4489&&e.id!==ID.CRC).map(e=>info.subarray(e.offset,e.end)));
  const durationBytes=new Uint8Array(8),durationElement=element(0x4489,durationBytes);
  const newInfo=element(ID.INFO,concat([cleanInfo,durationElement]));
  await copy(0,root.end);
  await write(concat([uint(ID.SEGMENT),size(0)]));const segmentAt=position;
  const reserve=256;await write(padding(reserve));
  const infoAt=position-segmentAt,durationAt=position+12+cleanInfo.length+10;
  await write(newInfo);const tracksAt=position-segmentAt;await write(element(ID.TRACKS,trackBytes));
  const cues=[],counts=Object.fromEntries(tracks.map(t=>[t.number,0]));
  let clusters=0,lastVideo=-1,endTicks=0,incomplete=false,tailBytes=0;
  const byNumber=new Map(tracks.map(t=>[t.number,t]));
  async function block(e,clusterTime,groupDuration,groupKey){
    const bytes=await source.read(e.data,Math.min(16,e.size));
    const number=vint(bytes,0),offset=number.length;
    if(e.size<offset+4)throw Error('Invalid WebM block');
    const track=byNumber.get(number.value);if(!track)throw Error('Unknown block track');
    const relative=(bytes[offset]*256+bytes[offset+1]);
    const time=clusterTime+(relative>32767?relative-65536:relative),flags=bytes[offset+2];
    if(flags&6)throw Error('Laced blocks are outside this native-WebM remuxer');
    const length=groupDuration??(track.type===2?opusMs(bytes.subarray(offset+3))*1000000/scale:(track.default_ns||1000000000/30)/scale);
    endTicks=Math.max(endTicks,time+length-(track.delay_ns||0)/scale);counts[track.number]++;
    if(track.type===1)lastVideo=Math.max(lastVideo,time);
    return {key:track.type===1&&(groupKey??!!(flags&128)),time,track:track.number};
  }
  while(at<limit){
    let e;
    try{e=await source.header(at);}catch(error){if(limit-at<12){incomplete=true;tailBytes=limit-at;break;}throw error;}
    if(e.id!==ID.CLUSTER){
      if(e.unknown||e.end>limit){incomplete=true;tailBytes=limit-at;break;}
      if([ID.CUES,ID.SEEK,ID.CRC,ID.VOID,0x1254c367].includes(e.id)){at=e.end;continue;}
      throw Error('Unexpected top-level WebM element '+e.id.toString(16));
    }
    const clusterEnd=Math.min(e.end??limit,limit),parts=[],clusterCues=[];let child=e.data,time=null,bodySize=0,blocks=0;
    while(child<clusterEnd){
      let c;
      try{c=await source.header(child);}catch(error){if(clusterEnd-child<12){incomplete=true;tailBytes=limit-child;break;}throw error;}
      if(e.unknown&&top.has(c.id)&&c.id!==ID.CRC&&c.id!==ID.VOID)break;
      if(c.unknown||c.end>clusterEnd){incomplete=true;tailBytes=limit-child;break;}
      let sample;
      if(c.id===0xe7){if(time!==null)throw Error('Repeated Cluster Timestamp');time=unsigned(await source.read(c.data,c.size));}
      else if(c.id===0xa3){if(time===null)throw Error('Block precedes Cluster Timestamp');sample=await block(c,time);blocks++;}
      else if(c.id===0xa0){
        if(time===null)throw Error('BlockGroup precedes Timestamp');
        let g=c.data,frame,duration,key=true;
        while(g<c.end){const f=await source.header(g);if(f.unknown||f.end>c.end)throw Error('Invalid complete BlockGroup');
          if(f.id===0xa1)frame=f;if(f.id===0x9b)duration=unsigned(await source.read(f.data,f.size));if(f.id===0xfb)key=false;g=f.end;}
        if(!frame)throw Error('BlockGroup without Block');sample=await block(frame,time,duration,key);blocks++;
      }else if(![ID.CRC,ID.VOID,0xa7,0xab].includes(c.id))throw Error('Unsupported Cluster child '+c.id.toString(16));
      if([0xe7,0xa3,0xa0].includes(c.id)){
        if(sample?.key)clusterCues.push({...sample,relative:bodySize});
        const last=parts.at(-1);
        if(last&&last.start+last.length===c.offset)last.length+=c.end-c.offset;
        else parts.push({start:c.offset,length:c.end-c.offset});bodySize+=c.end-c.offset;
      }
      child=c.end;
    }
    if(blocks){
      const clusterAt=position-segmentAt;await write(concat([uint(ID.CLUSTER),size(bodySize)]));
      for(const part of parts)await copy(part.start,part.length);
      for(const cue of clusterCues)cues.push({...cue,cluster:clusterAt});clusters++;
    }
    if(incomplete)break;
    if(e.end&&e.end>limit){incomplete=true;break;}
    at=e.unknown?child:e.end;if(at<=e.offset)throw Error('Nonadvancing Cluster');
  }
  if(lastVideo<0||!cues.length)throw Error('No recoverable video keyframe');
  const cuesAt=position-segmentAt;
  await write(element(ID.CUES,concat(cues.map(c=>element(0xbb,concat([
    element(0xb3,uint(Math.max(0,c.time))),element(0xb7,concat([
      element(0xf7,uint(c.track)),element(0xf1,uint(c.cluster)),element(0xf0,uint(c.relative))]))]))))));
  const finalSize=position;
  const seeks=element(ID.SEEK,concat([[ID.INFO,infoAt],[ID.TRACKS,tracksAt],[ID.CUES,cuesAt]].map(([id,offset])=>
    element(0x4dbb,concat([element(0x53ab,uint(id)),element(0x53ac,uint(offset))])))));
  if(seeks.length>reserve)throw Error('SeekHead reserve exceeded');
  await writer.seek(segmentAt);await writer.write(concat([seeks,padding(reserve-seeks.length)]));
  await writer.seek(root.end+4);await writer.write(size(finalSize-segmentAt));
  const duration=new Uint8Array(8);new DataView(duration.buffer).setFloat64(0,endTicks);
  await writer.seek(durationAt);await writer.write(duration);
  await writer.truncate(finalSize);await writer.seek(finalSize);
  return {bytes:finalSize,duration_ms:endTicks*scale/1000000,last_video_ms:lastVideo*scale/1000000,
    clusters,keyframes:cues.length,samples:counts,tracks,trimmed_tail:incomplete,trimmed_tail_bytes:tailBytes,
    container_seek_index:'rebuilt SeekHead and video keyframe Cues',mode:'local-streaming-webm-remux'};
}
