import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {auditFirefoxBudget} from './firefox-budget-audit.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {connect,createRoom,guest,devices,start,stop,download,reopen,verifyBookmarks,cleanup,evaluate,room,until,delay,clickRoom,fillRoom,chat,output,app} from './harness.mjs';
const id=process.env.YOUTUBE_VIDEO_ID||'YE7VzlLtp-4';
const b=await connect(),r={date:new Date().toISOString(),browser:b.version,result:'running',participants:2,video_id:id,
 scope:'Actual visible official YouTube embed captured through native Firefox window sharing plus explicitly selected isolated OS playback monitor; local standalone VP8/Opus export, source/voice audio and bookmarks. No media URL extraction/download.',
 attribution:{title:'Big Buck Bunny',author:'Blender Foundation',source:'https://www.youtube.com/watch?v='+id,
  license:'CC BY 3.0',license_url:'https://creativecommons.org/licenses/by/3.0/',license_statement:'https://peach.blender.org/about/',
  credit:'(c) copyright 2008, Blender Foundation / www.bigbuckbunny.org',changes:'Excerpts captured from the visible YouTube player, scaled and combined with synthetic conference participants.'},
 background_kind:'Pre-existing same-window tab and a separate Chrome application window',phases:[]};let host,guests=[],distraction,spareTab;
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
 await until(async()=>{const s=await room(host,'ReviewPlaybackNative.read()');if(s.error)throw Error(s.error);return s.state!==3;},'player leaves buffering before control',15000);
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
  p.samples.push(await evaluate(host,"({at:LocalRecordingLab.recorder.elapsed(),focus:document.hasFocus(),visibility:document.visibilityState,unavailable:!!LocalRecordingLab.recorder.lastSource?.capture_unavailable,active:LocalRecordingLab.recorder.active,source:document.getElementById('workspace').contentWindow.ReviewPlaybackNative.read()})"));
  assert(p.samples.at(-1).active,'Recording stopped unexpectedly');
  if(reference&&i===2){
   const clip=await evaluate(host,"(()=>{const f=document.getElementById('workspace'),a=f.getBoundingClientRect(),s=f.contentDocument.getElementById('video-player-host').getBoundingClientRect(),sx=a.width/f.offsetWidth,sy=a.height/f.offsetHeight;return{x:a.x+(f.clientLeft+s.x)*sx,y:a.y+(f.clientTop+s.y)*sy,width:s.width*sx,height:s.height*sy,device_pixel_ratio:devicePixelRatio,viewport_width:innerWidth,viewport_height:innerHeight,parent_scroll_y:scrollY};})()");
   const at=await evaluate(host,'LocalRecordingLab.recorder.elapsed()');
   // Capture the viewport, then crop in the independent validator. CDP clip
   // coordinates and DOM viewport coordinates differ once the page scrolls.
   const png=await b.send('browsingContext.captureScreenshot',{context:host.context,origin:'viewport',format:{type:'image/png'}});
   const bytes=Buffer.from(png.data,'base64'),sx=bytes.readUInt32BE(16)/clip.viewport_width,sy=bytes.readUInt32BE(20)/clip.viewport_height;
   const pixelClip={...clip,x:clip.x*sx,y:clip.y*sy,width:clip.width*sx,height:clip.height*sy,screenshot_scale_x:sx,screenshot_scale_y:sy};
   p.live_reference={at_ms:at,after_ms:await evaluate(host,'LocalRecordingLab.recorder.elapsed()'),viewport_screenshot:true,clip:pixelClip,css_clip:clip,path:join(output,label.replaceAll(' ','-')+'-live.png')};await writeFile(p.live_reference.path,Buffer.from(png.data,'base64'));
  }
 }
 const end=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames})');
 p.end_ms=end.at;p.paint_fps=(end.frames-begin.frames)*1000/(end.at-begin.at);await save();console.log(label,p.paint_fps.toFixed(1),'paint fps');
}
try{
 spareTab=(await b.send('browsingContext.getTree',{maxDepth:0})).contexts.find(c=>c.url==='about:blank')?.context;assert(spareTab,'Owned initial blank tab missing');
 const f=await createRoom(b);host=f.host;await evaluate(host,"LocalRecordingLab.recorder.researchOptions={timestampPolicy:'bounded-video-ms-v1'}");guests=[await guest(b,f.invitation,1)];await devices(host,guests);
 r.webcodecs=await evaluate(host,"(async()=>({VideoEncoder:typeof VideoEncoder,AudioEncoder:typeof AudioEncoder,vp8:typeof VideoEncoder==='function'?await VideoEncoder.isConfigSupported({codec:'vp8',width:1280,height:720,framerate:30,bitrate:2500000}):null,opus:typeof AudioEncoder==='function'?await AudioEncoder.isConfigSupported({codec:'opus',sampleRate:48000,numberOfChannels:2,bitrate:128000}):null}))()");await save();
 await selectYouTube();
 await room(host,"(()=>{const v=document.getElementById('video-volume');v.value=100;v.dispatchEvent(new Event('input',{bubbles:true}));})()");
 if(await room(host,'ReviewPlaybackNative.read().muted'))await clickRoom(host,'video-mute');
 try{await playback(true);}catch(error){
  r.initial_play_failure={error:error.message,source:await room(host,'ReviewPlaybackNative.read()')};
  if(r.initial_play_failure.source.error&&await room(host,"!!document.getElementById('video-retry')")){
   await clickRoom(host,'video-retry');await until(()=>room(host,'ReviewPlaybackNative.read().ready&&!ReviewPlaybackNative.read().error'),'normal player retry',60000);
   r.play_retry='Normal application Retry playback control';
  }
  const box=await evaluate(host,"(()=>{const f=document.getElementById('workspace'),a=f.getBoundingClientRect(),r=f.contentDocument.getElementById('video-player-host').getBoundingClientRect();return{x:Math.round(a.x+r.x+r.width/2),y:Math.round(a.y+r.y+r.height/2)};})()");
  await b.send('input.performActions',{context:host.context,actions:[{type:'pointer',id:'youtube-play',parameters:{pointerType:'mouse'},actions:[{type:'pointerMove',...box,duration:0},{type:'pointerDown',button:0},{type:'pointerUp',button:0}]}]});
  await until(()=>room(host,'ReviewPlaybackNative.read().state===1'),'official player direct click',20000);
  r.play_recovery='Trusted click on the visible official player';
 }
 await delay(2000);
 r.embed=await room(host,"({src:document.querySelector('#video-player-host iframe')?.src,source:ReviewPlaybackNative.read()})");assert(r.embed.src.includes('youtube'));
 await evaluate(host,'LocalRecordingLab.ownedCaptureDebug=true');
 await b.send('permissions.setPermission',{descriptor:{name:'microphone'},state:'granted',origin:app,userContext:host.browserContextId});
 await b.click(host,'refresh-loopback');
 await until(()=>evaluate(host,"[...document.getElementById('loopback-input').options].some(o=>o.textContent.includes('Recording_Research_Loopback'))"),'explicit playback monitor');
 await evaluate(host,"document.getElementById('loopback-input').value=[...document.getElementById('loopback-input').options].find(o=>o.textContent.includes('Recording_Research_Loopback')).value");
 await b.click(host,'capture-window');console.log('Waiting for native capture picker');
 await until(async()=>{const state=await evaluate(host,"({selected:!!LocalRecordingLab.recorder.sourceOverride,error:document.getElementById('record-error').textContent,progress:LocalRecordingLab.captureProgress})");if(state.progress!==r.capture_progress){r.capture_progress=state.progress;console.log('Capture stage',state.progress);await save();}return state.selected||!!state.error;},'native window capture',60000);
 r.capture=await evaluate(host,"({error:document.getElementById('record-error').textContent,settings:LocalRecordingLab.recorder.sourceOverride?.settings,audio:LocalRecordingLab.recorder.sourceOverride?.audioTracks.map(t=>t.getSettings())})");
 assert(!r.capture.error,r.capture.error);assert.equal(r.capture.audio.length,1);
 await until(()=>evaluate(host,'(async()=>!!(await LocalRecordingLab.windowCapture.snapshot()).image)()'),'native crop calibration');
 r.calibration=await evaluate(host,'LocalRecordingLab.windowCapture.diagnostics()');
 await seek(60);
 await start(host,guests,'video/webm;codecs=vp8,opus');
 await phase('YouTube playing',12,{reference:true});
 await playback(false);await phase('YouTube paused',6,{sourceAudio:false,reference:true});
 await seek(45);await phase('YouTube backward seek paused',4,{sourceAudio:false,reference:true});
 await playback(true);await phase('YouTube resumed',8);
 await clickRoom(host,'video-mute');await until(()=>room(host,'ReviewPlaybackNative.read().muted'),'muted');await phase('YouTube muted',6,{sourceAudio:false});
 await clickRoom(host,'video-mute');await until(()=>room(host,'!ReviewPlaybackNative.read().muted'),'unmuted');await phase('YouTube unmuted',6);
 await chat(host,guests[0],'Actual YouTube recording guest message');
 await seek(60);
 distraction=spareTab;await b.activate({context:distraction,browser:b});
 await phase('Another tab focused',20,{focused:false});
 r.same_window_tab={all_hidden:r.phases.at(-1).samples.every(s=>s.visibility==='hidden'),all_source_available:r.phases.at(-1).samples.every(s=>!s.unavailable)};
 await b.send('browsingContext.close',{context:distraction});distraction=null;await b.activate(host);await seek(60);
 await guests[0].browser.activate(guests[0]);await promisify(execFile)('/nix/store/0zsblbgpf76s35jqrd41ncs8k7vs0cdy-python3-3.14.8-env/bin/python3',['scripts/local_recording_spike/x11-input.py',':103','focus-chrome']);
 await phase('Another window focused',12,{focused:false});
 await b.activate(host);
 // Use the already observed audible passage for the post-focus audio check.
 // The movie's natural quiet passage around 85–95 s is not a silence fixture.
 await seek(60);
 await chat(host,null,'Actual YouTube recording restored focus');await phase('Focus restored',8,{reference:true});
 r.native_diagnostics=await evaluate(host,'LocalRecordingLab.windowCapture.diagnostics()');r.manifest=await stop(host);r.budget_audit=await auditFirefoxBudget(output);r.download=await download(host);await save();
 r.bookmark_checks=await verifyBookmarks(await reopen(b,r.download));
 assert.equal(r.manifest.status,'complete');assert(r.manifest.bookmarks.some(m=>m.kind==='chat'&&m.message_id));
 assert(r.manifest.source_timeline.some(e=>e.source_id===id));
 assert(r.phases.find(p=>p.label==='Another tab focused').samples.every(s=>!s.focus));
 assert(r.phases.find(p=>p.label==='Another window focused').samples.every(s=>!s.focus));
 assert(r.phases.filter(p=>!p.label.includes('paused')).every(p=>p.samples.at(-1).source.position>p.source_begin.position+1));
 r.result='captured-awaiting-validation';
}catch(e){r.result='fail';r.error=e.stack;console.error(e.stack);process.exitCode=1;
 if(host)try{r.player_failure=await room(host,"({source:ReviewPlaybackNative.read(),embed:document.querySelector('#video-player-host iframe')?.src})");const png=await b.send('browsingContext.captureScreenshot',{context:host.context,origin:'viewport',format:{type:'image/png'}});await writeFile(join(output,'failure.png'),Buffer.from(png.data,'base64'));}catch(e){r.diagnostic_error=e.message;}
 if(host)try{if(await evaluate(host,'LocalRecordingLab.recorder.active')){r.manifest=await evaluate(host,"LocalRecordingLab.recorder.stop('test-error')");r.download=await download(host);}}catch(e){r.preservation_error=e.stack;}}
finally{await save();await writeFile(join(output,'attribution.txt'),JSON.stringify(r.attribution,null,2));
 if(distraction)await b.send('browsingContext.close',{context:distraction});await cleanup(b,host,guests);}
console.log(r.result);
