// Actual workspace/browser capture driver; no new browser automation library.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {connect,createRoom,guest,devices,start,stop,chat,download,reopen,verifyBookmarks,cleanup,
  clickRoom,room,evaluate,until,delay,output,setFiles} from './harness.mjs';
import {command,probe} from '../recording_spike/compose.mjs';
const mode=process.env.SOURCE_MODE||'slippi',seconds=Number(process.env.SOURCE_SECONDS||70),count=Number(process.env.SOURCE_PARTICIPANTS||5);
const browser=await connect(),report={date:new Date().toISOString(),mode,browser:browser.version,participants:count,result:'running',phases:[],captures:[]};
const files=['recorder.mjs','source-adapters.mjs','canvg-source.mjs','svg-snapshot.mjs','display-audio-router.mjs','generated/canvg.mjs','generated/mediabunny-preserving.mjs','package-lock.json','frame-clock.mjs','storage.mjs','mediabunny-remux.mjs','journal-source.mjs','harness.mjs','source-harness.mjs','../../assets/js/replay_native.mjs','../../assets/js/playback_native.mjs'];
const hashes=async()=>Object.fromEntries(await Promise.all(files.map(async n=>[n,createHash('sha256').update(await readFile(new URL(n,import.meta.url))).digest('hex')])));
report.implementation_sha256=await hashes();
let host,guests=[];
let distraction;
const save=()=>writeFile(join(output,`source-${mode}.json`),JSON.stringify(report,null,2));
async function selectReplay(name){
  const old=await room(host,'ReviewPlaybackNative.read().video_id');
  await clickRoom(host,'upload-replay');
  await until(()=>room(host,"document.getElementById('replay-dialog')?.open"),'replay dialog');
  await room(host,"(()=>{const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){this.id='source-replay-file';document.getElementById(this.id)?.remove();document.body.append(this);HTMLInputElement.prototype.click=original;}else original.call(this);};})()");
  await clickRoom(host,'choose-replay');
  const path=name.startsWith('/')?name:join(output,name+'.slp');
  if(!name.startsWith('/'))await writeFile(path,gunzipSync(await readFile(`test/fixtures/slippi/${name}.slp.gz`)));
  await setFiles(host,'source-replay-file',[path],true);
  await until(()=>room(host,`ReviewPlaybackNative.read().ready&&ReviewPlaybackNative.read().video_id!==${JSON.stringify(old)}&&!!document.getElementById('slippi-scene')`),'new replay ready',60000);
  return room(host,'ReviewPlaybackNative.read()');
}
async function seek(seconds){
  await room(host,`(()=>{const e=document.getElementById('video-seek');e.value=${seconds};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await delay(70);
  await room(host,`(()=>{const e=document.getElementById('video-seek');e.value=${seconds};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await delay(350);
}
async function draw(){
  await clickRoom(host,'drawing-pencil');await until(()=>room(host,"document.getElementById('drawing-canvas')?.dataset.input==='true'"),'drawing input');
  const box=await evaluate(host,"(()=>{const f=document.getElementById('workspace'),c=f.contentDocument.getElementById('drawing-canvas');c.scrollIntoView({block:'center',behavior:'instant'});f.scrollIntoView({block:'start',behavior:'instant'});const r=c.getBoundingClientRect(),b=f.getBoundingClientRect();return{x:b.x+r.x+r.width*.25,y:b.y+r.y+r.height*.35,w:r.width,h:r.height};})()");
  await browser.send('Input.dispatchMouseEvent',{type:'mousePressed',x:box.x,y:box.y,button:'left',buttons:1,clickCount:1},host.session);
  for(let i=1;i<=8;i++)await browser.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:box.x+box.w*.04*i,y:box.y+box.h*.025*i,button:'left',buttons:1},host.session);
  await browser.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:box.x+box.w*.32,y:box.y+box.h*.2,button:'left',buttons:0},host.session);
  await chat(host,null,'Paused replay drawing.');await delay(1000);await clickRoom(host,'drawing-save');await delay(700);
}
async function phase(name,n,prepare=()=>browser.activate(host)){
  await prepare();await evaluate(host,`LocalRecordingLab.recorder.bookmark('probe',${JSON.stringify(name+' begins')})`);
  const samples=[],began=performance.now(),entry={name,samples};report.phases.push(entry);
  while(performance.now()-began<n*1000){
    samples.push(await evaluate(host,`({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames,visibility:document.visibilityState,focus:document.hasFocus(),source:LocalRecordingLab.recorder.lastSource?.frame_index??null})`));
    assert(await evaluate(host,'LocalRecordingLab.recorder.active'),await evaluate(host,'LocalRecordingLab.recorder.error'));
    if(samples.length%30===0){await save();console.log(name,samples.length,'seconds recorded');}
    await delay(1000);
  }
  await evaluate(host,`LocalRecordingLab.recorder.bookmark('probe',${JSON.stringify(name+' ends')})`);
  const a=samples[0],b=samples.at(-1),fps=(b.frames-a.frames)/((b.at-a.at)/1000);
  entry.paint_fps=fps;console.log(name,fps.toFixed(2),'fps');
  assert(fps>24,`Slow source capture in ${name}: ${fps}`);
  if(mode==='slippi'&&name!=='paused')assert(b.source>a.source,'Stale source: '+name);
  if(name==='hidden')assert(samples.every(s=>s.visibility==='hidden'));
  if(name==='another tab selected')assert(samples.every(s=>!s.focus));
}
async function exportedPixels(saved){
  const refs=saved.meta.source_samples.filter((_,i)=>i%Math.max(1,Math.floor(saved.meta.source_samples.length/12))===0).slice(0,14);
  const checks=[];
  for(const ref of refs){
    const {stdout}=await command('ffmpeg',['-v','error','-ss',String(ref.recording_ms/1000),'-i',saved.video,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{binary:true});
    assert.equal(stdout.length,1280*720*3);
    const rgb=[];for(let y=0;y<12;y++)for(let x=0;x<24;x++){
      const at=(Math.floor(32+(y+.5)*460/12)*1280+Math.floor((x+.5)*960/24))*3;rgb.push(...stdout.subarray(at,at+3));
    }
    const mae=rgb.reduce((n,v,i)=>n+Math.abs(v-ref.rgb[i]),0)/rgb.length;
    const code=(y,cell)=>{let n=0;for(let bit=0;bit<20;bit++){const i=(y*1280+Math.floor(cell*(bit+.5)))*3;if(stdout[i]+stdout[i+1]+stdout[i+2]>384)n+=2**bit;}return n;};
    const frame=mode==='slippi'?code(528,12):null,clock=code(710,10)*10;
    checks.push({at_ms:ref.recording_ms,encoded_clock_ms:clock,expected_replay_frame:ref.frame_index,encoded_replay_frame:frame,source_rgb_mae:mae});
    assert(Math.abs(clock-ref.recording_ms)<160,'Stale saved recording');
    if(frame!==null)assert(Math.abs(frame-ref.frame_index)<=10,'Stale saved replay');
    assert(mae<40,'Saved source geometry differs: '+JSON.stringify(checks.at(-1)));
  }
  assert(new Set(refs.map(r=>JSON.stringify(r.rgb))).size>3,'Source pixels never changed');
  return checks;
}
try{
  const fixture=await createRoom(browser);host=fixture.host;
  distraction=(await browser.send('Target.createTarget',{url:'about:blank',...(host.browserContextId?{browserContextId:host.browserContextId}:{})})).targetId;
  report.host_window=await browser.send('Browser.getWindowForTarget',{targetId:host.context});
  report.distraction_window=await browser.send('Browser.getWindowForTarget',{targetId:distraction});
  assert.equal(report.host_window.windowId,report.distraction_window.windowId,'Distraction must be another tab in the recording window');
  await browser.send('Browser.setWindowBounds',{windowId:report.host_window.windowId,bounds:{width:1600,height:1200}});
  await browser.activate(host);
  for(let i=1;i<count;i++)guests.push(await guest(browser,fixture.invitation,i));
  if(count>1)await devices(host,guests);
  if(mode==='slippi')report.source=await selectReplay(process.env.SOURCE_REPLAY||'doubles');
  if(mode==='display'){
    report.cross_origin_blocked=await evaluate(host,"(()=>{try{return !document.getElementById('controlled-source').contentWindow.document;}catch(e){return e.name==='SecurityError';}})()");assert(report.cross_origin_blocked);
    await browser.click(host,'play-controlled');
    await browser.click(host,'capture-controlled');
    await until(()=>evaluate(host,"!!LocalRecordingLab.recorder.sourceOverride||!!document.getElementById('record-error').textContent"),'native display capture',45000);
    report.display=await evaluate(host,"({settings:LocalRecordingLab.captureSettings,audio:LocalRecordingLab.recorder.sourceOverride?.audioTracks.map(t=>({label:t.label,settings:t.getSettings()})),error:document.getElementById('record-error').textContent})");
    assert(!report.display.error,report.display.error);assert.equal(report.display.settings.displaySurface,'browser');
  }
  await start(host,guests);if(mode==='slippi')await clickRoom(host,'video-play-pause');
  await phase('foreground',6);
  if(mode==='slippi'){
    await clickRoom(host,'video-play-pause');await phase('paused',4);await draw();
    await seek(1);await chat(host,null,'Backward seek to one second.');await clickRoom(host,'video-play-pause');
  }
  await phase(mode==='display'?'another tab selected':'hidden',seconds,async()=>{
    await browser.send('Target.activateTarget',{targetId:distraction});
    await until(()=>evaluate(host,mode==='display'?"!document.hasFocus()":"document.visibilityState==='hidden'"),'recording tab loses focus / hides');
  });
  await browser.send('Target.closeTarget',{targetId:distraction});distraction=null;await browser.activate(host);
  await phase('restored',6);
  await chat(host,null,'Source capture complete.');report.manifest=await stop(host);
  assert.equal(report.manifest.status,'complete',report.manifest.error);
  const saved=await download(host);report.download={video:saved.video,manifest:saved.manifest};
  report.bookmark_checks=await verifyBookmarks(await reopen(browser,saved));report.pixel_checks=await exportedPixels(saved);
  report.probe=await probe(saved.video);
  report.decode=(await command('ffmpeg',['-v','error','-i',saved.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(report.decode.trim(),'');
  report.implementation_unchanged=JSON.stringify(report.implementation_sha256)===JSON.stringify(await hashes());
  assert(report.implementation_unchanged,'Capture implementation changed during this run');
  report.result='pass';
}catch(error){
  report.result='fail';report.error=error.stack;console.error(error.stack);process.exitCode=1;
  // A failed benchmark must still produce reviewable media rather than close
  // the page while its recorder is running. Never relabel that export a pass.
  if(host)try{
    const active=await evaluate(host,'LocalRecordingLab.recorder.active');
    if(active){report.manifest=await evaluate(host,"LocalRecordingLab.recorder.stop('test-assertion-failed')");
      const saved=await download(host);report.download={video:saved.video,manifest:saved.manifest};}
  }catch(e){report.preservation_error=e.stack;}
}
finally{await save();if(distraction)await browser.send('Target.closeTarget',{targetId:distraction});await cleanup(browser,host,guests);}
console.log(mode,report.result);
