// Same workload/instrumentation for baseline and candidates. Quality failures
// are reported after preserving the complete recording, never hidden by a retry.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {connect,createRoom,guest,devices,start,stop,chat,download,reopen,verifyBookmarks,cleanup,
  clickRoom,room,evaluate,until,delay,output,setFiles} from './harness.mjs';
const seconds=Number(process.env.SINGLES_SECONDS||90),repeats=Number(process.env.SINGLES_REPEATS||3),
  repeatSeconds=Number(process.env.SINGLES_REPEAT_SECONDS||45),gc=process.env.SINGLES_GC==='1';
const files=['recorder.mjs','frame-clock.mjs','deadline-clock.mjs','canvg-source.mjs','svg-snapshot.mjs','source-adapters.mjs','display-audio-router.mjs',
  'storage.mjs','journal-source.mjs','mediabunny-remux.mjs','generated/canvg.mjs','generated/mediabunny-preserving.mjs','harness.mjs',
  'singles-harness.mjs','../../assets/js/replay_native.mjs','../../assets/js/playback_native.mjs',
  '../../assets/vendor/slippi-player/src/state/replayStore.tsx','../../assets/vendor/slippi-player/runtime.mjs',
  '../../priv/static/assets/js/app.js'];
const hashes=async()=>Object.fromEntries(await Promise.all(files.map(async n=>[n,createHash('sha256').update(await readFile(new URL(n,import.meta.url))).digest('hex')])));
const b=await connect(),r={date:new Date().toISOString(),browser:b.version,mode:'slippi',participants:5,
  fixture:'FodPlatforms',result:'running',quality_failures:[],phases:[],heap:[],forced_gc_between_phases:gc,
  implementation_sha256:await hashes()};let host,guests=[],distraction;
