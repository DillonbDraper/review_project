// Independent file-only proof: native FFmpeg decode, per-frame clocks, source
// references and all five camera barcodes. No access to source media or room.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {command} from '../recording_spike/compose.mjs';
const path=process.env.SOURCE_REPORT;if(!path)throw Error('Set SOURCE_REPORT');
const report=JSON.parse(await readFile(path)),m=report.manifest,file=report.download.video;
const result={date:new Date().toISOString(),input:path,result:'fail',frames:[]};
try{
 const refs=m.source_samples.filter(s=>s.recording_ms>800);
 const step=Math.max(1,Math.floor(refs.length/16));
 for(const ref of refs.filter((_,i)=>i%step===0)){
  const{stdout}=await command('ffmpeg',['-v','error','-ss',String(ref.recording_ms/1000),'-i',file,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{binary:true});
  assert.equal(stdout.length,1280*720*3);
  const code=(x,y,cell)=>{let n=0;for(let b=0;b<20;b++){const k=(y*1280+x+b*cell)*3;if(stdout[k]+stdout[k+1]+stdout[k+2]>384)n+=2**b;}return n;};
  const rgb=[];for(let y=0;y<12;y++)for(let x=0;x<24;x++){
   const k=(Math.floor(32+(y+.5)*460/12)*1280+Math.floor((x+.5)*960/24))*3;rgb.push(...stdout.subarray(k,k+3));
  }
  const clock=code(5,710,10)*10,cameras=Array.from({length:report.participants>1?report.participants:0},(_,i)=>code(996,i*144+6,8)*10);
  const row={at_ms:ref.recording_ms,encoded_clock_ms:clock,camera_clocks_ms:cameras,reference_frame:ref.frame_index,
   encoded_frame:code(6,528,12),source_rgb_mae:rgb.reduce((n,x,i)=>n+Math.abs(x-ref.rgb[i]),0)/rgb.length};
  result.frames.push(row);
  assert(Math.abs(clock-ref.recording_ms)<160,'Recording clock drift');
  if(ref.frame_index!==null)assert(Math.abs(row.encoded_frame-ref.frame_index)<=10,'Stale replay source');
  assert(cameras.every(t=>Math.abs(t-clock)<1500),'Stale camera in saved file: '+JSON.stringify(row));
  assert(row.source_rgb_mae<40,'Saved geometry differs');
 }
 result.decoder=(await command('ffmpeg',['-v','error','-i',file,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(result.decoder,'');
 const raw=JSON.parse((await command('ffprobe',['-v','error','-select_streams','v:0','-show_packets','-show_entries','packet=pts_time,flags','-of','json',file])).stdout).packets;
 const times=raw.map(p=>Number(p.pts_time)),gaps=times.slice(1).map((x,i)=>(x-times[i])*1000).sort((a,b)=>a-b);
 result.video={packets:times.length,encoded_fps:times.length/(m.duration_ms/1000),keyframes:raw.filter(p=>p.flags.includes('K')).length,
  median_gap_ms:gaps[Math.floor(gaps.length/2)],p95_gap_ms:gaps[Math.floor(gaps.length*.95)],max_gap_ms:gaps.at(-1)};
 result.bookmarks={count:report.bookmark_checks.length,max_event_frame_error_ms:Math.max(...report.bookmark_checks.map(c=>Math.abs(c.encoded_recording_ms-c.event_ms)))};
 result.result='pass';
}catch(e){result.error=e.stack;process.exitCode=1;}
await writeFile(path.replace(/\.json$/,'-file-validation.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({...result,frames:result.frames.length},null,2));
