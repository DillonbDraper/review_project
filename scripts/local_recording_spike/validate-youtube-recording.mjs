// Independent saved-byte/pixel/audio checks. No YouTube media endpoint access.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {command} from '../recording_spike/compose.mjs';
import {tonePeak} from './audio-tone.mjs';
const path=process.argv[2],r=JSON.parse(await readFile(path,'utf8')),file=r.download?.video;
const out={date:new Date().toISOString(),result:'fail',input:path,scope:'Actual YouTube standalone export: full decode, native timing, saved source/camera pixels, independent visible-player screenshots, source audio play/pause/mute and conference tones.',phases:[],references:[],live_references:[],audio:[]};
const decodeClock=(raw,x,y,cell)=>{let n=0;for(let b=0;b<20;b++){const k=(y*1280+x+b*cell)*3;if(raw[k]+raw[k+1]+raw[k+2]>384)n+=2**b;}return n*10;};
const picture=async at=>(await command('ffmpeg',['-v','error','-ss',String(at/1000),'-i',file,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{binary:true})).stdout;
const grid=(raw,w=1280)=>{const rgb=[];for(let y=0;y<12;y++)for(let x=0;x<24;x++){const k=(Math.floor(32+(y+.5)*460/12)*w+Math.floor((x+.5)*960/24))*3;rgb.push(...raw.subarray(k,k+3));}return rgb;};
const mae=(a,b)=>a.reduce((n,v,i)=>n+Math.abs(v-b[i]),0)/a.length;
try{
 assert.equal(r.result,'captured-awaiting-validation');assert(file);assert(r.embed.src.includes('youtube-nocookie.com'));
 if(r.same_window_tab)assert(r.same_window_tab.all_hidden&&r.same_window_tab.all_source_available,'Same-window tab change lost its source');
 const probe=JSON.parse((await command('ffprobe',['-v','error','-show_streams','-show_packets','-show_entries','stream=index,codec_type,codec_name,width,height,channels:packet=stream_index,pts_time,dts_time','-of','json',file])).stdout);
 const video=probe.streams.find(s=>s.codec_type==='video'),audio=probe.streams.find(s=>s.codec_type==='audio');
 assert.equal(probe.streams.length,2);assert.equal(video.codec_name,'vp8');assert.equal(audio.codec_name,'opus');assert.deepEqual([video.width,video.height],[1280,720]);
 out.streams=probe.streams;out.timing=probe.streams.map(s=>{const ts=probe.packets.filter(p=>p.stream_index===s.index).map(p=>Number(p.dts_time));const gaps=ts.slice(1).map((t,i)=>t-ts[i]);assert(gaps.every(g=>g>0),'Export must have strictly increasing timestamps');return{type:s.codec_type,packets:ts.length,max_gap_ms:Math.max(...gaps)*1000};});
 out.decoder=await command('ffmpeg',['-v','error','-i',file,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-']);assert.equal(out.decoder.stderr.trim(),'');delete out.decoder.stdout;
 const times=probe.packets.filter(p=>p.stream_index===video.index).map(p=>Number(p.pts_time)*1000);
 for(const p of r.phases){
  const at=p.begin_ms+2500,raw=await picture(at);assert.equal(raw.length,1280*720*3);
  const clock=decodeClock(raw,5,710,10),cameras=[0,1].map(i=>decodeClock(raw,996,i*144+6,8));
  const fps=times.filter(t=>t>=p.begin_ms+1000&&t<p.end_ms).length*1000/(p.end_ms-p.begin_ms-1000);
  const row={label:p.label,encoded_fps:fps,clock_ms:clock,probe_ms:at,cameras_ms:cameras};out.phases.push(row);
  assert(fps>24,'Saved phase misses >24 fps floor: '+p.label);assert(Math.abs(clock-at)<160);assert(cameras.every(t=>Math.abs(t-clock)<1500),'Stale camera');
  const pcm=(await command('ffmpeg',['-v','error','-ss',String(at/1000),'-i',file,'-t','1','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true})).stdout;
  const samples=new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength)),host=tonePeak(samples,440),guest=tonePeak(samples,660);
  // A coarse single-sinusoid fit leaves discussion-pilot leakage when WebRTC
  // stretches its clock. Reject fixed 40 Hz bands around both known pilots;
  // discard 250 ms of filter startup. This only analyzes decoded test output.
  const filtered=(await command('ffmpeg',['-v','error','-ss',String(at/1000-.25),'-i',file,'-t','1.25','-vn','-ac','1','-ar','48000',
    '-af','bandreject=f=440:t=h:w=40,bandreject=f=660:t=h:w=40','-f','f32le','pipe:1'],{binary:true})).stdout;
  const filteredSamples=new Float32Array(filtered.buffer.slice(filtered.byteOffset,filtered.byteOffset+filtered.byteLength)).subarray(12000);
  const nonPilotRms=Math.sqrt(filteredSamples.reduce((n,v)=>n+v*v,0)/filteredSamples.length);
  const sound={label:p.label,at_ms:at,source_audio_expected:p.source_audio_expected,host440:host,guest660:guest,non_pilot_rms:nonPilotRms};out.audio.push(sound);
  assert(host.amplitude>.006&&guest.amplitude>.006,'Conference pilot missing');
  if(!p.source_audio_expected)assert(host.amplitude<.022&&guest.amplitude<.022,'Conference playback duplicated');
  const refs=r.manifest.source_samples.filter(s=>s.recording_ms>=p.begin_ms+500&&s.recording_ms<p.end_ms-200);
  for(const reference of refs.slice(0,3)){
   const frame=await picture(reference.recording_ms),error=mae(grid(frame),reference.rgb);out.references.push({label:p.label,at_ms:reference.recording_ms,mae:error});assert(error<40,'Saved YouTube/source geometry mismatch');
  }
  if(p.live_reference){
   const c=p.live_reference.clip;
   const crop=p.live_reference.viewport_screenshot?`crop=${Math.round(c.width)}:${Math.round(c.height)}:${Math.round(c.x)}:${Math.round(c.y)},`:'';
   const live=(await command('ffmpeg',['-v','error','-i',p.live_reference.path,'-vf',crop+'scale=960:540','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{binary:true})).stdout;
   // A screenshot request takes time (measured before/after in the browser),
   // so moving content is not a reference for a single instantaneous frame.
   // Register within that acquisition interval plus two capture ticks; retain
   // the same pixel-error ceiling and the separate recording-clock checks.
   const windowBegin=p.live_reference.at_ms-2000/30,windowEnd=(p.live_reference.after_ms??p.live_reference.at_ms)+2000/30;
   const candidates=times.filter(t=>t>=windowBegin&&t<=windowEnd);assert(candidates.length,'No reference-window frames');
   let error=Infinity,matchedAt;
   for(const t of candidates){const e=mae(grid(await picture(t)),grid(live,960));if(e<error){error=e;matchedAt=t;}}
   const liveGrid=grid(live,960),mean=liveGrid.reduce((n,v)=>n+v,0)/liveGrid.length,variance=liveGrid.reduce((n,v)=>n+(v-mean)**2,0)/liveGrid.length;
   out.live_references.push({label:p.label,at_ms:p.live_reference.at_ms,after_ms:p.live_reference.after_ms,comparison_window_ms:[windowBegin,windowEnd],matched_export_ms:matchedAt,mae:error,live_variance:variance});
   assert(error<45,'Native tab capture does not match the visible official player');assert(variance>100,'Reference is blank/unavailable');
  }
 }
 const quiet=out.audio.filter(a=>!a.source_audio_expected).map(a=>a.non_pilot_rms).sort((a,b)=>a-b),baseline=quiet[Math.floor(quiet.length/2)];
 out.source_audio={silent_phase_median_residual_rms:baseline,analysis:'40 Hz bandreject filters centered on 440/660 Hz synthetic discussion pilots; 250 ms warmup discarded; saved audio unchanged.'};
 for(const a of out.audio){if(a.source_audio_expected)assert(a.non_pilot_rms>.001&&a.non_pilot_rms>baseline*3,'YouTube source sound missing: '+a.label);else assert(a.non_pilot_rms<.002,'YouTube sound remains while paused/muted: '+a.label);}
 const bg=r.phases.find(p=>p.label==='Another tab focused'),refs=r.manifest.source_samples.filter(s=>s.recording_ms>bg.begin_ms+1000&&s.recording_ms<bg.end_ms-1000);
 assert(refs.length>=2);out.background={samples:bg.samples.length,all_unfocused:bg.samples.every(s=>!s.focus),source_advanced_s:bg.samples.at(-1).source.position-bg.source_begin.position,source_rgb_change:mae(refs[0].rgb,refs.at(-1).rgb)};
 assert(out.background.all_unfocused);assert(out.background.source_advanced_s>10);assert(out.background.source_rgb_change>1,'Background source image did not advance');
 if(r.same_window_tab)assert(bg.samples.every(s=>s.visibility==='hidden'&&!s.unavailable),'Same-window tab capture was not maintained');
 assert(r.bookmark_checks.length>=r.phases.length+2);out.bookmarks={count:r.bookmark_checks.length,max_event_frame_error_ms:Math.max(...r.bookmark_checks.map(b=>Math.abs(b.encoded_recording_ms-b.event_ms)))};
 assert(r.bookmark_checks.every(b=>r.manifest.bookmarks.find(m=>'local-bookmark-'+m.id===b.id)?.recording_ms===b.event_ms));
 out.result='pass';
}catch(e){out.error=e.stack;process.exitCode=1;console.error(e.stack);}
await writeFile(path.replace(/\.json$/,'-validation.json'),JSON.stringify(out,null,2));console.log(out.result);
