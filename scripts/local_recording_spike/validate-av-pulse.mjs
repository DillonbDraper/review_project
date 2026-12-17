import assert from 'node:assert/strict';import{readFile,writeFile}from'node:fs/promises';
import{command}from'../recording_spike/compose.mjs';
const path=process.env.SOURCE_REPORT;if(!path)throw Error('Set SOURCE_REPORT');const r=JSON.parse(await readFile(path)),file=r.download?.video||r.video;
const result={date:new Date().toISOString(),result:'fail',file};
try{
 const packets=JSON.parse((await command('ffprobe',['-v','error','-select_streams','v:0','-show_packets','-show_entries','packet=pts_time','-of','json',file])).stdout).packets;
 const pixels=(await command('ffmpeg',['-v','error','-i',file,'-vf','crop=32:32:464:484,scale=1:1:flags=area','-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','rawvideo','-pix_fmt','gray','pipe:1'],{binary:true})).stdout;
 assert.equal(pixels.length,packets.length);const visual=[];let bright=false;
 for(let i=0;i<pixels.length;i++){const next=pixels[i]>200;if(next&&!bright)visual.push(Number(packets[i].pts_time));bright=next;}
 const pcm=(await command('ffmpeg',['-v','error','-i',file,'-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true})).stdout;
 const samples=new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength)),audio=[];let sounding=false;
 const size=2400,step=480;
 for(let start=0;start+size<=samples.length;start+=step){let peak=0;
  for(const f of [216,218,220,222,224]){let a=0,b=0;for(let i=0;i<size;i++){const t=2*Math.PI*f*i/48000;a+=samples[start+i]*Math.cos(t);b+=samples[start+i]*Math.sin(t);}peak=Math.max(peak,2*Math.hypot(a,b)/size);}
  const next=peak>.008;if(next&&!sounding)audio.push((start+size/2)/48000);sounding=next;
 }
 result.visual_onsets_s=visual;result.audio_onsets_s=audio;
 result.offsets=visual.filter(t=>t>1).map(t=>{const a=audio.reduce((best,x)=>Math.abs(x-t)<Math.abs(best-t)?x:best,audio[0]);return {video_s:t,audio_s:a,video_minus_audio_ms:(t-a)*1000};});
 result.scope='Alignment of detected source pulses; 50 ms audio window, 10 ms step. Missing pulses are reported separately, not inferred as aligned.';
 result.unmatched_audio_onsets_s=audio.filter(t=>t>1&&!visual.some(v=>Math.abs(v-t)<.2));
 result.unmatched_visual_onsets_s=visual.filter(t=>t>1&&!audio.some(a=>Math.abs(a-t)<.2));
 assert(result.offsets.length>=2,'Missing synchronized pulses');assert(result.offsets.every(x=>Math.abs(x.video_minus_audio_ms)<200),'Captured source audio/video differ by over 200 ms');
 result.max_abs_offset_ms=Math.max(...result.offsets.map(x=>Math.abs(x.video_minus_audio_ms)));result.mean_video_minus_audio_ms=result.offsets.reduce((n,x)=>n+x.video_minus_audio_ms,0)/result.offsets.length;
 result.result='pass';
}catch(e){result.error=e.stack;process.exitCode=1;}
await writeFile(path.replace(/\.json$/,'-av-validation.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({...result,offsets:result.offsets?.length},null,2));
