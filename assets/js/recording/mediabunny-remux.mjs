import {Input,CustomSource,WEBM,Output,WebMOutputFormat,StreamTarget,
  EncodedPacketSink,EncodedVideoPacketSource,EncodedAudioPacketSource,RECORDING_METADATA_PATCH}
  from '../../vendor/recording/mediabunny.mjs';
import {ChunkSource} from './journal-source.mjs';
import {repairVideoTimestamps} from './timestamp-repair.mjs';
export {ChunkSource};

// Opus packets carry their actual sample duration; container timestamp gaps are
// not audio durations. This also supplies the last packet's missing duration.
function opusDuration(data){
  if(!data.length)throw Error('Empty Opus packet');
  const config=data[0]>>3,code=data[0]&3;
  const count=code===0?1:code<3?2:data[1]&63;
  const frameMs=config>=16?2.5*2**(config&3):config>=12?10*2**(config&1):[10,20,40,60][config&3];
  if(!count||frameMs*count>120)throw Error('Invalid Opus frame duration');return frameMs*count/1000;
}

// Copy encoded packets; no decoder, encoder, WebCodecs, or whole-file buffer.
export async function remuxWebM(source,writer,{timestampPolicy='preserve',maxShiftMs=2,onVideoTime}={}){
  if(!['preserve','bounded-video-ms-v1'].includes(timestampPolicy))throw Error('Unknown timestamp policy');
  const timestampRepair={policy:timestampPolicy};
  const io={input_cache_limit_bytes:2*1024*1024,output_chunk_bytes:1024*1024,
    max_source_request_bytes:0,max_output_write_bytes:0,source_bytes_read:0};
  const input=new Input({formats:[WEBM],source:new CustomSource({
    getSize:()=>source.size,maxCacheSize:2*1024*1024,prefetchProfile:'none',
    read:(start,end)=>{
      const size=end-start;io.max_source_request_bytes=Math.max(io.max_source_request_bytes,size);
      if(size>8*1024*1024)throw Error('Media parser read exceeds the 8 MiB safety limit');
      return new ReadableStream({
      async pull(controller){
        try{
          const length=Math.min(1024*1024,end-start);
          controller.enqueue((await source.read(start,length)).slice());start+=length;io.source_bytes_read+=length;
          if(start===end)controller.close();
        }catch(error){controller.error(error);}
      }
      });
    }
  })});
  let bytes=0,clusters=0;
  const output=new Output({format:new WebMOutputFormat({onCluster:()=>{clusters++;}}),
    target:new StreamTarget(new WritableStream({async write(chunk){
      io.max_output_write_bytes=Math.max(io.max_output_write_bytes,chunk.data.length);
      await writer.seek(chunk.position);await writer.write(chunk.data);
      bytes=Math.max(bytes,chunk.position+chunk.data.length);
    }}),{chunked:true,chunkSize:1024*1024})});
  try{
    const tracks=await input.getTracks();
    if(tracks.filter(t=>t.type==='video').length!==1||tracks.filter(t=>t.type==='audio').length>1||
      tracks.some(t=>!['video','audio'].includes(t.type)))throw Error('Expected one video track and at most one audio track');
    const states=[];
    for(const track of tracks){
      const codec=await track.getCodec();
      if(!(track.type==='video'?['vp8','vp9']:['opus']).includes(codec))throw Error('Unsupported recording codec: '+codec);
      const config=await track.getDecoderConfig();if(!config)throw Error('Incomplete track configuration');
      const target=track.type==='video'?new EncodedVideoPacketSource(codec):new EncodedAudioPacketSource(codec);
      const decoderDelay=track.type==='audio'?await track.getDecoderDelay():null;
      if(track.type==='video')output.addVideoTrack(target);else output.addAudioTrack(target,{decoderDelay:decoderDelay??undefined});
      const sink=new EncodedPacketSink(track);
      let iterator=sink.packets()[Symbol.asyncIterator]();
      if(track.type==='video'&&timestampPolicy!=='preserve'){
        if(codec!=='vp8')throw Error('Bounded timestamp repair is only qualified for VP8');
        iterator=repairVideoTimestamps(iterator,timestampRepair,{maxShiftMs});
      }
      states.push({track,target,config,decoderDelay,iterator,next:await iterator.next(),count:0,keyframes:0,last:-1,end:0});
    }
    await output.start();
    while(states.some(s=>!s.next.done)){
      const state=states.filter(s=>!s.next.done).sort((a,b)=>a.next.value.timestamp-b.next.value.timestamp)[0];
      let packet=state.next.value;
      const duration=state.track.type==='audio'?opusDuration(packet.data):packet.duration||1/30;
      if(duration!==packet.duration)packet=packet.clone({duration});
      await state.target.add(packet,state.count?undefined:{decoderConfig:state.config});
      if(state.track.type==='video')onVideoTime?.(Math.round(packet.timestamp*1000));
      state.count++;if(packet.type==='key')state.keyframes++;
      state.last=packet.timestamp;
      state.end=Math.max(state.end,packet.timestamp+packet.duration-Math.max(0,packet.sideData.discardPadding??0));
      state.next=await state.iterator.next();
    }
    const video=states.find(s=>s.track.type==='video');
    if(!video.count||!video.keyframes)throw Error('No recoverable video keyframe');
    for(const state of states){
      if(!state.count)throw Error('Declared recording track has no recoverable packets');
      state.target.close();
    }
    await output.finalize();await writer.truncate(bytes);await writer.seek(bytes);
    return {bytes,duration_ms:Math.max(...states.map(s=>s.end))*1000,last_video_ms:video.last*1000,
      clusters,keyframes:video.keyframes,samples:Object.fromEntries(states.map(s=>[s.track.id,s.count])),
      video_end_ms:video.end*1000,
      tracks:await Promise.all(states.map(async s=>({number:s.track.id,type:s.track.type,codec:await s.track.getCodec(),decoder_delay_ms:s.decoderDelay===null?null:s.decoderDelay*1000}))),
      io,timestamp_repair:timestampRepair,container_seek_index:'Mediabunny SeekHead and Cues',mode:'mediabunny-encoded-packet-remux',library:'mediabunny@1.66.5',library_patch:RECORDING_METADATA_PATCH};
  }catch(error){await output.cancel().catch(()=>{});throw error;}
  finally{input.dispose();}
}
