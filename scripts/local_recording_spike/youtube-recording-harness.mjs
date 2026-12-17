import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,createRoom,guest,devices,start,stop,download,reopen,verifyBookmarks,cleanup,evaluate,room,until,delay,clickRoom,fillRoom,chat,output} from './harness.mjs';
const id=process.env.YOUTUBE_VIDEO_ID||'YE7VzlLtp-4';
const b=await connect(),r={date:new Date().toISOString(),browser:b.version,result:'running',participants:2,video_id:id,
 scope:'Actual visible official YouTube embed captured through native tab sharing; local standalone VP8/Opus export, source/voice audio and bookmarks. No media URL extraction/download.',
 attribution:{title:'Big Buck Bunny',author:'Blender Foundation',source:'https://www.youtube.com/watch?v='+id,
  license:'CC BY 3.0',license_url:'https://creativecommons.org/licenses/by/3.0/',license_statement:'https://peach.blender.org/about/',
  credit:'(c) copyright 2008, Blender Foundation / www.bigbuckbunny.org',changes:'Excerpts captured from the visible YouTube player, scaled and combined with synthetic conference participants.'},
 phases:[]};let host,guests=[],distraction;
const save=()=>writeFile(join(output,'youtube-recording.json'),JSON.stringify(r,null,2));
async function selectYouTube(){
 await clickRoom(host,'open-switch-video');await until(()=>room(host,"document.getElementById('switch-video-dialog')?.open"),'source chooser');
 await fillRoom(host,'switch-video-source','https://www.youtube.com/watch?v='+id);await clickRoom(host,'switch-video-submit');
 await until(async()=>{const s=await room(host,'ReviewPlaybackNative.read()');if(s.error)throw Error('YouTube player: '+s.error);return s.ready&&s.video_id===id;},'YouTube ready',60000);
 assert.equal(await room(host,"document.getElementById('drawing-pencil').disabled"),true);
}
async function seek(seconds){
 await room(host,`(()=>{const e=document.getElementById('video-seek');e.value=${seconds};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await until(async()=>Math.abs((await room(host,'ReviewPlaybackNative.read()')).position-seconds)<.75,'YouTube seek');
 await delay(1500);
}
async function playback(playing){
 const state=await room(host,'ReviewPlaybackNative.read()');
 if((state.state===1)!==playing)await clickRoom(host,'video-play-pause');
 await until(()=>room(host,`ReviewPlaybackNative.read().state===${playing?1:2}`),'player '+(playing?'playing':'paused'),30000);
}
async function phase(label,seconds,{sourceAudio=true,focused=true,reference=false}={}){
 const begin=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames})');
 const p={label,begin_ms:begin.at,source_audio_expected:sourceAudio,focused,source_begin:await room(host,'ReviewPlaybackNative.read()'),samples:[]};r.phases.push(p);
 await evaluate(host,`LocalRecordingLab.recorder.bookmark('probe',${JSON.stringify(label)})`);
 for(let i=0;i<seconds;i++){
  await delay(1000);
  p.samples.push(await evaluate(host,"({at:LocalRecordingLab.recorder.elapsed(),focus:document.hasFocus(),visibility:document.visibilityState,active:LocalRecordingLab.recorder.active,source:document.getElementById('workspace').contentWindow.ReviewPlaybackNative.read()})"));
  assert(p.samples.at(-1).active,'Recording stopped unexpectedly');
  if(reference&&i===2){
   const clip=await evaluate(host,"(()=>{const f=document.getElementById('workspace'),a=f.getBoundingClientRect(),s=f.contentDocument.getElementById('video-player-host').getBoundingClientRect(),sx=a.width/f.offsetWidth,sy=a.height/f.offsetHeight;return{x:a.x+(f.clientLeft+s.x)*sx,y:a.y+(f.clientTop+s.y)*sy,width:s.width*sx,height:s.height*sy,device_pixel_ratio:devicePixelRatio,viewport_width:innerWidth,viewport_height:innerHeight,parent_scroll_y:scrollY};})()");
   assert(Math.abs(clip.device_pixel_ratio-1)<1e-4,'Viewport reference assumes a one-to-one pixel scale');
   const at=await evaluate(host,'LocalRecordingLab.recorder.elapsed()');
   // Capture the viewport, then crop in the independent validator. CDP clip
   // coordinates and DOM viewport coordinates differ once the page scrolls.
   const png=await b.send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false},host.session);
   p.live_reference={at_ms:at,after_ms:await evaluate(host,'LocalRecordingLab.recorder.elapsed()'),viewport_screenshot:true,clip,path:join(output,label.replaceAll(' ','-')+'-live.png')};await writeFile(p.live_reference.path,Buffer.from(png.data,'base64'));
  }
 }
 const end=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames})');
 p.end_ms=end.at;p.paint_fps=(end.frames-begin.frames)*1000/(end.at-begin.at);await save();console.log(label,p.paint_fps.toFixed(1),'paint fps');
}
try{
 const f=await createRoom(b);host=f.host;guests=[await guest(b,f.invitation,1)];await devices(host,guests);
 await selectYouTube();await seek(60);
 await room(host,"(()=>{const v=document.getElementById('video-volume');v.value=100;v.dispatchEvent(new Event('input',{bubbles:true}));})()");
 if(await room(host,'ReviewPlaybackNative.read().muted'))await clickRoom(host,'video-mute');
 await playback(true);await delay(2000);
 r.embed=await room(host,"({src:document.querySelector('#video-player-host iframe')?.src,source:ReviewPlaybackNative.read()})");assert(r.embed.src.includes('youtube'));
 await b.click(host,'capture-workspace');
 await until(()=>evaluate(host,"!!LocalRecordingLab.recorder.sourceOverride||!!document.getElementById('record-error').textContent"),'native tab capture');
 r.capture=await evaluate(host,"({error:document.getElementById('record-error').textContent,settings:LocalRecordingLab.recorder.sourceOverride?.settings,audio:LocalRecordingLab.recorder.sourceOverride?.audioTracks.map(t=>t.getSettings())})");
 assert(!r.capture.error,r.capture.error);assert.equal(r.capture.audio.length,1);
 await start(host,guests,'video/webm;codecs=vp8,opus');
 await phase('YouTube playing',12,{reference:true});
 await playback(false);await phase('YouTube paused',6,{sourceAudio:false,reference:true});
 await seek(45);await phase('YouTube backward seek paused',4,{sourceAudio:false,reference:true});
 await playback(true);await phase('YouTube resumed',8);
 await clickRoom(host,'video-mute');await until(()=>room(host,'ReviewPlaybackNative.read().muted'),'muted');await phase('YouTube muted',6,{sourceAudio:false});
 await clickRoom(host,'video-mute');await until(()=>room(host,'!ReviewPlaybackNative.read().muted'),'unmuted');await phase('YouTube unmuted',6);
 await chat(host,guests[0],'Actual YouTube recording guest message');
 distraction=(await b.send('Target.createTarget',{url:'about:blank'})).targetId;await b.send('Target.activateTarget',{targetId:distraction});
 await phase('Another tab focused',20,{focused:false});
 await b.send('Target.closeTarget',{targetId:distraction});distraction=null;await b.activate(host);
 // Use the already observed audible passage for the post-focus audio check.
 // The movie's natural quiet passage around 85–95 s is not a silence fixture.
 await seek(60);
 await chat(host,null,'Actual YouTube recording restored focus');await phase('Focus restored',8,{reference:true});
 r.manifest=await stop(host);r.download=await download(host);await save();
 r.bookmark_checks=await verifyBookmarks(await reopen(b,r.download));
 assert.equal(r.manifest.status,'complete');assert(r.manifest.bookmarks.some(m=>m.kind==='chat'&&m.message_id));
 assert(r.manifest.source_timeline.some(e=>e.source_id===id));
 assert(r.phases.find(p=>p.label==='Another tab focused').samples.every(s=>!s.focus));
 assert(r.phases.filter(p=>!p.label.includes('paused')).every(p=>p.samples.at(-1).source.position>p.source_begin.position+1));
 r.result='captured-awaiting-validation';
}catch(e){r.result='fail';r.error=e.stack;console.error(e.stack);process.exitCode=1;
 if(host)try{if(await evaluate(host,'LocalRecordingLab.recorder.active')){r.manifest=await evaluate(host,"LocalRecordingLab.recorder.stop('test-error')");r.download=await download(host);}}catch(e){r.preservation_error=e.stack;}}
finally{await save();await writeFile(join(output,'attribution.txt'),JSON.stringify(r.attribution,null,2));
 if(distraction)await b.send('Target.closeTarget',{targetId:distraction});await cleanup(b,host,guests);}
console.log(r.result);
