import assert from'node:assert/strict';import{mkdir,copyFile,writeFile,readFile}from'node:fs/promises';import{join,resolve}from'node:path';
import{connect,createRoom,guest,devices,start,stop,download,reopen,verifyBookmarks,cleanup,evaluate,room,until,delay,clickRoom,output,app}from'./harness.mjs';
import{selectLocal,selectReplay,selectOwnedEmbed,restoreOwned}from'./source-controls.mjs';
import{execFile}from'node:child_process';import{promisify}from'node:util';
const nativeFocus=async kind=>{if(process.env.FIREFOX_NATIVE_FOCUS==='1')await promisify(execFile)('/nix/store/0zsblbgpf76s35jqrd41ncs8k7vs0cdy-python3-3.14.8-env/bin/python3',['scripts/local_recording_spike/x11-input.py',':103','focus-'+kind]);};
const root=resolve('tmp/local-recording-spike/firefox-modest-20261130/firefox-server');await mkdir(output,{recursive:true});await copyFile(join(root,'fixture.mp4'),join(output,'fixture.mp4'));
const b=await connect(),r={date:new Date().toISOString(),browser:b.version,result:'running',participants:2,scope:'Real Firefox window capture + private OS playback loopback; owned cross-origin media only, no YT audiovisual export',phases:[],transitions:[]};let host,guests=[];
r.participants=Number(process.env.FIREFOX_WINDOW_PARTICIPANTS||2);assert(Number.isInteger(r.participants)&&r.participants>=2&&r.participants<=5);
// Keep source pilots (including embedded B at 770 Hz) distinct from voices.
r.guest_frequencies=[660,1100,880,990].slice(0,r.participants-1);
r.quality_failures=[];
r.hardware_profile=process.env.FIREFOX_HARDWARE_PROFILE||'see resource-limits.txt';
r.guest_source_playback_qualified=process.env.RECORDING_SKIP_GUEST_SOURCE_READY!=='1';
const save=()=>writeFile(join(output,'firefox-window.json'),JSON.stringify(r,null,2));
const sequence=[['local','a'],['local','b'],['embedded','a'],['embedded','b'],['slippi','a'],['slippi','b'],['embedded','a'],['local','a'],['slippi','a'],['local','b']];
try{
 await nativeFocus('firefox');
 const f=await createRoom(b);host=f.host;for(let i=1;i<r.participants;i++)guests.push(await guest(b,f.invitation,i));await devices(host,guests,{guestFrequencies:r.guest_frequencies});await evaluate(host,'LocalRecordingLab.ownedCaptureDebug=true');
 await b.send('permissions.setPermission',{descriptor:{name:'microphone'},state:'granted',origin:app,userContext:host.browserContextId});
 await b.click(host,'refresh-loopback');await until(()=>evaluate(host,"[...document.getElementById('loopback-input').options].some(o=>o.textContent.includes('Recording_Research_Loopback'))"),'native OS loopback input');
 r.inputs=await evaluate(host,"[...document.getElementById('loopback-input').options].map(o=>({label:o.textContent,id:o.value}))");
 await evaluate(host,"document.getElementById('loopback-input').value=[...document.getElementById('loopback-input').options].find(o=>o.textContent.includes('Recording_Research_Loopback')).value");
 await b.click(host,'capture-window');r.step='native window picker';await save();console.log('Waiting for native Firefox picker');
 await until(()=>evaluate(host,"!!LocalRecordingLab.recorder.sourceOverride||!!document.getElementById('record-error').textContent"),'window capture selected',240000);
 r.capture=await evaluate(host,"({settings:LocalRecordingLab.captureSettings,error:document.getElementById('record-error').textContent})");assert(!r.capture.error,r.capture.error);
 await nativeFocus('firefox');
 await until(()=>evaluate(host,"(async()=>{const s=await LocalRecordingLab.windowCapture.snapshot();return !!s.image;})()"),'marker calibration',30000);
 r.calibration=await evaluate(host,'LocalRecordingLab.windowCapture.diagnostics()');await clickRoom(host,'video-play-pause');
 await start(host,guests);r.recording_id=await evaluate(host,'LocalRecordingLab.recorder.meta.id');r.user_context=host.browserContextId;r.memory_samples=[];await save();
 for(const[index,[kind,variant]]of sequence.entries()){
  const at=await evaluate(host,'LocalRecordingLab.recorder.elapsed()');
  if(index){if(kind==='local')await selectLocal(host,join(root,variant==='a'?'fixture.mp4':'local-b.mp4'));else if(kind==='slippi')await selectReplay(host,variant==='a'?'unranked_game1':'FodPlatforms',output);else await selectOwnedEmbed(host,variant,app);r.transitions.push({from:sequence[index-1][0],to:kind,requested_ms:at,ready_ms:await evaluate(host,'LocalRecordingLab.recorder.elapsed()')});}
  await room(host,"document.getElementById('video-player-host').scrollIntoView({block:'center',behavior:'instant'})");await delay(900);
  const a=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames})'),label=`${index}: ${kind} ${variant}`;
  await evaluate(host,`LocalRecordingLab.recorder.bookmark('switch_probe',${JSON.stringify(label)})`);await delay(2200);
  const z=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames,active:LocalRecordingLab.recorder.active,unavailable:LocalRecordingLab.recorder.lastSource?.capture_unavailable})');
  assert(z.active&&!z.unavailable,JSON.stringify(z));const source=await room(host,'ReviewPlaybackNative.read()');
  r.phases.push({index,label,kind,variant,source_id:source.video_id,begin_ms:a.at,end_ms:z.at,fps:(z.frames-a.frames)*1000/(z.at-a.at)});if(r.phases.at(-1).fps<=24)r.quality_failures.push(label+': '+r.phases.at(-1).fps+' fps <= 24');console.log(label,r.phases.at(-1).fps.toFixed(2));await save();
  r.memory_samples.push({at_ms:z.at,bytes:await readFile('/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/recording-modest-firefox-20261130.scope/memory.current','utf8').then(Number).catch(()=>null)});
 }
 await selectOwnedEmbed(host,'a',app);await delay(900);
 const focusedAt=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames})'),focusLabel='another window focused';
 await evaluate(host,`LocalRecordingLab.recorder.bookmark('switch_probe',${JSON.stringify(focusLabel)})`);await guests[0].browser.activate(guests[0]);await nativeFocus('chrome');await delay(2500);
 r.focus_trial=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames,focus:document.hasFocus(),visibility:document.visibilityState,active:LocalRecordingLab.recorder.active,unavailable:LocalRecordingLab.recorder.lastSource?.capture_unavailable})');
 assert(r.focus_trial.active&&!r.focus_trial.focus&&!r.focus_trial.unavailable);r.phases.push({index:10,label:focusLabel,kind:'embedded',variant:'a',source_id:'owned_embed:a',begin_ms:focusedAt.at,end_ms:r.focus_trial.at,fps:(r.focus_trial.frames-focusedAt.frames)*1000/(r.focus_trial.at-focusedAt.at)});
 if(r.phases.at(-1).fps<=24)r.quality_failures.push(focusLabel+': '+r.phases.at(-1).fps+' fps <= 24');await b.activate(host);await nativeFocus('firefox');
 const soakSeconds=Number(process.env.FIREFOX_WINDOW_SOAK_SECONDS||0);assert(Number.isInteger(soakSeconds)&&soakSeconds>=0&&soakSeconds<=1800);
 if(soakSeconds){
  r.soak={seconds:soakSeconds,samples:[]};
  for(let n=0;n<soakSeconds;n++){
   if(n===30)await nativeFocus('chrome');if(n===soakSeconds-30)await nativeFocus('firefox');
   const sample=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames,active:LocalRecordingLab.recorder.active,unavailable:LocalRecordingLab.recorder.lastSource?.capture_unavailable,focus:document.hasFocus(),position:LocalRecordingLab.recorder.lastSource?.position})');assert(sample.active&&!sample.unavailable);r.soak.samples.push(sample);
   if(n%30===0){await evaluate(host,`LocalRecordingLab.recorder.bookmark('probe',${JSON.stringify('Window soak '+n+' seconds')})`);console.log('Window soak',n);await save();}
   await delay(1000);
  }
  const a=r.soak.samples[0],z=r.soak.samples.at(-1);r.soak.fps=(z.frames-a.frames)*1000/(z.at-a.at);if(r.soak.fps<=24)r.quality_failures.push('window soak: '+r.soak.fps+' fps <= 24');
 }
 // Losing the captured region must not export unrelated parts of the window.
 await selectOwnedEmbed(host,'a',app);await delay(800);
 await room(host,"document.getElementById('video-player-host').style.visibility='hidden'");await delay(700);
 r.missing_region=await evaluate(host,'({active:LocalRecordingLab.recorder.active,unavailable:LocalRecordingLab.recorder.lastSource?.capture_unavailable})');assert(r.missing_region.active&&r.missing_region.unavailable);
 await room(host,"document.getElementById('video-player-host').style.visibility='' ");await delay(900);
 r.restored=await evaluate(host,'!LocalRecordingLab.recorder.lastSource?.capture_unavailable');assert(r.restored);
 r.manifest=await stop(host);r.download=await download(host);r.bookmark_checks=await verifyBookmarks(await reopen(b,r.download));assert.equal(new Set(r.transitions.map(t=>t.from+'->'+t.to)).size,9);r.result=r.quality_failures.length?'quality-fail':'pass';
}catch(e){r.result='fail';r.error=e.stack;console.error(e.stack);process.exitCode=1;if(host)try{r.calibration=await evaluate(host,'LocalRecordingLab.windowCapture?.diagnostics()');const png=await evaluate(host,'LocalRecordingLab.windowCapture?.debugFrame()');if(png)await writeFile(join(output,'owned-capture-debug.png'),Buffer.from(png,'base64'));if(await evaluate(host,'LocalRecordingLab.recorder.active')){r.manifest=await evaluate(host,"LocalRecordingLab.recorder.stop('test-error')");r.download=await download(host);}}catch(e){r.preservation_error=e.stack;}}
finally{await save();if(host)await restoreOwned(host).catch(()=>{});await cleanup(b,host,guests);}console.log(r.result);
