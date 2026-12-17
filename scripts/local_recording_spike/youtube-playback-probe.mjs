// Official embed/API only. No display capture, MediaRecorder, screenshots,
// media extraction or saved YouTube audiovisual bytes in this probe.
import{writeFile}from'node:fs/promises';import{join}from'node:path';
import{connect,page,room,evaluate,clickRoom,until,delay,output}from'./harness.mjs';
const id=process.env.YOUTUBE_VIDEO_ID||'M7lc1UVf-VE',b=await connect(),r={date:new Date().toISOString(),browser:b.version,
 scope:'Read-only official-player probe; no YouTube media captured/exported',video_id:id,result:'running',samples:[]};let host;
const sample=async label=>{const s=await room(host,'ReviewPlaybackNative.read()');r.samples.push({label,...s});return s;};
try{
 host=await page(b,{lab:true,persistent:true});await until(()=>room(host,"document.getElementById('room-panel')?.dataset.ready==='true'"),'workspace ready');
 await room(host,`(()=>{const e=document.getElementById('video-source');e.value=${JSON.stringify('https://www.youtube.com/watch?v='+id)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);await clickRoom(host,'load-video');
 await until(async()=>{const s=await room(host,'ReviewPlaybackNative.read()');return s?.ready||s?.error;},'official player ready/error',45000);
 let s=await sample('initial');if(s.error){r.result='player-unavailable';r.player_error=s.error;}
 else{
  await clickRoom(host,'video-play-pause');await delay(5000);s=await sample('after play');
  r.embed=await room(host,"({src:document.querySelector('#video-player-host iframe')?.src,width:document.getElementById('video-player-host').getBoundingClientRect().width,draw_disabled:document.getElementById('drawing-pencil')?.disabled})");
  if(s.state===1&&s.position>0){await room(host,"document.getElementById('video-play-pause').click()");await delay(600);await sample('paused');
   await room(host,"(()=>{const e=document.getElementById('video-seek');e.value=10;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()");await delay(1500);await sample('seek requested 10 seconds');r.result='playback-pass';}
  else r.result='playback-blocked';
 }
 r.recorder_active=await evaluate(host,'LocalRecordingLab.recorder.active');
}catch(e){r.result='probe-fail';r.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{await writeFile(join(output,'youtube-playback-probe.json'),JSON.stringify(r,null,2));await b.close();}
console.log(r.result,r.player_error||r.error||'');
