// Independent source flash + tone measurements of browser-composited A/V sync.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,createRoom,guest,devices,start,stop,download,cleanup,clickRoom,evaluate,delay,output} from './harness.mjs';
import {command,probe} from '../recording_spike/compose.mjs';
await mkdir(output,{recursive:true});
await command('ffmpeg',['-v','error','-nostdin','-y','-f','lavfi','-i','testsrc2=size=640x360:rate=30:duration=15',
  '-f','lavfi','-i','sine=frequency=220:sample_rate=48000:duration=15',
  '-vf',"drawbox=x=600:y=300:w=40:h=40:color=black:t=fill,drawbox=x=600:y=300:w=40:h=40:color=white:t=fill:enable='lt(mod(t,1),0.12)'",
  '-af',"volume='if(lt(mod(t,1),0.12),1,0)':eval=frame",'-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-c:a','aac',join(output,'fixture.mp4')]);
const browser=await connect(),report={date:new Date().toISOString(),browser:browser.version,result:'fail',participants:Number(process.env.SYNC_PARTICIPANTS||2)};
let host,guests=[];
try{
  const fixture=await createRoom(browser);host=fixture.host;guests=report.participants===1?[]:[await guest(browser,fixture.invitation,1)];await devices(host,guests);
  await start(host,guests);await clickRoom(host,'video-play-pause');
  let blocker;
  if(process.env.SYNC_HIDDEN==='1'){
    blocker=(await browser.send('Target.createTarget',{url:'about:blank'})).targetId;
    await browser.send('Target.activateTarget',{targetId:blocker});
  }
  await delay(6500);report.visibility=await evaluate(host,'document.visibilityState');
  if(blocker){await browser.activate(host);await browser.send('Target.closeTarget',{targetId:blocker});}
  report.manifest=await stop(host);const saved=await download(host);
  report.probe=await probe(saved.video);
  const pixels=(await command('ffmpeg',['-v','error','-i',saved.video,'-an','-vf','crop=24:24:915:465,scale=1:1',
    '-fps_mode:v','passthrough','-enc_time_base:v','demux','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{binary:true})).stdout;
  const frames=JSON.parse((await command('ffprobe',['-v','error','-select_streams','v:0','-show_frames','-show_entries','frame=best_effort_timestamp_time','-of','json',saved.video])).stdout).frames;
  assert.equal(pixels.length,frames.length*3,'Raw pixels must preserve the variable-rate input frame count');
  const flashes=[];let white=false;
  for(let i=0;i<frames.length;i++){
    const next=pixels[i*3]>220&&pixels[i*3+1]>220&&pixels[i*3+2]>220,time=Number(frames[i].best_effort_timestamp_time);
    if(next&&!white&&time>.8)flashes.push(time);white=next;
  }
  const audio=(await command('ffmpeg',['-v','error','-i',saved.video,'-vn','-ac','1','-ar','48000','-af','bandpass=f=220:width_type=h:width=30','-f','f32le','pipe:1'],{binary:true})).stdout;
  const pcm=new Float32Array(audio.buffer.slice(audio.byteOffset,audio.byteOffset+audio.byteLength)),windows=[];
  for(let start=0;start+960<=pcm.length;start+=960){let power=0;for(let i=start;i<start+960;i++)power+=pcm[i]*pcm[i];windows.push(Math.sqrt(power/960));}
  const threshold=Math.max(...windows)*.45,beeps=[];let loud=false;
  for(let i=0;i<windows.length;i++){const next=windows[i]>threshold;if(next&&!loud&&i*.02>.8)beeps.push(i*.02);loud=next;}
  report.video_flashes_seconds=flashes;report.audio_beeps_seconds=beeps;
  report.offsets_ms=flashes.map(v=>(beeps.reduce((best,a)=>Math.abs(a-v)<Math.abs(best-v)?a:best,beeps[0])-v)*1000);
  assert(flashes.length>=4&&beeps.length>=4);assert(report.offsets_ms.every(ms=>Math.abs(ms)<150),JSON.stringify(report.offsets_ms));
  report.analysis='20-ms audio RMS windows after bandpass filtering; video decoded frame timestamps; positive offset means audio follows video; filter/window delay is included';
  report.result='pass';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(output,process.env.SYNC_HIDDEN==='1'?'sync-hidden.json':'sync.json'),JSON.stringify(report,null,2));await cleanup(browser,host,guests);}
console.log('A/V sync:',report.result);
