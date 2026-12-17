// File-only checks of actual source motion while another OS window had focus.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {command} from '../recording_spike/compose.mjs';
import {tonePeak} from './audio-tone.mjs';
const path=process.env.SOURCE_REPORT,r=JSON.parse(await readFile(path,'utf8'));
const out={result:'fail',input:path,scope:'Independent saved source/recording/camera counters and audio during the native window-focus soak',samples:[]};
const voices=r.guest_frequencies||[660];
const decode=(raw,x,y,cell)=>{let n=0;for(let bit=0;bit<20;bit++){const k=(y*1280+x+bit*cell)*3;if(raw[k]+raw[k+1]+raw[k+2]>384)n+=2**bit;}return n;};
try{
 assert(r.soak?.samples.length>=120,'No sustained window-capture samples');
 assert(r.soak.samples.filter(s=>s.focus===false).length>=60,'No sustained actual focus loss');
 const selected=r.soak.samples.filter((_,i)=>i%60===5);
 for(const s of selected){
  const raw=(await command('ffmpeg',['-v','error','-ss',String(s.at/1000),'-i',r.download.video,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{binary:true})).stdout;
  assert.equal(raw.length,1280*720*3);
  const row={at_ms:s.at,focus:s.focus,expected_source_seconds:s.position,source_seconds:decode(raw,12,12,24)/30,recording_ms:decode(raw,5,710,10)*10,cameras_ms:Array.from({length:r.participants||2},(_,i)=>decode(raw,996,i*144+6,8)*10)};
  out.samples.push(row);
  assert(Number.isFinite(s.position));assert(Math.abs(row.source_seconds-s.position)<.5,'Captured source became stale');
  assert(Math.abs(row.recording_ms-s.at)<160,'Recording clock became stale');
  assert(row.cameras_ms.every(c=>Math.abs(c-row.recording_ms)<1500),'A camera became stale');
  const pcm=(await command('ffmpeg',['-v','error','-ss',String(s.at/1000),'-i',r.download.video,'-t','0.7','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true})).stdout;
  const samples=new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength));
  row.audio=Object.fromEntries([330,440,...voices].map(f=>[f,tonePeak(samples,f)]));
  assert(row.audio[330].amplitude>.008&&row.audio[440].amplitude>.006&&voices.every(f=>row.audio[f].amplitude>.006&&row.audio[f].amplitude<.022),'Missing or doubled loopback/conference audio');
 }
 out.result='pass';
}catch(e){out.error=e.stack;process.exitCode=1;}
await writeFile(path.replace(/\.json$/,'-soak-validation.json'),JSON.stringify(out,null,2));console.log(out.result,out.error||'');
