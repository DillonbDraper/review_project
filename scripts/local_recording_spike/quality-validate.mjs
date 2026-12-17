// All gates concern saved bytes/pixels. Cadence failures do not suppress content
// validation; old native timestamp/mono-fold caveats remain separate fields.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {command} from '../recording_spike/compose.mjs';
import {qualityPilot} from './quality-pilot.mjs';
import {sourceCadence} from './source-cadence.mjs';
import {deliveryCadence,counterRate} from './delivery-probe.mjs';
import {stereoPilot} from './stereo-phase.mjs';
import {join} from 'node:path';
const path=process.env.SOURCE_REPORT;assert(path,'Set SOURCE_REPORT');
const r=JSON.parse(await readFile(path,'utf8')),m=r.manifest,q=r.quality,file=r.download?.video;
const out={date:new Date().toISOString(),input:path,result:'fail',quality:q,cameras:r.cameras!==false,cadence:[],source_cadence:[],geometry:[],source_checks:[],audio:[],content_failures:[]};
const s=q.scale,w=q.width,h=q.height,voices=r.guest_frequencies;
const localCounter=r.pilot?{width:640,x:16,y:16,cell:32}:{width:480,x:12,y:12,cell:24};
const replayCounter={width:240,x:6,y:528,cell:12};
const decode=(raw,x,y,cell)=>{let n=0;for(let bit=0;bit<20;bit++){const k=(Math.floor(y*s)*w+Math.floor((x+bit*cell)*s))*3;if(raw[k]+raw[k+1]+raw[k+2]>384)n+=2**bit;}return n;};
const cameraPass=(raw,clock,cameras)=>r.cameras===false?Array.from({length:5},(_,i)=>{
 const k=(Math.floor((i*144+72)*s)*w+Math.floor(1120*s))*3;
 // Depending on whether an audio-only participant has a tile, the renderer
 // leaves its background or paints an empty pane. Allow native YUV conversion
 // error around those two dark fills, while the RTP/device audit proves absence.
 return [[23,44,38],[7,20,17]].some(color=>color.every((v,c)=>Math.abs(raw[k+c]-v)<24));
}).every(Boolean):cameras.every(c=>Math.abs(c-clock)<1500);
async function audioChannels(input,at){
 const pcm=(await command('ffmpeg',['-v','error','-ss',String(at/1000),'-i',input,'-t','0.7','-vn','-ac','2','-ar','48000','-f','f32le','pipe:1'],{binary:true})).stdout;
 const data=new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength));
 assert(data.length>=48000,'Audio sample is incomplete');
 return [0,1].map(ch=>data.filter((_,i)=>i%2===ch));
}
const image=async at=>{
 const raw=(await command('ffmpeg',['-v','error','-ss',String(at/1000),'-i',file,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{binary:true})).stdout;
 assert.equal(raw.length,w*h*3);return raw;
};
async function checkAudio(at,expected){
 const frequencies=[...new Set([220,280,330,770,440,...voices])],channels=await audioChannels(file,at);
 const pilots=channels.map(samples=>Object.fromEntries(frequencies.map(f=>[f,qualityPilot(samples,f)])));
 const row={at_ms:at,expected_source:expected,pilots,host_mono:qualityPilot(channels[0].map((v,i)=>(v+channels[1][i])/2),440),
  interchannel:Object.fromEntries([440,...voices].map(f=>{const x=stereoPilot(channels[0],channels[1],f);return [f,{phase_difference_degrees:x.phase_difference_degrees,mono_ratio:x.mono_ratio}];}))};out.audio.push(row);
 for(const p of pilots){
  assert(p[440].amplitude>.006,'Host pilot missing');assert(voices.every(f=>p[f].amplitude>.006&&p[f].amplitude<.022),'Participant pilot missing or duplicated');
  for(const f of [220,280,330,770]){
   if(voices.includes(f))continue;
   assert(f===expected?p[f].amplitude>.008:p[f].amplitude<.003,'Selected/stale source audio mismatch');
  }
 }
 if(r.pilot&&expected){
  const fixture=join(r.fixture_root,expected===220?'fixture.mp4':'local-b.mp4');
  const expectedLevels=(await audioChannels(fixture,7500)).map(ch=>qualityPilot(ch,expected).amplitude*.2);
  row.program_gain_ratios=pilots.map((p,i)=>p[expected].amplitude/expectedLevels[i]);
  assert(row.program_gain_ratios.every(ratio=>ratio>.65&&ratio<1.35),'Program audio differs from one source mix');
 }
}
try{
 assert(file&&m,'No completed export to inspect');assert(r.implementation_unchanged);
 if(r.fixture_affinity_begin)assert(r.fixture_affinity_begin.pass&&r.fixture_affinity_end?.pass,'Fixture thread placement was not preserved');
 if(r.cameras===false)for(const audit of [r.camera_audit_begin,r.camera_audit_end])assert(audit?.length===5&&audit.every(a=>a.camera_requests===0&&a.local_video_tracks===0&&a.rtp_video_bytes===0),'Webcam-free run lacks a clean five-participant camera audit');
 if(r.result!=='captured-awaiting-file-validation')out.content_failures.push({phase:'driver',gate:'complete verification',error:r.error||r.result});
 const probe=JSON.parse((await command('ffprobe',['-v','error','-show_streams','-show_packets','-show_entries','stream=index,codec_type,codec_name,width,height,channels:packet=stream_index,pts_time,dts_time','-of','json',file])).stdout);
 const video=probe.streams.find(t=>t.codec_type==='video');assert.deepEqual([video.width,video.height],[w,h]);
 out.streams=probe.streams;assert.equal(probe.streams.length,2);
 out.timing=probe.streams.map(t=>{const times=probe.packets.filter(p=>p.stream_index===t.index).map(p=>Number(p.dts_time));const gaps=times.slice(1).map((a,i)=>a-times[i]);assert(gaps.every(g=>g>=0),'Backwards timestamp');return{type:t.codec_type,packets:times.length,equal_timestamps:gaps.filter(g=>g===0).length,max_gap_ms:Math.max(...gaps)*1000};});
 out.strict_timestamp_pass=out.timing.every(t=>t.equal_timestamps===0);
 const times=probe.packets.filter(p=>p.stream_index===video.index).map(p=>Number(p.pts_time)*1000),rate=(a,z)=>times.filter(t=>t>=a&&t<z).length*1000/(z-a);
 const counters={};
 for(const type of [...new Set(r.phases.map(p=>p.kind==='slippi'?'slippi':'video'))]){
  const counter=type==='slippi'?replayCounter:localCounter;
  const width=Math.ceil(counter.width*s),y=Math.floor(counter.y*s);
  const bytes=(await command('ffmpeg',['-v','error','-i',file,'-map','0:v:0','-vf',`format=gray,crop=${width}:1:0:${y},setpts=N/(30*TB)`,'-fps_mode:v','passthrough','-f','rawvideo','pipe:1'],{binary:true})).stdout;
  assert.equal(bytes.length,width*times.length,'Source-clock decode changed the frame count');
  counters[type]=times.map((_,i)=>{let n=0;for(let bit=0;bit<20;bit++){const x=Math.floor((counter.x+bit*counter.cell)*s);if(bytes[i*width+x]>128)n+=2**bit;}return n;});
 }
 out.bookmark_packet_distances=m.bookmarks.filter(b=>b.seek_ms!==null&&b.seek_status!=='unavailable').map(b=>({id:b.id,target_ms:b.seek_ms,previous_packet_ms:times.findLast(t=>t<=b.seek_ms),nearest_packet_error_ms:Math.min(...times.map(t=>Math.abs(t-b.seek_ms)))}));
 out.encoded_fps=times.length*1000/m.duration_ms;
 for(const p of r.phases){
  const transient=rate(p.begin_ms,p.steady_begin_ms),steady=rate(p.steady_begin_ms,p.end_ms);
  out.cadence.push({label:p.label,kind:p.kind,variant:p.variant,paint_fps:p.paint_fps,transient_fps:transient,steady_fps:steady,
   transient_pass:transient>q.minimumEncodedFps,steady_pass:steady>q.minimumEncodedFps});
  const source=counters[p.kind==='slippi'?'slippi':'video'],a=sourceCadence(times,source,p.begin_ms,p.steady_begin_ms),z=sourceCadence(times,source,p.steady_begin_ms,p.end_ms);
  out.source_cadence.push({label:p.label,transient:a,steady:z,transient_pass:a.distinct_source_fps>q.minimumEncodedFps,steady_pass:z.distinct_source_fps>q.minimumEncodedFps});
 }
 // Diagnostic stage split for embedded phases (not a gate): what the fixture
 // player presented, what window capture delivered, what composition drew.
 if(r.delivery?.delivered?.length){
  const origin=m.origin_absolute_ms,rel=rows=>rows.map(x=>[x[0]-origin,...x.slice(1)]);
  const delivered=rel(r.delivery.delivered),composited=rel(r.delivery.composited);
  out.delivery_cadence=r.phases.filter(p=>p.kind==='embedded').map(p=>{
   const counters=field=>p.samples.filter(x=>x.presentation).map(x=>[x.presentation.counted_at_ms-origin,x.presentation[field]]);
   const stage=(a,z)=>({source_presented_distinct_fps:counterRate(counters('distinct_media_frames'),a,z),source_presented_fps:counterRate(counters('presented_frames'),a,z),source_dropped_fps:counterRate(counters('dropped_frames'),a,z),
    capture_delivered:deliveryCadence(delivered,a,z,{presented:x=>x[1]}),composited:deliveryCadence(composited,a,z)});
   return {label:p.label,transient:stage(p.begin_ms,p.steady_begin_ms),steady:stage(p.steady_begin_ms,p.end_ms)};
  });
 }
 out.transient_pass=out.cadence.every(p=>p.transient_pass);out.steady_pass=out.cadence.every(p=>p.steady_pass);
 out.nominal_ceiling_pass=out.cadence.every(p=>p.steady_fps<=q.fps*1.1&&p.paint_fps<=q.fps*1.1);
 // A frame-index clock only on discarded decoded output lets decoder errors
 // be tested without hiding/re-writing equal timestamps in the actual export.
 out.decoder=(await command('ffmpeg',['-v','error','-i',file,'-map','0:v:0','-vf','setpts=N/(30*TB)','-c:v','rawvideo','-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','rawvideo','-y','/dev/null','-map','0:a:0','-c:a','pcm_f32le','-f','f32le','-y','/dev/null'])).stderr;assert.equal(out.decoder.trim(),'');
 const check=async(phase,gate,fn)=>{try{await fn();}catch(e){out.content_failures.push({phase,gate,error:e.stack});}};
 if(r.pilot){
  await check('pilot','direct sources and timestamp integrity',()=>{
   assert.equal(m.source_kind,'switching_direct');assert(!r.capture&&!r.native_diagnostics);
   assert(out.strict_timestamp_pass,'Equal packet timestamps in pilot export');
   assert.deepEqual(r.transitions.map(t=>[t.from,t.to]),[['local','local'],['local','slippi'],['slippi','slippi'],['slippi','local']]);
  });
  if(r.cameras)await check('pilot','camera RTP advances for all five participants',()=>{
   assert.equal(r.camera_audit_begin?.length,5);assert.equal(r.camera_audit_end?.length,5);
   for(const [i,begin] of r.camera_audit_begin.entries()){
    const end=r.camera_audit_end[i];
    assert(begin.local_video_tracks>0&&end.local_video_tracks>0);
    assert(begin.rtp_video_sent>0&&begin.rtp_video_received>0);
    assert(end.rtp_video_sent>begin.rtp_video_sent&&end.rtp_video_received>begin.rtp_video_received);
   }
  });
  await check('pilot','drawing pixels in both sources',async()=>{
   assert.deepEqual(r.drawings?.map(d=>d.kind),['slippi','local']);
   const ink=pixels=>{
    let red=0;
    for(let y=Math.floor(h*.4)-9;y<=Math.floor(h*.4)+9;y++)for(let x=Math.floor(w*.39);x<Math.floor(w*.51);x++){
     const i=(y*w+x)*3;
     if(pixels[i]>140&&pixels[i]>pixels[i+1]+65&&pixels[i]>pixels[i+2]+65)red++;
    }
    return red;
   };
   out.drawings=[];
   for(const d of r.drawings){
    const before=ink(await image(d.before_ms)),after=ink(await image(d.after_ms));
    out.drawings.push({kind:d.kind,before,after});
    assert(after-before>w*.2,'Saved stroke was not visible in the expected region');
   }
   assert(m.bookmarks.some(b=>b.kind==='chat'&&b.label==='Guest pilot bookmark'));
  });
 }
 for(const p of r.phases){
  await check(p.label,'geometry',async()=>{
   const reference=p.references.filter(x=>x.recording_ms>=p.steady_begin_ms).sort((a,b)=>Math.abs(a.recording_ms-(p.begin_ms+7500))-Math.abs(b.recording_ms-(p.begin_ms+7500)))[0];assert(reference,'Missing steady geometry reference');
   const raw=await image(reference.recording_ms),rgb=[],right=[];
   for(let y=0;y<12;y++)for(let x=0;x<24;x++){const k=(Math.floor((32+(y+.5)*(r.pilot?640:460)/12)*s)*w+Math.floor((x+.5)*(r.pilot?1280:960)*s/24))*3;
    for(const value of raw.subarray(k,k+3)){if(x>=18)right.push(Math.abs(value-reference.rgb[rgb.length]));rgb.push(value);}}
   const geometry={label:p.label,at_ms:reference.recording_ms,mae:rgb.reduce((n,v,i)=>n+Math.abs(v-reference.rgb[i]),0)/rgb.length};out.geometry.push(geometry);assert(geometry.mae<40,'Saved geometry differs from sampled source');
   if(r.pilot){geometry.right_edge_mae=right.reduce((a,b)=>a+b,0)/right.length;assert(geometry.right_edge_mae<40,'Source does not fill the former camera column');}
  });
   for(const offset of [1500,7500])await check(p.label,'picture at '+offset,async()=>{
    const at=p.begin_ms+offset,pixels=await image(at),clock=decode(pixels,5,710,10)*10;
    const cameras=Array.from({length:5},(_,i)=>decode(pixels,996,i*144+6,8)*10);
    const counter=p.kind==='slippi'?replayCounter:localCounter;
    const actual=decode(pixels,counter.x,counter.y,counter.cell)/(p.kind==='slippi'?60:30);
    const expected=(p.kind==='slippi'?p.source_at_begin.frame_index/60:p.source_at_begin.position)+offset/1000;
    out.source_checks.push({label:p.label,offset_ms:offset,clock_ms:clock,cameras_ms:cameras,source_seconds:actual,expected_seconds:expected});
    const checks=[['recording clock',Math.abs(clock-at)<160],['source clock',Math.abs(actual-expected)<.5]];
    if(!r.pilot)checks.push([r.cameras===false?'empty camera panes':'camera clocks',cameraPass(pixels,clock,cameras)]);
    for(const [gate,pass]of checks)if(!pass)out.content_failures.push({phase:p.label,gate,at_ms:at,error:'Saved '+gate+' stale or incorrect'});
   });
   await check(p.label,'audio',()=>checkAudio(p.begin_ms+7500,p.kind==='slippi'?null:p.kind==='local'?(p.variant==='a'?220:280):(p.variant==='a'?330:770)));
 }
 let seeks=r.bookmark_checks,postcall=false;
 if(!seeks)try{const recheck=JSON.parse(await readFile(path.replace(/\.json$/,'-seeks.json'),'utf8'));if(recheck.result==='pass'){seeks=recheck.bookmark_checks;postcall=true;}}catch(e){if(e.code!=='ENOENT')throw e;}
 if(seeks){
  assert.equal(seeks.length,m.bookmarks.filter(b=>b.seek_status!=='unavailable').length);
  out.bookmarks={count:seeks.length,max_event_frame_error_ms:Math.max(...seeks.map(b=>Math.abs(b.encoded_recording_ms-b.event_ms))),event_timestamps_unchanged:true,postcall_recheck:postcall};
  assert(seeks.every(c=>m.bookmarks.find(b=>'local-bookmark-'+b.id===c.id)?.recording_ms===c.event_ms));
 }else out.content_failures.push({phase:'bookmarks',gate:'fresh file',error:'Bookmark verification incomplete'});
 if(r.soak){const a=r.soak.samples[0],z=r.soak.samples.at(-1);out.soak={encoded_fps:rate(a.at,z.at),target_fps:q.fps};out.soak.pass=out.soak.encoded_fps>q.minimumEncodedFps;
  out.soak.source_advancing_fraction=r.soak.samples.slice(1).filter((s,i)=>s.frame_index!==r.soak.samples[i].frame_index).length/(r.soak.samples.length-1);
  out.soak.unfocused_fraction=r.soak.samples.filter(s=>!s.focus).length/r.soak.samples.length;
  out.soak.hidden_fraction=r.soak.samples.filter(s=>s.visibility==='hidden').length/r.soak.samples.length;
  await check('soak','actual background motion',()=>{assert(out.soak.source_advancing_fraction>.95,'Source stopped advancing during soak');assert(out.soak.unfocused_fraction>.95,'Soak did not lose actual focus');});
  out.soak.checks=[];
  for(const a of r.soak.samples.filter((_,i)=>i%60===10))await check('soak '+a.at,'periodic content',async()=>{
   const raw=await image(a.at),clock=decode(raw,5,710,10)*10,cameras=Array.from({length:5},(_,i)=>decode(raw,996,i*144+6,8)*10),frame=decode(raw,6,528,12);
   out.soak.checks.push({at_ms:a.at,clock_ms:clock,cameras_ms:cameras,frame_index:frame,expected_frame_index:a.frame_index});
   for(const [gate,pass]of [['recording clock',Math.abs(clock-a.at)<160],[r.cameras===false?'empty camera panes':'camera clocks',cameraPass(raw,clock,cameras)],['source frame',Math.abs(frame-(a.frame_index??0))<12]])if(!pass)out.content_failures.push({phase:'soak',gate,at_ms:a.at,error:'Saved '+gate+' stale or incorrect'});
   await checkAudio(a.at,null);
  });
 }
 out.mono_fold_below_floor=out.audio.some(a=>a.host_mono.amplitude<.006);
 out.content_pass=out.content_failures.length===0;
 out.source_steady_pass=out.source_cadence.every(p=>p.steady_pass);out.source_transient_pass=out.source_cadence.every(p=>p.transient_pass);
 out.result=!out.content_pass?'content-fail':!out.nominal_ceiling_pass?'cadence-target-mismatch':!out.steady_pass||!out.source_steady_pass||out.soak?.pass===false?'steady-quality-fail':!out.transient_pass||!out.source_transient_pass?'transition-quality-fail':'pass';
 out.native_caveats=out.strict_timestamp_pass&&!out.mono_fold_below_floor?'none observed in this run':'Equal native timestamps and/or mono-fold floor remain separately flagged';
}catch(e){out.error=e.stack;out.result='fail';}
await writeFile(path.replace(/\.json$/,'-validation.json'),JSON.stringify(out,null,2));
console.log(out.result,JSON.stringify(out.cadence),out.content_failures.length?'content failures: '+JSON.stringify(out.content_failures):'');
if(out.result!=='pass')process.exitCode=1;
