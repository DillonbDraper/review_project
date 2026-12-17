import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {command} from '../recording_spike/compose.mjs';
import {qualityPilot} from './quality-pilot.mjs';
import {remuxRecordingFile} from './timestamp-repair-files.mjs';
const path=process.argv[2],r=JSON.parse(await readFile(path,'utf8'));
const suffix=process.env.AUDIO_VALIDATION_SUFFIX||'';assert(/^[a-z0-9-]*$/.test(suffix));
assert.equal(r.result,'captured-awaiting-validation');
const out={date:new Date().toISOString(),result:'running',input:path,scope:r.scope,browsers:[]};
const save=()=>writeFile(path.replace(/\.json$/,`-validation${suffix}.json`),JSON.stringify(out,null,2));
const probe=async file=>JSON.parse((await command('ffprobe',['-v','error','-show_streams','-show_packets','-show_data_hash','sha256',
 '-show_entries','stream=index,codec_type,codec_name,channels,extradata_hash:packet=stream_index,pts_time,dts_time,data_hash,side_data_list','-of','json',file])).stdout);
async function decoded(file,at,channels){
 const pcm=(await command('ffmpeg',['-v','error','-ss',String(at),'-i',file,'-t','0.75','-vn','-ac',String(channels),'-ar','48000','-f','f32le','pipe:1'],{binary:true})).stdout;
 const data=new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength));assert(data.length>24000*channels);
 const ch=Array.from({length:channels},(_,c)=>data.filter((_,i)=>i%channels===c)),mono=ch[0].map((_,i)=>ch.reduce((n,c)=>n+c[i],0)/channels);
 return Object.fromEntries([330,440,660,770].map(f=>[f,{channels:ch.map(s=>qualityPilot(s,f)),mono:qualityPilot(mono,f)}]));
}
try{
 for(const b of r.browsers){
  const row={kind:b.kind,version:b.version,cases:[]};out.browsers.push(row);
  for(const c of b.files){
   const item={label:c.label,channels:c.channels,bitrate:c.bitrate,file:c.path,result:'running',checks:[]};row.cases.push(item);await save();
   const before=await probe(c.path),audio=before.streams.find(s=>s.codec_type==='audio');assert.equal(audio.channels,c.channels,'Native encoder did not honor requested channel count');
   assert.equal(audio.codec_name,'opus');item.native_audio=audio;
   const remuxPath=c.path.replace(/\.webm$/,`-remux${suffix}.webm`);item.remux=await remuxRecordingFile(c.path,remuxPath);
   const after=await probe(remuxPath);
   const decoderTracks=p=>p.streams.map(t=>Object.fromEntries(['index','codec_type','codec_name','channels','extradata_hash'].filter(k=>k in t).map(k=>[k,t[k]])));
   assert.deepEqual(decoderTracks(after),decoderTracks(before));
   // Track interleaving at equal audio/video times is container-specific;
   // encoded decode order must be identical within each track.
   for(const track of before.streams)assert.deepEqual(after.packets.filter(p=>p.stream_index===track.index),before.packets.filter(p=>p.stream_index===track.index));
   item.container_tags={before:before.streams.map(t=>t.tags||{}),after:after.streams.map(t=>t.tags||{})};
   item.packet_payloads_timestamps_config_and_side_data_preserved=true;
   const hash=async file=>(await command('ffmpeg',['-v','error','-i',file,'-map','0:a:0','-c:a','pcm_f32le','-f','hash','-hash','sha256','-'])).stdout.trim();
   item.native_pcm_hash=await hash(c.path);item.remux_pcm_hash=await hash(remuxPath);assert.equal(item.remux_pcm_hash,item.native_pcm_hash);
   item.raw_decode=(await command('ffmpeg',['-v','error','-i',remuxPath,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(item.raw_decode.trim(),'');
   // Browser storage preparation precedes each encoder's start. Use the saved
   // audio timeline, not the earlier graph/driver wall clock, near EOF.
   const audioPackets=before.packets.filter(p=>p.stream_index===audio.index),firstAudio=Number(audioPackets[0].pts_time),lastAudio=Number(audioPackets.at(-1).pts_time);
   item.first_audio_timestamp_s=firstAudio;item.last_audio_timestamp_s=lastAudio;
   const ats=[Math.max(1,firstAudio+.25),...b.samples.map(samples=>samples.find(s=>s.label===c.label).at_ms/1000),lastAudio-1]
    .filter(t=>t>=firstAudio+.1&&t+.8<lastAudio).filter((t,i,a)=>a.indexOf(t)===i);
   for(const at of ats){const pilots=await decoded(remuxPath,at,c.channels);item.checks.push({at_s:at,pilots});}
   item.mono_host_min=Math.min(...item.checks.map(s=>s.pilots[440].mono.amplitude));
   item.mono_guest_min=Math.min(...item.checks.map(s=>s.pilots[660].mono.amplitude));
   item.mono_fold_pass=item.mono_host_min>.006&&item.mono_guest_min>.006;
   item.voice_present_each_channel=item.checks.every(s=>[440,660].every(f=>s.pilots[f].channels.every(p=>p.amplitude>.006&&p.amplitude<.022)));
   item.source_present=item.checks.every(s=>[330,770].every(f=>s.pilots[f].mono.amplitude>.003));
   item.stereo_separation_pass=c.channels===2?item.checks.every(s=>s.pilots[330].channels[0].amplitude>.006&&s.pilots[330].channels[1].amplitude<.003&&s.pilots[770].channels[1].amplitude>.006&&s.pilots[770].channels[0].amplitude<.003):null;
   if(c.channels===1){assert(item.mono_fold_pass&&item.voice_present_each_channel&&item.source_present,'Mono candidate lost a voice or source');
    // Also exercise the common player operation of expanding mono to stereo.
    const stereo=await decoded(remuxPath,Math.max(1,b.end.elapsed_ms/1000-3),2);
    item.mono_upmixed_stereo=stereo;assert([440,660].every(f=>stereo[f].channels.every(p=>p.amplitude>.006)));
   }
   item.result='pass';console.log(b.kind,c.label,'mono voices',item.mono_host_min,item.mono_guest_min,'fold pass',item.mono_fold_pass);await save();
  }
  row.pre_encoder_mono_checks=b.samples.flat().filter(s=>s.label==='mono-128').map(s=>({at_ms:s.at_ms,channels:s.pre_encoder.channels,host:s.pre_encoder.pilots[440].mono.amplitude,guest:s.pre_encoder.pilots[660].mono.amplitude}));
  assert(row.pre_encoder_mono_checks.every(s=>s.channels===1&&s.host>.011&&s.guest>.011));
 }
 out.result='pass';
}catch(e){out.result='fail';out.error=e.stack;console.error(e.stack);process.exitCode=1;}
await save();console.log(out.result);
