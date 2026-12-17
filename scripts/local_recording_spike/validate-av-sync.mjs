// A/V-sync validator for a completed (not crashed) direct-engine pulse soak:
// the item-3 A/V gates without the crash/recovery gates. Reads only saved files.
// Usage: SOURCE_REPORT=<case>/quality.json node validate-av-sync.mjs
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {command} from '../recording_spike/compose.mjs';
import {pulseSync,syncGates} from './av-sync.mjs';
const path=process.env.SOURCE_REPORT;assert(path,'Set SOURCE_REPORT');
const r=JSON.parse(await readFile(path,'utf8')),out={date:new Date().toISOString(),input:path,result:'fail',gates:{},measurements:{},failures:[]};
const gate=(name,pass,detail)=>{out.gates[name]={pass:!!pass,...detail};if(!pass)out.failures.push(name);};
try{
 assert.equal(r.soak_source,'pulse','Not a pulse soak');assert(r.implementation_unchanged,'Implementation changed during the run');
 const file=r.download?.video,m=r.manifest,soak=r.soak;assert(file&&m,'No exported recording');
 out.measurements.audio_clock=m.audio_clock??'legacy';out.measurements.engine_audio_source=m.engine_audit?.audio_source??null;
 const probe=JSON.parse((await command('ffprobe',['-v','error','-show_streams','-show_packets','-show_entries','stream=index,codec_type:packet=stream_index,pts_time,dts_time','-of','json',file])).stdout);
 const streams={};
 for(const t of probe.streams){const times=probe.packets.filter(p=>p.stream_index===t.index).map(p=>Number(p.dts_time)*1000),gaps=times.slice(1).map((a,i)=>a-times[i]);
  streams[t.codec_type]={times,packets:times.length,first_ms:times[0],nonincreasing:gaps.filter(g=>g<=0).length,max_gap_ms:Math.max(...gaps)};}
 out.measurements.streams=Object.fromEntries(Object.entries(streams).map(([k,{times,...v}])=>[k,v]));
 gate('strict_timestamps',streams.video.nonincreasing===0&&streams.audio.nonincreasing===0,out.measurements.streams);
 gate('audio_continuity',streams.audio.max_gap_ms<=100,{max_gap_ms:streams.audio.max_gap_ms});
 const begin=soak.began_ms,end=Math.min(soak.samples.at(-1).at,streams.video.times.at(-1));
 const marks=[{at:begin,hidden:soak.initially_hidden},...soak.visibility_changes].sort((a,b)=>a.at-b.at);
 out.measurements.av_sync=await pulseSync(file,{videoTimes:streams.video.times,audioStartMs:streams.audio.times[0],begin,end,disturbed:[...soak.seeks,...soak.visibility_changes.map(v=>v.at)],marks});
 const minimumPulses=Math.min(100,Math.floor((end-begin)/2000*.6));
 for(const [name,{pass,...detail}] of Object.entries(syncGates(out.measurements.av_sync,{minimumPulses})))gate(name,pass,detail);
 // Bookmarks created inside a composite carry that composite's frame time, so
 // each must equal a video timestamp exactly (to the 1-ms WebM tick).
 const pts=new Set(streams.video.times.map(t=>Math.round(t))),inPaint=m.bookmarks.filter(b=>['source_capture','drawing_started','drawing_revisited'].includes(b.kind));
 out.measurements.in_composite_bookmarks={count:inPaint.length,misses:inPaint.filter(b=>!pts.has(Math.round(b.recording_ms))).map(b=>({kind:b.kind,recording_ms:b.recording_ms}))};
 // The fallback mapping (main-thread currentTime pairing) is measurably worse
 // (avsync-5: audio ~46 ms late, 1.2 ms/min); a sample-clock run must not use it.
 if(m.audio_clock==='context-sample-clock')gate('output_timestamp_mapping',m.media_clock?.mapping==='output-timestamp',{mapping:m.media_clock?.mapping??null,ready:m.media_clock_ready??null});
 if(m.audio_clock==='context-sample-clock')gate('in_composite_bookmarks_on_their_frame',inPaint.length>0&&out.measurements.in_composite_bookmarks.misses.length===0,{count:inPaint.length,misses:out.measurements.in_composite_bookmarks.misses.length});
 const reopen=(r.bookmark_checks||[]).map(c=>Math.abs(c.encoded_recording_ms-c.event_ms));
 out.measurements.reopen={checked:reopen.length,max_event_frame_error_ms:Math.max(...reopen),over_40:reopen.filter(e=>e>40).length};
 // The clock's own record of audio/system drift (offset change over time).
 const trace=m.media_clock?.offset_change_trace??[];
 if(trace.length>2){const n=trace.length,mx=trace.reduce((s,x)=>s+x[0],0)/n,my=trace.reduce((s,x)=>s+x[1],0)/n;
  const slope=trace.reduce((s,x)=>s+(x[0]-mx)*(x[1]-my),0)/trace.reduce((s,x)=>s+(x[0]-mx)**2,0);
  out.measurements.measured_clock_drift={ppm:slope*1e6,ms_per_minute:slope*60000,readings:m.media_clock.readings,mapping:m.media_clock.mapping,audio:m.media_clock.audio};}
 out.result=out.failures.length?'fail':'pass';
}catch(e){out.error=e.stack;out.result='error';}
await writeFile(path.replace(/\.json$/,'-av-sync.json'),JSON.stringify(out,null,2));
console.log(out.result,JSON.stringify(out.failures),JSON.stringify({median:out.measurements.av_sync?.median_video_minus_audio_ms,min:out.measurements.av_sync?.min_ms,max:out.measurements.av_sync?.max_ms,slope:out.measurements.av_sync?.slope_ms_per_minute,drift:out.measurements.measured_clock_drift}),out.error||'');
if(out.result!=='pass')process.exitCode=1;
