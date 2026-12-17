// Narrow native-MediaRecorder WebM duration fix. It does not transcode or build
// a seek index. Refuse indexed/CRC/finite segments rather than corrupt offsets.
function vint(bytes,offset,id=false){
  const first=bytes[offset];if(!first)throw Error('Invalid EBML integer');
  let length=1,mask=128;while(!(first&mask)){length++;mask>>=1;}
  if(length>8||offset+length>bytes.length)throw Error('Truncated EBML integer');
  let value=BigInt(id?first:first&(mask-1));
  for(let i=1;i<length;i++)value=value*256n+BigInt(bytes[offset+i]);
  return {length,value,unknown:!id&&value===(1n<<BigInt(7*length))-1n};
}
function element(bytes,offset){
  const id=vint(bytes,offset,true),size=vint(bytes,offset+id.length);
  return {id:Number(id.value),offset,sizeOffset:offset+id.length,sizeLength:size.length,
    data:offset+id.length+size.length,size:Number(size.value),unknown:size.unknown};
}
function encodeSize(value,length){
  if(BigInt(value)>=(1n<<BigInt(7*length))-1n)throw Error('Info size requires a wider header');
  let n=BigInt(value)|(1n<<BigInt(7*length));const result=new Uint8Array(length);
  for(let i=length-1;i>=0;i--){result[i]=Number(n&255n);n>>=8n;}return result;
}
export function durationPrefix(bytes,durationMs){
  if(!Number.isFinite(durationMs)||durationMs<=0)throw Error('Invalid recording duration');
  const header=element(bytes,0);
  if(header.id!==0x1a45dfa3)throw Error('Not EBML');
  const segment=element(bytes,header.data+header.size);
  if(segment.id!==0x18538067||!segment.unknown)throw Error('Expected a streaming WebM segment');
  let info;
  for(let offset=segment.data;offset<bytes.length;){
    const e=element(bytes,offset);
    if([0x114d9b74,0x1c53bb6b].includes(e.id))throw Error('Indexed WebM is outside this duration fix');
    if(e.id===0x1549a966){info=e;break;}
    if(e.unknown||e.data+e.size>bytes.length)break;offset=e.data+e.size;
  }
  if(!info||info.unknown||info.data+info.size>bytes.length)throw Error('Info is outside the bounded header');
  let scale=1000000,duration;
  for(let offset=info.data;offset<info.data+info.size;){
    const e=element(bytes,offset);
    if(e.id===0xbf)throw Error('CRC-protected Info is outside this duration fix');
    if(e.unknown||e.data+e.size>info.data+info.size)throw Error('Invalid Info child');
    if(e.id===0x2ad7b1){scale=0;for(const b of bytes.slice(e.data,e.data+e.size))scale=scale*256+b;}
    if(e.id===0x4489)duration=e;
    offset=e.data+e.size;
  }
  if(scale<=0)throw Error('Invalid timestamp scale');
  const ticks=durationMs*1000000/scale;
  if(duration){
    const result=bytes.slice();const view=new DataView(result.buffer);
    if(duration.size===8)view.setFloat64(duration.data,ticks);
    else if(duration.size===4)view.setFloat32(duration.data,ticks);
    else throw Error('Unsupported Duration width');
    return {bytes:result,added:0,mode:'updated-duration'};
  }
  const extra=new Uint8Array(11);extra.set([0x44,0x89,0x88]);new DataView(extra.buffer).setFloat64(3,ticks);
  const end=info.data+info.size,result=new Uint8Array(bytes.length+extra.length);
  result.set(bytes.slice(0,end));result.set(extra,end);result.set(bytes.slice(end),end+extra.length);
  result.set(encodeSize(info.size+extra.length,info.sizeLength),info.sizeOffset);
  return {bytes:result,added:extra.length,mode:'inserted-duration'};
}
