// All ordered type pairs in one continuous recording. The embedded capture
// fixture is OWNED media, not a substitute verdict for YouTube export.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {join,resolve} from 'node:path';
import {connect,createRoom,guest,devices,start,stop,download,reopen,verifyBookmarks,cleanup,evaluate,room,until,delay,clickRoom,setFiles,output,app} from './harness.mjs';
const root=resolve('tmp/local-recording-spike/switching-20261129/server');
await mkdir(output,{recursive:true});await copyFile(join(root,'fixture.mp4'),join(output,'fixture.mp4'));
const b=await connect(),r={date:new Date().toISOString(),browser:b.version,result:'running',participants:2,
  scope:'Owned local files, real Slippi singles, and owned cross-origin videos. No YouTube audiovisual bytes captured.',phases:[],transitions:[]};
let host,guests=[],distraction,viewer;
const direct=process.env.SWITCH_MODE==='direct';
const sequence=direct?[['local','a'],['local','b'],['slippi','a'],['slippi','b'],['local','a']]:[['local','a'],['local','b'],['embedded','a'],['embedded','b'],['slippi','a'],['slippi','b'],['embedded','a'],['local','a'],['slippi','a'],['local','b']];
const save=()=>writeFile(join(output,'switching.json'),JSON.stringify(r,null,2));
async function restore(){await room(host,`(()=>{if(!globalThis.__ownedSwitch)return;const s=__ownedSwitch;clearInterval(s.timer);removeEventListener('message',s.listener);ReviewPlaybackNative.read=s.read;document.getElementById('video-player-host').replaceChildren();delete globalThis.__ownedSwitch;dispatchEvent(new Event('review:player-reset'));})()`);}
async function inputFile(button,choose,path){
  await clickRoom(host,button);
  await until(()=>room(host,`document.getElementById(${JSON.stringify(button==='share-video'?'share-video-dialog':'replay-dialog')})?.open`),'replacement dialog open');
  await room(host,"document.getElementById('switch-input')?.remove()");
  await room(host,"(()=>{const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){document.getElementById('switch-input')?.remove();this.id='switch-input';document.body.append(this);HTMLInputElement.prototype.click=original;}else original.call(this);};})()");
  await clickRoom(host,choose);await until(()=>room(host,"!!document.getElementById('switch-input')"),'replacement file chooser');await setFiles(host,'switch-input',[path],true);
}
async function local(variant){
  await restore();const previous=await room(host,'ReviewPlaybackNative.read()?.video_id');
  await inputFile('share-video','choose-share',join(root,variant==='a'?'fixture.mp4':'local-b.mp4'));
  await until(()=>room(host,`ReviewPlaybackNative.read()?.ready&&ReviewPlaybackNative.read().video_id!==${JSON.stringify(previous)}&&ReviewPlaybackNative.read().video_id.startsWith('local_file:')`),'new local source',60000);
  await clickRoom(host,'video-play-pause');
}
async function replay(variant){
  await restore();const previous=await room(host,'ReviewPlaybackNative.read()?.video_id'),name=variant==='a'?'unranked_game1':'FodPlatforms';
  const path=join(output,name+'.slp');await writeFile(path,gunzipSync(await readFile('test/fixtures/slippi/'+name+'.slp.gz')));
  await inputFile('upload-replay','choose-replay',path);
  await until(()=>room(host,`ReviewPlaybackNative.read()?.ready&&ReviewPlaybackNative.read().video_id!==${JSON.stringify(previous)}&&!!document.getElementById('slippi-scene')`),'new replay',60000);
  await clickRoom(host,'video-play-pause');
}
async function embedded(variant){
  await restore();
  if(await room(host,'ReviewPlaybackNative.read()?.state===1'))await clickRoom(host,'video-play-pause');
  const url=new URL('/__local_recording/controlled-media.html?fixture=embedded-'+variant+'.mp4',app);url.hostname='127.0.0.1';
  await room(host,`(()=>{
    const read=ReviewPlaybackNative.read;ReviewPlaybackNative.clear();
    const f=document.createElement('iframe');f.src=${JSON.stringify(url.href)};f.allow='autoplay';f.style.cssText='width:100%;height:100%;border:0';
    const state=globalThis.__ownedSwitch={read,frame:f,sample:{video_id:${JSON.stringify('owned_embed:'+variant)},ready:false,state:-1,position:0}};
    state.listener=e=>{if(e.source===f.contentWindow&&e.origin===${JSON.stringify(url.origin)}&&e.data?.controlled){Object.assign(state.sample,{ready:e.data.ready,position:e.data.time,duration:e.data.duration,state:e.data.paused?2:1,muted:e.data.muted,volume:80,playback_rate:1});}};
    addEventListener('message',state.listener);state.timer=setInterval(()=>f.contentWindow.postMessage({command:'read'},${JSON.stringify(url.origin)}),80);
    ReviewPlaybackNative.read=()=>({...state.sample});document.getElementById('video-player-host').replaceChildren(f);dispatchEvent(new Event('review:player-reset'));
  })()`);
  await until(()=>room(host,'__ownedSwitch?.sample.ready'),'owned cross-origin ready');
  assert(await room(host,"(()=>{try{return !__ownedSwitch.frame.contentWindow.document;}catch(e){return e.name==='SecurityError';}})()"),'Fixture must be cross-origin');
  await room(host,`__ownedSwitch.frame.contentWindow.postMessage({command:'play'},${JSON.stringify(url.origin)})`);
  await until(()=>room(host,'__ownedSwitch.sample.state===1&&__ownedSwitch.sample.position>.1'),'owned cross-origin playing');
}
async function select(kind,variant){if(kind==='local')await local(variant);else if(kind==='slippi')await replay(variant);else await embedded(variant);}
async function drawing(){
  await clickRoom(host,'drawing-pencil');await until(()=>room(host,"document.getElementById('drawing-canvas')?.dataset.input==='true'"),'drawing input');
  const box=await evaluate(host,"(()=>{const f=document.getElementById('workspace'),c=f.contentDocument.getElementById('drawing-canvas');c.scrollIntoView({block:'center',behavior:'instant'});f.scrollIntoView({block:'start',behavior:'instant'});const a=f.getBoundingClientRect(),r=c.getBoundingClientRect();return{x:a.x+r.x+r.width*.25,y:a.y+r.y+r.height*.35,w:r.width,h:r.height};})()");
  await b.send('Input.dispatchMouseEvent',{type:'mousePressed',x:box.x,y:box.y,button:'left',buttons:1,clickCount:1},host.session);
  for(let i=1;i<=8;i++)await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:box.x+box.w*.04*i,y:box.y+box.h*.025*i,button:'left',buttons:1},host.session);
  await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:box.x+box.w*.32,y:box.y+box.h*.2,button:'left',buttons:0},host.session);
  await clickRoom(host,'drawing-save');await until(()=>room(host,"document.getElementById('drawing-canvas')?.dataset.input!=='true'"),'drawing saved');
}
async function phase(kind,variant,index){
  await room(host,"document.getElementById('video-player-host').scrollIntoView({block:'center',behavior:'instant'})");
  await delay(650);
  const before=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames})');
  const label=`${index}: ${kind} ${variant}`;await evaluate(host,`LocalRecordingLab.recorder.bookmark('switch_probe',${JSON.stringify(label)})`);
  await delay(2200);
  const after=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames,active:LocalRecordingLab.recorder.active,error:LocalRecordingLab.recorder.error,shot:((s)=>({source_id:s?.source_id,frame_index:s?.frame_index,position:s?.position,unavailable:s?.capture_unavailable}))(LocalRecordingLab.recorder.lastSource)})');
  assert(after.active,after.error);assert.equal(after.shot.unavailable,false,JSON.stringify(after));
  const sample=await room(host,'ReviewPlaybackNative.read()');
  const row={label,kind,variant,index,source_id:sample.video_id,source_kind:after.shot.source_id,begin_ms:before.at,end_ms:after.at,fps:(after.frames-before.frames)*1000/(after.at-before.at)};
  r.phases.push(row);console.log(label,row.fps.toFixed(2),'fps');assert(row.fps>24,JSON.stringify(row));await save();
}
try{
  const f=await createRoom(b);host=f.host;guests=[await guest(b,f.invitation,1)];await devices(host,guests);
  const{windowId}=await b.send('Browser.getWindowForTarget',{targetId:host.context});await b.send('Browser.setWindowBounds',{windowId,bounds:{width:1800,height:1350}});
  await clickRoom(host,'video-play-pause');
  if(!direct){await b.click(host,'capture-workspace');
    await until(()=>evaluate(host,"!!LocalRecordingLab.recorder.sourceOverride||!!document.getElementById('record-error').textContent"),'capture selected');
    r.capture=await evaluate(host,"({settings:LocalRecordingLab.recorder.sourceOverride?.settings,error:document.getElementById('record-error').textContent})");assert(!r.capture.error,r.capture.error);
  }else r.capture={mode:'direct; no display permission requested'};
  await start(host,guests);
  r.recording_id=await evaluate(host,'LocalRecordingLab.recorder.meta.id');
  for(const [index,[kind,variant]]of sequence.entries()){
    const began=await evaluate(host,'LocalRecordingLab.recorder.elapsed()');
    if(index)await select(kind,variant);
    if(direct&&process.env.SWITCH_DRAW==='1'&&index)assert(await room(host,"!document.getElementById('drawing-canvas')||document.getElementById('drawing-canvas').hidden"),'Old drawing survived source replacement');
    if(index)r.transitions.push({from:sequence[index-1][0],to:kind,requested_ms:began,ready_ms:await evaluate(host,'LocalRecordingLab.recorder.elapsed()')});
    await phase(kind,variant,index);
    if(direct&&process.env.SWITCH_DRAW==='1'&&[0,3].includes(index))await drawing();
    assert.equal(await evaluate(host,'LocalRecordingLab.recorder.meta.id'),r.recording_id,'Recorder restarted');
  }
  assert.equal(new Set(r.transitions.map(t=>t.from+'->'+t.to)).size,direct?4:9,'Missing a source type pair');
  if(direct){
    const old=await room(host,'ReviewPlaybackNative.read().video_id');
    const invalid=join(output,'invalid.mp4');await writeFile(invalid,'not a video');
    await inputFile('share-video','choose-share',invalid);
    await until(()=>room(host,"document.getElementById('share-status')?.textContent.length>0&&!document.getElementById('choose-share')?.disabled"),'invalid file rejected');
    await delay(500);r.rejected_selection={source_before:old,source_after:await room(host,'ReviewPlaybackNative.read().video_id'),message:await room(host,"document.getElementById('share-status').textContent")};
    assert.equal(r.rejected_selection.source_after,old);await clickRoom(host,'close-share');
    await room(host,'ReviewPlaybackNative.clear()');await delay(600);
    await evaluate(host,"LocalRecordingLab.recorder.bookmark('probe','Source unavailable between visits')");
    r.unavailable=await evaluate(host,"({active:LocalRecordingLab.recorder.active,shot:LocalRecordingLab.recorder.lastSource?.capture_unavailable,bookmark:LocalRecordingLab.recorder.meta.bookmarks.at(-1)})");
    assert(r.unavailable.active&&r.unavailable.shot);assert.equal(r.unavailable.bookmark.source_seconds,null);assert.equal(r.unavailable.bookmark.source_frame_index,null);
    await local('b');await phase('local','b',r.phases.length);
  }
  // Direct renderer clocks must remain live after cross-origin capture visits.
  await replay('b');distraction=(await b.send('Target.createTarget',{url:'about:blank'})).targetId;
  await b.send('Target.activateTarget',{targetId:distraction});
  await until(()=>evaluate(host,direct?"document.visibilityState==='hidden'":"!document.hasFocus()"),'recording hidden/unfocused');
  const a=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frame:LocalRecordingLab.recorder.lastSource.frame_index})');
  await delay(5000);const z=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frame:LocalRecordingLab.recorder.lastSource.frame_index,active:LocalRecordingLab.recorder.active,visibility:document.visibilityState,focus:document.hasFocus()})');
  assert(z.active&&z.frame>a.frame+200);r.background_replay={before:a,after:z};
  await b.send('Target.closeTarget',{targetId:distraction});distraction=null;await b.activate(host);
  r.manifest=await stop(host);assert.equal(r.manifest.status,'complete',r.manifest.error);
  r.download=await download(host);viewer=await reopen(b,r.download);r.bookmark_checks=await verifyBookmarks(viewer);
  for(const p of r.phases){const mark=r.manifest.bookmarks.find(m=>m.label===p.label);assert.equal(mark.source_id,p.source_id);assert(mark.source_visit_id);}
  if(process.env.SWITCH_DRAW==='1'){r.drawing_bookmarks=r.manifest.bookmarks.filter(m=>m.kind==='drawing_posted');assert(r.drawing_bookmarks.length>=2,'Missing automated drawing bookmarks');}
  if(!direct)assert(r.manifest.source_visits.filter(v=>v.source_id==='owned_embed:a').length>=2,'Returning embed needs a separate visit');
  r.result='pass';
}catch(e){r.result='fail';r.error=e.stack;console.error(e.stack);process.exitCode=1;
  if(host)try{if(await evaluate(host,'LocalRecordingLab.recorder.active')){r.manifest=await evaluate(host,"LocalRecordingLab.recorder.stop('test-error')");r.download=await download(host);}}catch(e){r.preservation_error=e.stack;}
}finally{await save();if(distraction)await b.send('Target.closeTarget',{targetId:distraction});if(host)await restore().catch(()=>{});await cleanup(b,host,guests);}
console.log('Switching:',r.result);
