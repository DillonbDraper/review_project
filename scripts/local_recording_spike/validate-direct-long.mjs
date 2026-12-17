// Gap 3 validator: long direct-engine call, hidden intervals, SIGKILL, recovery.
// Reads only saved files and reports. Gates are listed in out.gates; each
// failure is retained with its measurement rather than stopping later checks.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {command} from '../recording_spike/compose.mjs';
import {sourceCadence} from './source-cadence.mjs';
import {stereoPilot,interleavedStereo} from './stereo-phase.mjs';
import {pulseSync,syncGates} from './av-sync.mjs';
import {packetGaps} from './packet-gaps.mjs';
const path=process.env.SOURCE_REPORT;assert(path,'Set SOURCE_REPORT');
const r=JSON.parse(await readFile(path,'utf8')),rec=JSON.parse(await readFile(path.replace(/\.json$/,'-recovery.json'),'utf8'));
const out={date:new Date().toISOString(),input:path,result:'fail',gates:{},measurements:{},failures:[]};
const gate=(name,pass,detail)=>{out.gates[name]={pass:!!pass,...detail};if(!pass)out.failures.push(name);};
try{
 assert.equal(r.result,'awaiting-crash');assert(r.implementation_unchanged,'Implementation changed during the run');
 const m=rec.manifest,file=rec.download?.video,before=r.before,soak=r.soak;assert(m&&file,'No recovered export');
 gate('recovered_status',m.status==='recovered'&&rec.result==='recovered-awaiting-validation',{status:m.status});
 gate('clean_full_decode',rec.decoder?.trim()==='',{stderr:rec.decoder?.trim().slice(0,400)});
 const probe=JSON.parse((await command('ffprobe',['-v','error','-show_streams','-show_packets','-show_entries','stream=index,codec_type:packet=stream_index,pts_time,dts_time','-of','json',file])).stdout);
 const streams={};
 for(const t of probe.streams){
  const times=probe.packets.filter(p=>p.stream_index===t.index).map(p=>Number(p.dts_time)*1000);
  assert(times.length>=2&&times.every(Number.isFinite),'Missing or invalid packet timestamps');
  streams[t.codec_type]={index:t.index,times,packets:times.length,...packetGaps(times)};
 }
 out.measurements.streams=Object.fromEntries(Object.entries(streams).map(([k,v])=>[k,{packets:v.packets,nonincreasing:v.nonincreasing,max_gap_ms:v.max_gap_ms,gaps_over_25ms:v.gaps_over_25ms}]));
 gate('strict_timestamps',streams.video.nonincreasing===0&&streams.audio.nonincreasing===0,out.measurements.streams);
 // Audio continuity: Opus packets are 20 ms; a larger hole is dropped audio.
 gate('audio_continuity',streams.audio.max_gap_ms<=100,{max_gap_ms:streams.audio.max_gap_ms,gaps_over_25ms:streams.audio.gaps_over_25ms});
 const lastVideo=m.export?.remux?.last_video_ms??streams.video.times.at(-1);
 // The runner's SIGKILL time, on the same epoch clock as the recording origin.
 const crash=JSON.parse(await readFile(join(dirname(path),'crash.json'),'utf8')),killedAt=crash.killed_epoch_ms-before.origin_absolute_ms;
 out.measurements.loss={handoff_recording_ms:before.elapsed_ms,killed_at_recording_ms:killedAt,recovered_duration_ms:m.duration_ms,last_video_ms:lastVideo,lost_media_ms:killedAt-lastVideo,journal:rec.journal};
 // Chunks commit each second; anything beyond a few seconds is a journal fault.
 gate('bounded_media_loss',killedAt-lastVideo<=3000&&killedAt>=before.elapsed_ms,out.measurements.loss);
 // Bookmarks: identity/event time immutable; only a tail created after the
 // final journal commit may be missing; lost-media targets stay present.
 const keys=['kind','label','recording_ms','source_id','source_visit_id','source_seconds','source_frame_index'];
 const changed=m.bookmarks.filter(b=>{const old=before.bookmarks.find(o=>o.id===b.id);return !old||keys.some(k=>old[k]!==b[k]);});
 const missing=before.bookmarks.filter(o=>!m.bookmarks.some(b=>b.id===o.id)),keptMax=Math.max(...m.bookmarks.map(b=>b.recording_ms));
 const lost=m.bookmarks.filter(b=>b.recording_ms>lastVideo);
 out.measurements.bookmarks={before:before.bookmarks.length,recovered:m.bookmarks.length,changed:changed.length,
  missing_tail:missing.map(b=>({id:b.id,kind:b.kind,recording_ms:b.recording_ms,before_kill_ms:killedAt-b.recording_ms})),
  lost_media:lost.map(b=>({id:b.id,kind:b.kind,recording_ms:b.recording_ms,seek_status:b.seek_status,reason:b.seek_unavailable_reason}))};
 gate('bookmark_identity_unchanged',changed.length===0&&m.bookmarks.length>0,{changed:changed.length});
 gate('only_uncommitted_tail_missing',missing.every(o=>o.recording_ms>=keptMax),{missing:missing.length});
 gate('lost_media_bookmarks_present_unavailable',lost.every(b=>b.seek_status==='unavailable'&&b.seek_ms===null&&b.seek_unavailable_reason==='media_not_recovered'),{count:lost.length});
 const available=m.bookmarks.filter(b=>b.seek_status!=='unavailable'),checks=rec.bookmark_checks||[];
 const errors=checks.map(c=>Math.abs(c.encoded_recording_ms-c.event_ms));
 out.measurements.reopen={available:available.length,checked:checks.length,max_event_frame_error_ms:Math.max(...errors)};
 gate('available_bookmarks_reopen',checks.length===available.length&&errors.every(e=>e<=40),out.measurements.reopen);
 // Soak windows: visible/hidden intervals from the driver's own transitions.
 const soakBegin=soak.began_ms,soakEnd=Math.min(soak.samples.at(-1).at,lastVideo);
 const marks=[{at:soakBegin,hidden:soak.initially_hidden},...soak.visibility_changes].sort((a,b)=>a.at-b.at);
 const intervals=marks.map((x,i)=>({begin:x.at+3000,end:Math.min(marks[i+1]?.at??soakEnd,soakEnd),hidden:x.hidden})).filter(x=>x.end-x.begin>=10000);
 const vt=streams.video.times,rate=(a,z)=>vt.filter(t=>t>=a&&t<z).length*1000/(z-a);
 const width=480,y=12,decode=await command('ffmpeg',['-v','error','-i',file,'-map','0:v:0','-vf',`format=gray,crop=${width}:1:0:${y},setpts=N/(30*TB)`,'-fps_mode:v','passthrough','-f','rawvideo','pipe:1'],{binary:true});
 assert.equal(decode.stdout.length,width*vt.length);
 const counters=vt.map((_,i)=>{let n=0;for(let bit=0;bit<20;bit++)if(decode.stdout[i*width+12+bit*24]>128)n+=2**bit;return n;});
 out.measurements.intervals=intervals.map(x=>({...x,encoded_fps:rate(x.begin,x.end),source:sourceCadence(vt,counters,x.begin,x.end)}));
 gate('recording_continues_while_hidden',out.measurements.intervals.filter(x=>x.hidden).every(x=>x.encoded_fps>24)&&out.measurements.intervals.some(x=>x.hidden),{hidden:out.measurements.intervals.filter(x=>x.hidden).map(x=>x.encoded_fps)});
 gate('visible_cadence',out.measurements.intervals.filter(x=>!x.hidden).every(x=>x.encoded_fps>24&&x.source.distinct_source_fps>24),{visible:out.measurements.intervals.filter(x=>!x.hidden).map(x=>[x.encoded_fps,x.source.distinct_source_fps])});
 // A/V sync from the owned pulse fixture (av-sync.mjs).
 if(r.soak_source==='pulse'){
  out.measurements.av_sync=await pulseSync(file,{videoTimes:vt,audioStartMs:streams.audio.times[0],begin:soakBegin,end:soakEnd,disturbed:[...soak.seeks,...soak.visibility_changes.map(v=>v.at)],marks});
  for(const [name,{pass,...detail}] of Object.entries(syncGates(out.measurements.av_sync)))gate(name,pass,detail);
 }
 // Voices stay centred (no interchannel slip) across the whole call.
 const voices=[440,...(r.guest_frequencies||[])],phase=[];
 for(let at=soakBegin+5000;at<soakEnd-2000;at+=60000){
  const {stdout}=await command('ffmpeg',['-v','error','-ss',String(at/1000),'-i',file,'-t','1','-vn','-ac','2','-ar','48000','-f','f32le','pipe:1'],{binary:true});
  const {left,right}=interleavedStereo(new Uint8Array(stdout));if(left.length<40000)continue;
  phase.push({at_ms:at,...Object.fromEntries(voices.map(f=>{const x=stereoPilot(left,right,f);return [f,{mono_ratio:+x.mono_ratio.toFixed(4),phase_degrees:+x.phase_difference_degrees.toFixed(1),level:+x.left.toFixed(4)}];}))});
 }
 out.measurements.voice_interchannel=phase;
 // Program audio: the pulse fixture's 220-Hz beep (identical channels) comes
 // from the room page's media element. 2-s windows always contain one beep.
 if(r.soak_source==='pulse'){
  const program=[];
  for(let at=soakBegin+5000;at<soakEnd-3000;at+=60000){
   const {stdout}=await command('ffmpeg',['-v','error','-ss',String(at/1000),'-i',file,'-t','2','-vn','-ac','2','-ar','48000','-f','f32le','pipe:1'],{binary:true});
   const {left,right}=interleavedStereo(new Uint8Array(stdout));if(left.length<90000)continue;
   const x=stereoPilot(left,right,220);program.push({at_ms:at,mono_ratio:+x.mono_ratio.toFixed(4),phase_degrees:+x.phase_difference_degrees.toFixed(1),level:+x.left.toFixed(4)});
  }
  out.measurements.program_interchannel=program;
  gate('program_audio_centred',program.length>0&&program.some(x=>x.level>=.0005)&&program.every(x=>x.level<.0005||x.mono_ratio>.97),{rows:program.length,measured:program.filter(x=>x.level>=.0005).length,min_mono_ratio:Math.min(...program.filter(x=>x.level>=.0005).map(x=>x.mono_ratio))});
 }
 gate('voices_centred',phase.length>0&&phase.every(row=>voices.every(f=>row[f].level<.003||row[f].mono_ratio>.97)),{rows:phase.length,min_mono_ratio:Math.min(...phase.flatMap(row=>voices.map(f=>row[f].level<.003?1:row[f].mono_ratio)))});
 // Memory: cgroup peak under the cap and no sustained growth. memory.current
 // includes page cache (the journal writes ~0.3 MB/s); when memory.stat was
 // sampled, anonymous memory is gated separately and is the stronger signal.
 const mem=soak.resources.filter(x=>Number.isFinite(x.memory)),half=mem.slice(Math.floor(mem.length/2));
 const slope=(xs,key)=>{const n=xs.length;if(n<3)return null;const mx=xs.reduce((s,x)=>s+x.at,0)/n,my=xs.reduce((s,x)=>s+x[key],0)/n;
  const num=xs.reduce((s,x)=>s+(x.at-mx)*(x[key]-my),0),den=xs.reduce((s,x)=>s+(x.at-mx)**2,0);return den?num/den*60000/2**20:null;};
 const anon=half.filter(x=>Number.isFinite(x.anon));
 out.measurements.memory={samples:mem.length,peak_mib:Math.max(...mem.map(x=>x.memory))/2**20,series_mib:mem.map(x=>Math.round(x.memory/2**20)),
  second_half_slope_mib_per_minute:slope(half,'memory'),anon_second_half_slope_mib_per_minute:anon.length>=3?slope(anon,'anon'):null,
  anon_peak_mib:anon.length?Math.max(...anon.map(x=>x.anon))/2**20:null,
  basis:anon.length?'memory.stat anon (page cache excluded)':'memory.current only (includes reclaimable page cache; anon not sampled)',
  recorder_pending_peak_bytes:before.stats?.pending_peak_bytes,mux_pending_peak_bytes:before.engine_audit?.max_pending_mux_bytes};
 const growth=out.measurements.memory.anon_second_half_slope_mib_per_minute??out.measurements.memory.second_half_slope_mib_per_minute;
 gate('memory_bounded',out.measurements.memory.peak_mib<3072&&growth!==null&&growth<10,{peak_mib:out.measurements.memory.peak_mib,growth_mib_per_minute:growth,basis:out.measurements.memory.basis});
 out.result=out.failures.length?'fail':'pass';
}catch(e){out.error=e.stack;out.result='error';}
await writeFile(path.replace(/\.json$/,'-long-validation.json'),JSON.stringify(out,null,2));
console.log(out.result,JSON.stringify(out.failures),out.error||'');
if(out.result!=='pass')process.exitCode=1;
