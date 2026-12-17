// Capture failure/lifecycle checks with native browser streams. The launch flag
// auto-selects only owned test tabs; it is not part of the product capture path.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,page,evaluate,until,delay,download,reopen,verifyBookmarks,output} from './harness.mjs';
import {command} from '../recording_spike/compose.mjs';
const browser=await connect(),mode=process.env.DISPLAY_CASES_MODE||'lifecycle';
const report={date:new Date().toISOString(),browser:browser.version,mode,result:'fail',cases:[]};
let host;
async function choose(audio=true){
 await evaluate(host,`(()=>{document.getElementById('record-error').textContent='';globalThis.__captureAudio=${audio};})()`);
 await browser.click(host,'capture-controlled');
 await until(()=>evaluate(host,"!!LocalRecordingLab.recorder.sourceOverride||!!document.getElementById('record-error').textContent"),'capture choice resolved');
 return evaluate(host,"({error:document.getElementById('record-error').textContent,audio:LocalRecordingLab.recorder.sourceOverride?.audioTracks.length,tracks:__lastNativeCapture?.getTracks().map(t=>({kind:t.kind,state:t.readyState,settings:t.getSettings()}))})");
}
async function begin(){await browser.click(host,'record-local');await until(()=>evaluate(host,'LocalRecordingLab.recorder.active'),'recording');}
async function finish(){
 await browser.click(host,'end-controlled');await until(()=>evaluate(host,'!!LocalRecordingLab.recorder.exported'),'capture-ended export',60000);
 const meta=await evaluate(host,'LocalRecordingLab.recorder.meta');assert.equal(meta.stop_reason,'capture-ended');
 const states=await evaluate(host,'__lastNativeCapture.getTracks().map(t=>t.readyState)');assert(states.every(s=>s==='ended'));
 return {meta,states,saved:await download(host)};
}
async function tone(file,at){
 const{stdout}=await command('ffmpeg',['-v','error','-ss',String(at),'-i',file,'-t','0.6','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true});
 const samples=new Float32Array(stdout.buffer.slice(stdout.byteOffset,stdout.byteOffset+stdout.byteLength));let re=0,im=0;
 for(let i=0;i<samples.length;i++){const a=2*Math.PI*220*i/48000;re+=samples[i]*Math.cos(a);im+=samples[i]*Math.sin(a);}
 return {source220:2*Math.hypot(re,im)/samples.length,rms:Math.sqrt(samples.reduce((n,x)=>n+x*x,0)/samples.length)};
}
try{
 host=await page(browser,{lab:true,persistent:true});
 if(browser.kind==='chrome'){
  const {windowId}=await browser.send('Browser.getWindowForTarget',{targetId:host.context});
  await browser.send('Browser.setWindowBounds',{windowId,bounds:{width:1600,height:1200}});
 }
 report.capabilities=await evaluate(host,"({region:!!globalThis.CropTarget,crop:!!globalThis.BrowserCaptureMediaStreamTrack?.prototype.cropTo,display:!!navigator.mediaDevices.getDisplayMedia})");
 if(mode==='unsupported'){
  await browser.click(host,'capture-controlled');await until(()=>evaluate(host,"!!document.getElementById('record-error').textContent"),'visible unsupported error');
  report.cases.push({name:'unsupported region capture',error:await evaluate(host,"document.getElementById('record-error').textContent")});
  assert.equal(await evaluate(host,'!!LocalRecordingLab.recorder.sourceOverride'),false);
 }else{
  // Instrument only acquisition/release; these are real native streams.
  await evaluate(host,"(()=>{const get=navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getDisplayMedia=async options=>{if(globalThis.__captureAudio===false)options.audio=false;if(globalThis.__chooseOther)options.preferCurrentTab=false;globalThis.__captureStage='acquiring';const stream=await get(options);globalThis.__captureStage='acquired';return globalThis.__lastNativeCapture=stream;};})()");
  if(mode==='denied'){
   await evaluate(host,"globalThis.__chooseOther=true");
   const r=await choose();assert(r.error);assert(!r.tracks);report.cases.push({name:'native permission refusal',...r});
  }else{
   // Gesture enforcement is checked in a browser without picker automation.
   await browser.click(host,'play-controlled');
   const missing=await choose(false);assert(!missing.error,missing.error);assert.equal(missing.audio,0);
   await begin();await delay(1700);await evaluate(host,"LocalRecordingLab.recorder.bookmark('probe','No source audio returned')");await delay(900);
   const silent=await finish();report.cases.push({name:'video-only native capture',acquisition:missing,states:silent.states,manifest:silent.saved.manifest,video:silent.saved.video,
    tone:await tone(silent.saved.video,1),bookmarks:await verifyBookmarks(await reopen(browser,silent.saved))});
   assert(report.cases.at(-1).tone.rms<1e-5);
   // Choose a real different tab, then require crop failure and stream cleanup.
   await evaluate(host,"document.title='Capture requester'");
   const other=await page(browser,{lab:true,persistent:true}),targetId=other.context;
   await evaluate(host,"(()=>{globalThis.__chooseOther=true;globalThis.__lastNativeCapture=null;})()");
   const wrong=await choose(false);report.cases.push({name:'wrong selected tab',...wrong});
   assert(wrong.error,'Wrong tab must not silently record unrelated pixels');assert(wrong.tracks?.every(t=>t.state==='ended'));
   await browser.send('Target.closeTarget',{targetId});await evaluate(host,"(()=>{document.title='Local recording lab';globalThis.__chooseOther=false;})()");
   // Native source audio is preserved, including actual mute and pause behavior.
   const audio=await choose(true);assert(!audio.error,audio.error);assert.equal(audio.audio,1);await begin();
   const phases=[];
   for(const[name,command,value,audible]of [['playing','play',undefined,true],['muted','mute',true,false],['unmuted','mute',false,true],['paused','pause',undefined,false],['resumed','play',undefined,true]]){
    await evaluate(host,`LocalRecordingLab.controlled(${JSON.stringify(command)},${JSON.stringify(value)??'undefined'})`);
    await delay(1200);const at=await evaluate(host,'LocalRecordingLab.recorder.elapsed()/1000');
    await evaluate(host,`LocalRecordingLab.recorder.bookmark('probe',${JSON.stringify(name)})`);
    phases.push({name,at,audible});await delay(2300);
    if(name==='unmuted')await evaluate(host,"(()=>{const r=document.getElementById('controlled-region');r.style.width='480px';r.style.height='270px';})()");
   }
   const completed=await finish();
   for(const p of phases){Object.assign(p,await tone(completed.saved.video,p.at+.2));if(p.audible)assert(p.source220>.006,JSON.stringify(p));else assert(p.rms<1e-4,JSON.stringify(p));}
   report.cases.push({name:'source mute/pause, resized region, explicit end sharing',phases,states:completed.states,
    video:completed.saved.video,manifest:completed.saved.manifest,bookmarks:await verifyBookmarks(await reopen(browser,completed.saved))});
   report.decoder=(await command('ffmpeg',['-v','error','-i',completed.saved.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(report.decoder,'');
  }
 }
 report.result='pass';
}catch(e){report.error=e.stack;if(host)try{report.failure_state=await evaluate(host,"({stage:globalThis.__captureStage,tracks:globalThis.__lastNativeCapture?.getTracks().map(t=>({kind:t.kind,state:t.readyState}))})");}catch{}console.error(e.stack);process.exitCode=1;}
finally{await writeFile(join(output,`display-cases-${mode}.json`),JSON.stringify(report,null,2));await browser.close();}
console.log(mode,report.result);