const save=()=>writeFile(join(output,'singles.json'),JSON.stringify(r,null,2));
async function seek(seconds){
 await room(host,`(()=>{const e=document.getElementById('video-seek');e.value=${seconds};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await delay(70);
 await room(host,`(()=>{const e=document.getElementById('video-seek');e.value=${seconds};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await until(()=>room(host,`Math.abs(ReviewPlaybackNative.read().position-${seconds})<2`),'authoritative seek settled');
}
async function heap(label){
 const before=await b.send('Runtime.getHeapUsage',{},host.session),began=performance.now();
 if(gc)await b.send('HeapProfiler.collectGarbage',{},host.session);
 const after=await b.send('Runtime.getHeapUsage',{},host.session),dom=await b.send('Memory.getDOMCounters',{},host.session);
 const sample={label,before,after,dom,gc_ms:gc?performance.now()-began:null};r.heap.push(sample);await save();return sample;
}
async function phase(name,n,{hidden=false,playing=true}={}){
 await b.send('Target.activateTarget',{targetId:hidden?distraction:host.context});
 await until(()=>evaluate(host,`document.hidden===${hidden}`),'phase visibility');
 await evaluate(host,`(()=>{const r=LocalRecordingLab.recorder;r.bookmark('probe',${JSON.stringify(name+' begins')});r.__phase={gaps:Array(1002).fill(0),paint:Array(1002).fill(0),callbacks:0,frames:0,duplicates:0,max_gap_ms:0};})()`);
 const row={name,seconds:n,hidden,samples:[]},began=performance.now();r.phases.push(row);
 while(performance.now()-began<n*1000){
  const sample=await evaluate(host,`(()=>{const r=LocalRecordingLab.recorder;return{at:r.elapsed(),frames:r.meta.stats.frames,source:r.lastSource?.frame_index,
   visibility:document.visibilityState,focus:document.hasFocus(),active:r.active,error:r.error,tiles:document.getElementById('workspace').contentDocument.querySelectorAll('.conference-tile[data-video=true]').length};})()`);
  row.samples.push(sample);assert(sample.active,sample.error);assert.equal(sample.tiles,5,'A participant tile disappeared');
  if(row.samples.length%30===0){console.log(name,row.samples.length,'seconds');await save();}
  await delay(1000);
 }
 const a=row.samples[0],z=row.samples.at(-1);row.paint_fps=(z.frames-a.frames)/((z.at-a.at)/1000);
 row.timing=await evaluate(host,'LocalRecordingLab.recorder.__phase');
 await evaluate(host,`LocalRecordingLab.recorder.bookmark('probe',${JSON.stringify(name+' ends')})`);
 if(row.paint_fps<=24)r.quality_failures.push(`${name}: ${row.paint_fps.toFixed(3)} fps <= 24`);
 if(playing&&new Set(row.samples.map(s=>s.source)).size<Math.min(3,row.samples.length))r.quality_failures.push(name+': stale source');
 assert(row.samples.every(s=>(s.visibility==='hidden')===hidden));
 console.log(name,row.paint_fps.toFixed(2),'fps');await save();
}
async function drawing(){
 await clickRoom(host,'drawing-pencil');await until(()=>room(host,"document.getElementById('drawing-canvas')?.dataset.input==='true'"),'drawing input');
 const box=await evaluate(host,"(()=>{const f=document.getElementById('workspace'),c=f.contentDocument.getElementById('drawing-canvas');c.scrollIntoView({block:'center',behavior:'instant'});f.scrollIntoView({block:'start',behavior:'instant'});const r=c.getBoundingClientRect(),b=f.getBoundingClientRect();return{x:b.x+r.x+r.width*.25,y:b.y+r.y+r.height*.35,w:r.width,h:r.height};})()");
 await b.send('Input.dispatchMouseEvent',{type:'mousePressed',x:box.x,y:box.y,button:'left',buttons:1,clickCount:1},host.session);
 for(let i=1;i<=8;i++)await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:box.x+box.w*.04*i,y:box.y+box.h*.025*i,button:'left',buttons:1},host.session);
 await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:box.x+box.w*.32,y:box.y+box.h*.2,button:'left',buttons:0},host.session);
 await chat(host,null,'Paused singles drawing.');await clickRoom(host,'drawing-save');
 await until(()=>room(host,"document.getElementById('drawing-canvas')?.dataset.input!=='true'"),'drawing saved');
}
try{
 const f=await createRoom(b);host=f.host;
 distraction=(await b.send('Target.createTarget',{url:'about:blank'})).targetId;
 r.host_window=await b.send('Browser.getWindowForTarget',{targetId:host.context});
 assert.equal((await b.send('Browser.getWindowForTarget',{targetId:distraction})).windowId,r.host_window.windowId);
 await b.send('Browser.setWindowBounds',{windowId:r.host_window.windowId,bounds:{width:1600,height:1200}});
 for(let i=1;i<5;i++)guests.push(await guest(b,f.invitation,i));await devices(host,guests);
 await clickRoom(host,'upload-replay');await until(()=>room(host,"document.getElementById('replay-dialog')?.open"),'replay chooser');
 await room(host,"(()=>{const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){this.id='singles-replay';document.body.append(this);HTMLInputElement.prototype.click=original;}else original.call(this);};})()");
 await clickRoom(host,'choose-replay');const path=join(output,'FodPlatforms.slp');await writeFile(path,gunzipSync(await readFile('test/fixtures/slippi/FodPlatforms.slp.gz')));await setFiles(host,'singles-replay',[path],true);
 await until(()=>room(host,"ReviewPlaybackNative.read()?.ready&&ReviewPlaybackNative.read().video_id.startsWith('slippi_replay:')"),'singles ready',60000);
 r.source=await room(host,'ReviewPlaybackNative.read()');assert(r.source.duration>160);
 const rate=Number(process.env.RECORDING_CPU_RATE||1);assert(Number.isFinite(rate)&&rate>=1&&rate<=20);
 const benchmark=()=>evaluate(host,`(async()=>{
   const work=()=>{let sum=0;const start=performance.now();for(let i=1;i<2000000;i++)sum+=Math.sqrt(i)%13;return {ms:performance.now()-start,sum};};
   work();const main=[work(),work(),work()];
   const code='onmessage=()=>{let sum=0;const start=performance.now();for(let i=1;i<2000000;i++)sum+=Math.sqrt(i)%13;postMessage({ms:performance.now()-start,sum});}';
   const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'})),worker=new Worker(url);
   try{const result=await new Promise(resolve=>{worker.onmessage=e=>resolve(e.data);worker.postMessage('go');});return {main,worker:result};}finally{worker.terminate();URL.revokeObjectURL(url);}
 })()`);
 r.hardware={profile:process.env.RECORDING_HARDWARE_PROFILE||'unrestricted',cpu_throttle_rate:rate,
   guests_in_separate_browser:!!b.guestBrowser,before:await benchmark()};
 if(rate!==1)await b.send('Emulation.setCPUThrottlingRate',{rate},host.session);
 r.hardware.after=await benchmark();
 const info=await b.send('SystemInfo.getProcessInfo'),pid=info.processInfo.find(p=>p.type==='browser').id;
 r.hardware.browser_pid=pid;r.hardware.cgroup=await readFile('/proc/'+pid+'/cgroup','utf8');
 r.hardware.cpu_affinity=(await readFile('/proc/'+pid+'/status','utf8')).split('\n').find(l=>l.startsWith('Cpus_allowed_list:'));
 await heap('prepared');
 // Bounded histograms distinguish ignored callbacks, paint duration and actual
 // frame cadence. Wrapping is identical for every baseline/candidate run.
 await evaluate(host,`(()=>{const r=LocalRecordingLab.recorder,paint=r.paint.bind(r);r.paint=async function(now){const p=r.__phase,before=r.meta?.stats.frames,t=performance.now();await paint(now);
  if(!p)return;p.callbacks++;if(r.meta.stats.frames===before)return;p.frames++;const wall=performance.now()-t;p.paint[Math.min(1001,Math.ceil(wall))]++;
  if(p.last!==undefined){const gap=now-p.last;p.gaps[Math.min(1001,Math.ceil(gap))]++;p.max_gap_ms=Math.max(p.max_gap_ms,gap);}p.last=now;
  if(p.source===r.lastSource?.frame_index)p.duplicates++;p.source=r.lastSource?.frame_index;};})()`);
 await start(host,guests);await clickRoom(host,'video-play-pause');await phase('foreground',8);
 await clickRoom(host,'video-play-pause');await phase('paused',4,{playing:false});await drawing();await seek(5);await clickRoom(host,'video-play-pause');
 await phase('hidden-first-pass',seconds,{hidden:true});await heap('first-pass');await phase('restored',8);
 for(let i=1;i<=repeats;i++){await seek(5);await phase('repeat-'+i,repeatSeconds,{hidden:true});await heap('repeat-'+i);}
 await phase('final-restored',8);await chat(host,null,'Singles capture complete.');
 r.manifest=await stop(host);assert.equal(r.manifest.status,'complete',r.manifest.error);r.download=await download(host);
 r.bookmark_checks=await verifyBookmarks(await reopen(b,r.download));r.implementation_unchanged=JSON.stringify(r.implementation_sha256)===JSON.stringify(await hashes());assert(r.implementation_unchanged);
 r.result=r.quality_failures.length?'quality-fail':'pass';
}catch(e){r.result='fail';r.error=e.stack;console.error(e.stack);process.exitCode=1;
 if(host)try{if(await evaluate(host,'LocalRecordingLab.recorder.active')){r.manifest=await evaluate(host,"LocalRecordingLab.recorder.stop('test-error')");r.download=await download(host);}}catch(e){r.preservation_error=e.stack;}}
finally{await save();if(distraction)await b.send('Target.closeTarget',{targetId:distraction});await cleanup(b,host,guests);}
console.log(r.result,r.quality_failures);if(r.result!=='pass')process.exitCode=1;
