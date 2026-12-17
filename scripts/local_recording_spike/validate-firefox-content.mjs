// Additional content diagnostics, deliberately separate from the retained
// strict timestamp/mono-downmix acceptance reports. Never retimes a packet.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {command} from '../recording_spike/compose.mjs';
import {tonePeak} from './audio-tone.mjs';
const path=process.env.SOURCE_REPORT,r=JSON.parse(await readFile(path,'utf8'));
const out={result:'fail',input:path,scope:'Full raw decode, saved source/camera pixels and individual stereo-channel pilots. Separate from strict increasing-timestamp and mono-downmix gates.',frames:[],audio:[]};
const file=r.download.video,m=r.manifest,voices=r.guest_frequencies||[660,770,880,990].slice(0,r.participants-1);
const decode=(raw,x,y,cell)=>{let n=0;for(let bit=0;bit<20;bit++){const k=(y*1280+x+bit*cell)*3;if(raw[k]+raw[k+1]+raw[k+2]>384)n+=2**bit;}return n;};
const frame=async at=>{
 const raw=(await command('ffmpeg',['-v','error','-ss',String(at/1000),'-i',file,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{binary:true})).stdout;
 assert.equal(raw.length,1280*720*3);return raw;
};
async function audio(at,expectedSource){
 const pcm=(await command('ffmpeg',['-v','error','-ss',String(at/1000),'-i',file,'-t','0.7','-vn','-ac','2','-ar','48000','-f','f32le','pipe:1'],{binary:true})).stdout;
 const interleaved=new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength));
 const channels=[0,1].map(ch=>interleaved.filter((_,i)=>i%2===ch));
 const frequencies=[...new Set([440,...voices,...(expectedSource===undefined?[]:[220,280,330,770])])];
 const row={at_ms:at,expected_source:expectedSource,channels:channels.map(samples=>Object.fromEntries(frequencies.map(f=>[f,tonePeak(samples,f)])))};
 out.audio.push(row);
 for(const pilots of row.channels){
  assert(pilots[440].amplitude>.006,'Missing host in an individual stereo channel');
  assert(voices.every(f=>pilots[f].amplitude>.006&&pilots[f].amplitude<.022),'Missing or doubled voice in an individual stereo channel');
  if(expectedSource!==undefined)for(const f of [220,280,330,770])
   assert(f===expectedSource?pilots[f].amplitude>.008:pilots[f].amplitude<.003,'Missing selected source or stale source pilot');
 }
 // This is a diagnostic, not permission to discard the original failed gate.
 const mono=channels[0].map((v,i)=>(v+channels[1][i])/2);
 row.host_mono=tonePeak(mono,440);row.host_mono_fold_below_floor=row.host_mono.amplitude<.006;
}
try{
 // Even FFmpeg's raw output muxer demands increasing output DTS. Give only the
 // discarded decoded output a frame-index clock, retaining every input frame.
 // Original file timestamps are untouched and inspected independently below.
 out.decoder_mode='All frames/audio decoded; discarded raw video uses a frame-index output clock. No export bytes or timestamps changed.';
 out.decoder=(await command('ffmpeg',['-v','error','-i',file,'-map','0:v:0','-vf','setpts=N/(30*TB)','-c:v','rawvideo','-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','rawvideo','-y','/dev/null','-map','0:a:0','-c:a','pcm_f32le','-f','f32le','-y','/dev/null'])).stderr;
 assert.equal(out.decoder.trim(),'');
 const probe=JSON.parse((await command('ffprobe',['-v','error','-show_streams','-show_packets','-show_entries','stream=index,codec_type,codec_name,channels:packet=stream_index,pts_time,dts_time','-of','json',file])).stdout);
 out.timing=probe.streams.map(s=>{
  const times=probe.packets.filter(p=>p.stream_index===s.index).map(p=>Number(p.dts_time));
  const gaps=times.slice(1).map((t,i)=>t-times[i]);assert(gaps.every(g=>g>=0),'Backwards native/export timestamp');
  return {type:s.codec_type,packets:times.length,equal_timestamps:gaps.filter(g=>g===0).length,max_gap_ms:Math.max(...gaps)*1000};
 });
 out.strictly_increasing_timestamps=out.timing.every(t=>t.equal_timestamps===0);
 const videoIndex=probe.streams.find(s=>s.codec_type==='video').index;
 const videoTimes=probe.packets.filter(p=>p.stream_index===videoIndex).map(p=>Number(p.pts_time)*1000);
 out.encoded_fps=videoTimes.length*1000/m.duration_ms;
 out.phase_rates=r.phases.map(p=>{
  const begin=p.begin_ms??p.samples[0].at,end=p.end_ms??p.samples.at(-1).at;
  return {name:p.label||p.name,encoded_fps:videoTimes.filter(t=>t>=begin&&t<end).length*1000/(end-begin)};
 });
 assert(out.phase_rates.every(p=>p.encoded_fps>24),'An exported phase misses the 24-fps floor');
 const refs=m.source_samples.filter(s=>s.recording_ms>800),step=Math.max(1,Math.floor(refs.length/16));
 for(const ref of refs.filter((_,i)=>i%step===0)){
  const raw=await frame(ref.recording_ms),rgb=[];
  for(let y=0;y<12;y++)for(let x=0;x<24;x++){const k=(Math.floor(32+(y+.5)*460/12)*1280+Math.floor((x+.5)*960/24))*3;rgb.push(...raw.subarray(k,k+3));}
  const row={at_ms:ref.recording_ms,clock_ms:decode(raw,5,710,10)*10,reference_frame:ref.frame_index,encoded_frame:decode(raw,6,528,12),cameras_ms:Array.from({length:r.participants},(_,i)=>decode(raw,996,i*144+6,8)*10),rgb_mae:rgb.reduce((n,v,i)=>n+Math.abs(v-ref.rgb[i]),0)/rgb.length};
  out.frames.push(row);assert(Math.abs(row.clock_ms-ref.recording_ms)<160);assert(row.cameras_ms.every(t=>Math.abs(t-row.clock_ms)<1500));assert(row.rgb_mae<40);
  if(ref.frame_index!==null)assert(Math.abs(row.encoded_frame-ref.frame_index)<=10,'Stale replay imagery');
 }
 if(r.phases.some(p=>p.kind)){
  out.phases=[];
  for(const p of r.phases){
   const at=p.begin_ms+850,raw=await frame(at),mark=m.bookmarks.find(b=>b.label===p.label);
   const seconds=p.kind==='slippi'?decode(raw,6,528,12)/60:decode(raw,12,12,24)/30;
   const expected=(p.kind==='slippi'?mark.source_frame_index/60:mark.source_seconds)+(at-mark.recording_ms)/1000;
   out.phases.push({label:p.label,at_ms:at,source_seconds:seconds,expected_seconds:expected});assert(Math.abs(seconds-expected)<.5);
   await audio(at,p.kind==='slippi'?null:p.kind==='local'?(p.variant==='a'?220:280):(p.variant==='a'?330:770));
  }
 }else{
  for(const p of r.phases.filter(p=>p.hidden))assert(new Set(p.samples.map(s=>s.source)).size>3,'Hidden replay did not advance');
  for(const at of [3000,20000,m.duration_ms-5000])await audio(at);
 }
 if(r.soak){
  out.soak=[];
  for(const s of r.soak.samples.filter((_,i)=>i%60===5)){
   const raw=await frame(s.at),seconds=decode(raw,12,12,24)/30;
   out.soak.push({at_ms:s.at,focus:s.focus,source_seconds:seconds,expected_seconds:s.position});assert(Math.abs(seconds-s.position)<.5);
   const clock=decode(raw,5,710,10)*10;assert(Math.abs(clock-s.at)<160);
   assert(Array.from({length:r.participants},(_,i)=>decode(raw,996,i*144+6,8)*10).every(t=>Math.abs(t-clock)<1500));
   await audio(s.at,330);
  }
 }
 out.mono_fold_below_floor=out.audio.some(a=>a.host_mono_fold_below_floor);out.result='pass';
}catch(e){out.error=e.stack;process.exitCode=1;}
await writeFile(path.replace(/\.json$/,'-content-validation.json'),JSON.stringify(out,null,2));console.log(out.result,out.error||'',JSON.stringify(out.timing));
