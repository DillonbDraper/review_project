// A/V sync from the owned pulse fixture (generate-av-pulse.mjs): a white band
// flash and a 220-Hz beep every 2 s. Shared by the long-session validators.
// Convention: video_minus_audio_ms > 0 means audio is early.
import {command} from '../recording_spike/compose.mjs';
// ITU-R BT.1359 detectability: audio early by >45 ms or late by >125 ms.
export const AUDIO_EARLY_MS=45,AUDIO_LATE_MS=125;

export async function pulseSync(file,{videoTimes,audioStartMs,begin,end,disturbed=[],marks=[]}){
 const pixels=(await command('ffmpeg',['-v','error','-i',file,'-map','0:v:0','-vf','crop=32:32:464:484,scale=1:1:flags=area','-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','rawvideo','-pix_fmt','gray','pipe:1'],{binary:true})).stdout;
 if(pixels.length!==videoTimes.length)throw Error('Decoded frame count differs from packet count');
 // A flash became visible to the compositor after the last dark frame and by
 // the first bright one; the midpoint of that interval is the unbiased onset
 // (the first bright frame alone reads late by 0-1 frame interval).
 const visual=[],previous=new Map();let bright=false;
 for(let i=0;i<pixels.length;i++){const next=pixels[i]>200;if(next&&!bright){visual.push(videoTimes[i]);previous.set(videoTimes[i],videoTimes[i-1]??videoTimes[i]);}bright=next;}
 const pcm=(await command('ffmpeg',['-v','error','-i',file,'-map','0:a:0','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true})).stdout;
 // Read the decoded PCM in place. An hour of mono float PCM is about 660 MiB.
 const samples=new Float32Array(pcm.buffer,pcm.byteOffset,pcm.byteLength/Float32Array.BYTES_PER_ELEMENT),audio=[],size=2400,step=480;
 const cs=[216,218,220,222,224].map(f=>Array.from({length:size},(_,i)=>[Math.cos(2*Math.PI*f*i/48000),Math.sin(2*Math.PI*f*i/48000)]));
 const level=offset=>{let peak=0;for(const c of cs){let a=0,b=0;for(let i=0;i<size;i++){a+=samples[offset+i]*c[i][0];b+=samples[offset+i]*c[i][1];}peak=Math.max(peak,2*Math.hypot(a,b)/size);}return peak;};
 const inRange=offset=>offset>=0&&offset+size<=samples.length;
 let sounding=false;
 for(let start=0;start+size<=samples.length;start+=step){
  const at=audioStartMs+(start+size/2)/48;if(at<begin-2000||at>end+2000){sounding=false;continue;}
  const next=level(start)>.008;if(next&&!sounding)audio.push({coarse:at,start});sounding=next;
 }
 // Refined onset: a rectangular window's tone level rises linearly while the
 // beep enters it, so the window centre is at the onset exactly when the level
 // is half the beep's plateau. The coarse detector (a third of a typical
 // plateau) fires up to ~10 ms early; both are reported.
 for(const x of audio){
  let plateau=0;for(let d=1200;d<=4800;d+=240)if(inRange(x.start+d))plateau=Math.max(plateau,level(x.start+d));
  x.plateau=plateau;x.at=x.coarse;
  for(let d=-1440;d<=1440;d+=48){if(!inRange(x.start+d))continue;if(level(x.start+d)>=plateau/2){x.at=audioStartMs+(x.start+d+size/2)/48;break;}}
 }
 // Exclude pulses shortly after seeks or visibility changes, and the source's
 // own loop/seek discontinuity; they are counted separately.
 const near=t=>disturbed.some(d=>t>=d-500&&t<d+3000),eligible=visual.filter(t=>t>=begin&&t<=end&&!near(t));
 const pulses=eligible.map(t=>{
  const x=audio.reduce((best,y)=>Math.abs(y.at-t)<Math.abs(best.at-t)?y:best,audio[0]),prev=previous.get(t),onset=(prev+t)/2;
  return {video_ms:t,video_previous_ms:prev,audio_ms:x.at,audio_coarse_ms:x.coarse,
   video_minus_audio_ms:onset-x.at,last_frame_minus_audio_ms:t-x.at,uncertainty_ms:(t-prev)/2,legacy_estimator_ms:t-x.coarse,
   hidden:marks.findLast(y=>y.at<=t)?.hidden??false};
 }).filter(p=>Math.abs(p.video_minus_audio_ms)<500);
 const stats=key=>{const v=pulses.map(p=>p[key]).sort((a,b)=>a-b),q=f=>v[Math.min(v.length-1,Math.floor(f*v.length))];return {median:q(.5),p05:q(.05),p95:q(.95),min:v[0],max:v.at(-1)};};
 const main=stats('video_minus_audio_ms');
 const n=pulses.length,mx=pulses.reduce((s,p)=>s+p.video_ms,0)/n,my=pulses.reduce((s,p)=>s+p.video_minus_audio_ms,0)/n;
 const num=pulses.reduce((s,p)=>s+(p.video_ms-mx)*(p.video_minus_audio_ms-my),0),den=pulses.reduce((s,p)=>s+(p.video_ms-mx)**2,0);
 const hidden=pulses.filter(p=>p.hidden).map(p=>p.video_minus_audio_ms).sort((a,b)=>a-b);
 return {pulses:n,visual_onsets:visual.length,audio_onsets:audio.length,unmatched_visual:eligible.length-n,
  median_video_minus_audio_ms:main.median,p05_ms:main.p05,p95_ms:main.p95,min_ms:main.min,max_ms:main.max,
  slope_ms_per_minute:den?num/den*60000:0,mean_ms:my,
  max_frame_uncertainty_ms:Math.max(...pulses.map(p=>p.uncertainty_ms)),
  last_frame_estimator:stats('last_frame_minus_audio_ms'),legacy_estimator:stats('legacy_estimator_ms'),
  audio_plateau:{median:audio.map(x=>x.plateau).sort((a,b)=>a-b)[Math.floor(audio.length/2)]},
  hidden:{pulses:hidden.length,median_ms:hidden[Math.floor(hidden.length/2)]},
  first_minutes:pulses.slice(0,20).map(p=>Math.round(p.video_minus_audio_ms)),last_minutes:pulses.slice(-20).map(p=>Math.round(p.video_minus_audio_ms)),
  series:pulses.map(p=>[Math.round(p.video_ms),+p.video_minus_audio_ms.toFixed(1),+p.uncertainty_ms.toFixed(1)]),
  estimator:'video onset = midpoint of last dark and first bright frame; audio onset = window centre at half the beep plateau (1-ms steps). legacy_estimator = first bright frame minus coarse one-third-level detector (the earlier gate).',
  convention:'video_minus_audio_ms > 0 means audio is early; ITU-R BT.1359 detectability: audio early > 45 ms or late > 125 ms'};
}

export const syncGates=(sync,{minimumPulses=100}={})=>({
 av_sync_within_detectability:{pass:sync.pulses>=minimumPulses&&sync.min_ms>=-AUDIO_LATE_MS&&sync.max_ms<=AUDIO_EARLY_MS,median:sync.median_video_minus_audio_ms,min:sync.min_ms,max:sync.max_ms,pulses:sync.pulses},
 av_sync_no_drift:{pass:Math.abs(sync.slope_ms_per_minute)<1,slope_ms_per_minute:sync.slope_ms_per_minute},
});
