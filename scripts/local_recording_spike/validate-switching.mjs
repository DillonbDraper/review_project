import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {command} from '../recording_spike/compose.mjs';
import {tonePeak} from './audio-tone.mjs';
const path=process.env.SOURCE_REPORT,r=JSON.parse(await readFile(path,'utf8')),file=r.download.video;
const out={date:new Date().toISOString(),result:'fail',scope:'Independent exported-file decode, source/camera pixels, distinct source pilots and voice deduplication',phases:[],frames:[]};
const voices=r.guest_frequencies||[660];
const decode=(raw,x,y,cell)=>{let n=0;for(let bit=0;bit<20;bit++){const k=(y*1280+x+bit*cell)*3;if(raw[k]+raw[k+1]+raw[k+2]>384)n+=2**bit;}return n;};
try{
 out.decoder=(await command('ffmpeg',['-v','error','-i',file,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(out.decoder.trim(),'');
 for(const p of r.phases){
  const at=(p.begin_ms+850)/1000,mark=r.manifest.bookmarks.find(b=>b.label===p.label);
  const raw=(await command('ffmpeg',['-v','error','-ss',String(at),'-i',file,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{binary:true})).stdout;
  assert.equal(raw.length,1280*720*3);
  const pcm=(await command('ffmpeg',['-v','error','-ss',String(at),'-i',file,'-t','0.7','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true})).stdout;
  const samples=new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength));
  const pilots=Object.fromEntries([...new Set([220,280,330,770,440,...voices])].map(f=>[f,tonePeak(samples,f)]));
  const expected=p.kind==='slippi'?null:p.kind==='local'?(p.variant==='a'?220:280):(p.variant==='a'?330:770);
  const clock=decode(raw,5,710,10)*10,cameras=Array.from({length:r.participants||2},(_,i)=>decode(raw,996,i*144+6,8)*10);
  const source=p.kind==='slippi'?decode(raw,6,528,12)/60:decode(raw,12,12,24)/30;
  const expectedSource=(p.kind==='slippi'?mark.source_frame_index/60:mark.source_seconds)+(at*1000-mark.recording_ms)/1000;
  const row={label:p.label,at_s:at,recording_clock_ms:clock,cameras_ms:cameras,source_counter_s:source,expected_source_s:expectedSource,expected_pilot:expected,pilots};out.phases.push(row);
  assert(Math.abs(clock-at*1000)<160,'Recording clock stale');assert(cameras.every(c=>Math.abs(c-clock)<1500),'Camera stale');
  assert(Math.abs(source-expectedSource)<.5,'Source imagery does not match its visit: '+JSON.stringify(row));
  for(const f of [220,280,330,770])assert(f===expected?pilots[f].amplitude>.008:pilots[f].amplitude<.003,'Missing selected audio or stale previous-source audio: '+JSON.stringify(row));
  assert(pilots[440].amplitude>.006&&voices.every(f=>pilots[f].amplitude>.006&&pilots[f].amplitude<.022),'Missing or duplicated participant audio: '+JSON.stringify(row));
 }
 // Geometry references are captured before drawing/cameras. At least one
 // reference per ready phase must independently survive encoding/remux.
 for(const p of r.phases){
  // Long recordings thin references to a two-second cadence. Select an actual
  // source-matched sample within the phase instead of requiring an arbitrary
  // smaller window that can fall between those retained references.
  const ref=r.manifest.source_samples.filter(s=>s.source_id===p.source_id&&s.recording_ms>=p.begin_ms&&s.recording_ms<=p.end_ms).sort((a,b)=>Math.abs(a.recording_ms-(p.begin_ms+p.end_ms)/2)-Math.abs(b.recording_ms-(p.begin_ms+p.end_ms)/2))[0];assert(ref,'No geometry reference in '+p.label);
  const raw=(await command('ffmpeg',['-v','error','-ss',String(ref.recording_ms/1000),'-i',file,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{binary:true})).stdout;
  const rgb=[];for(let y=0;y<12;y++)for(let x=0;x<24;x++){const k=(Math.floor(32+(y+.5)*460/12)*1280+Math.floor((x+.5)*960/24))*3;rgb.push(...raw.subarray(k,k+3));}
  const mae=rgb.reduce((n,v,i)=>n+Math.abs(v-ref.rgb[i]),0)/rgb.length;out.frames.push({label:p.label,at_ms:ref.recording_ms,rgb_mae:mae});assert(mae<40,'Saved source geometry differs');
 }
 const probe=JSON.parse((await command('ffprobe',['-v','error','-show_streams','-show_packets','-show_entries','stream=index,codec_type,codec_name:packet=stream_index,pts_time,dts_time','-of','json',file])).stdout);
 out.streams=probe.streams;assert.equal(out.streams.length,2,'Source switching changed recording track layout');
 out.packet_timing=probe.streams.map(s=>{const times=probe.packets.filter(p=>p.stream_index===s.index).map(p=>Number(p.dts_time));const gaps=times.slice(1).map((t,i)=>t-times[i]);assert(gaps.every(g=>g>0));return {type:s.codec_type,packets:times.length,max_gap_ms:Math.max(...gaps)*1000};});
 out.result='pass';
}catch(e){out.error=e.stack;process.exitCode=1;}
await writeFile(path.replace(/\.json$/,'-file-validation.json'),JSON.stringify(out,null,2));console.log(out.result,out.error||'',JSON.stringify(out.packet_timing));
