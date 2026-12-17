import assert from'node:assert/strict';import{writeFile,copyFile}from'node:fs/promises';import{join}from'node:path';
import{connect,createRoom,guest,devices,start,stop,download,reopen,verifyBookmarks,cleanup,evaluate,room,until,delay,clickRoom,setFiles,chat,output}from'./harness.mjs';
const b=await connect(),r={date:new Date().toISOString(),browser:b.version,result:'running',mode:'display',participants:2,
 scope:'Owned local media through the actual nested workspace crop; no YouTube media copied',fixture:process.env.WORKSPACE_PULSE==='1'?'owned AV pulse':'owned continuous tone',phases:[]};let host,guests=[],distraction;
async function phase(name,seconds){
 const a=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames})');
 await evaluate(host,`LocalRecordingLab.recorder.bookmark('probe',${JSON.stringify(name)})`);await delay(seconds*1000);
 const z=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames,focus:document.hasFocus(),active:LocalRecordingLab.recorder.active})');
 assert(z.active,'Capture stopped');r.phases.push({name,seconds,fps:(z.frames-a.frames)*1000/(z.at-a.at),focus:z.focus});
}
try{
 const f=await createRoom(b);host=f.host;guests=[await guest(b,f.invitation,1)];await devices(host,guests);
 const{windowId}=await b.send('Browser.getWindowForTarget',{targetId:host.context});await b.send('Browser.setWindowBounds',{windowId,bounds:{width:1700,height:1200}});
 await room(host,"document.getElementById('video-play-pause').click()");await until(()=>room(host,'ReviewPlaybackNative.read().state===1'),'owned media playing');
 await b.click(host,'capture-workspace');await until(()=>evaluate(host,"!!LocalRecordingLab.recorder.sourceOverride||!!document.getElementById('record-error').textContent"),'workspace capture selected');
 r.capture=await evaluate(host,"({error:document.getElementById('record-error').textContent,settings:LocalRecordingLab.recorder.sourceOverride?.settings,audio:LocalRecordingLab.recorder.sourceOverride?.audioTracks.map(t=>t.getSettings())})");assert(!r.capture.error,r.capture.error);assert.equal(r.capture.audio.length,1);
 await start(host,guests);await phase('playing',4);
 await room(host,"document.getElementById('video-play-pause').click()");await until(()=>room(host,'ReviewPlaybackNative.read().state===2'),'paused');await phase('paused',2);
 await room(host,"(()=>{const e=document.getElementById('video-seek');e.value=1;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()");await delay(600);
 await room(host,"document.getElementById('video-play-pause').click()");await until(()=>room(host,'ReviewPlaybackNative.read().state===1'),'resumed');
 distraction=(await b.send('Target.createTarget',{url:'about:blank'})).targetId;await b.send('Target.activateTarget',{targetId:distraction});await phase('another tab focused',15);
 await b.send('Target.closeTarget',{targetId:distraction});distraction=null;await b.activate(host);
 r.playback=await room(host,"[...document.querySelectorAll('#conference-audio audio')].map(a=>({muted:a.muted,paused:a.paused,volume:a.volume}))");assert(r.playback.every(a=>!a.muted&&!a.paused&&a.volume>0));
 await chat(host,null,'Owned-media workspace capture bookmark');await phase('restored',4);
 // Same-pixel media under a new source identity proves the journal does not
 // silently retain the first source ID after normal source replacement.
 await clickRoom(host,'share-video');await until(()=>room(host,"document.getElementById('share-video-dialog')?.open"),'replacement chooser');
 await room(host,"(()=>{const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){this.id='workspace-replacement';document.body.append(this);HTMLInputElement.prototype.click=original;}else original.call(this);};})()");await clickRoom(host,'choose-share');
 const path=join(output,'replacement.mp4');await copyFile(join(output,'fixture.mp4'),path);const old=await room(host,'ReviewPlaybackNative.read().video_id');await setFiles(host,'workspace-replacement',[path],true);
 await until(()=>room(host,`ReviewPlaybackNative.read().ready&&ReviewPlaybackNative.read().video_id!==${JSON.stringify(old)}`),'replacement source');
 await room(host,"document.getElementById('video-player-host').scrollIntoView({block:'center',behavior:'instant'});document.getElementById('video-play-pause').click()");await phase('replacement source',4);
 r.manifest=await stop(host);r.download=await download(host);r.bookmark_checks=await verifyBookmarks(await reopen(b,r.download));
 assert.equal(r.manifest.status,'complete');assert(new Set(r.manifest.source_timeline.map(e=>e.source_id).filter(Boolean)).size>=2);
 assert(r.manifest.source_timeline.some(e=>e.reason==='position-discontinuity'));assert(r.manifest.source_timeline.some(e=>e.state===2));
 assert(new Set(r.manifest.bookmarks.map(e=>e.source_id).filter(Boolean)).size>=2);r.result='pass';
}catch(e){r.result='fail';r.error=e.stack;console.error(e.stack);process.exitCode=1;if(host)try{if(await evaluate(host,'LocalRecordingLab.recorder.active')){r.manifest=await evaluate(host,"LocalRecordingLab.recorder.stop('test-error')");r.download=await download(host);}}catch(e){r.preservation_error=e.stack;}}
finally{await writeFile(join(output,'workspace-capture.json'),JSON.stringify(r,null,2));if(distraction)await b.send('Target.closeTarget',{targetId:distraction});await cleanup(b,host,guests);}
console.log(r.result);
