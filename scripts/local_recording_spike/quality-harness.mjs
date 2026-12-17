// Fixed-dwell, five-person benchmark. One run per invocation, no silent retries
// or changed implementation during recording. Owned embedded media only.
import assert from 'node:assert/strict';
import {mkdir,copyFile,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {connect,createRoom,guest,devices,start,stop,download,reopen,verifyBookmarks,cleanup,evaluate,room,until,delay,clickRoom,chat,output,app} from './harness.mjs';
import {selectLocal,selectReplay,selectOwnedEmbed,restoreOwned} from './source-controls.mjs';
import {recordingQuality} from './recording-quality.mjs';
import {auditFirefoxBudget} from './firefox-budget-audit.mjs';
const fixtureRoot=resolve(process.env.QUALITY_FIXTURE_ROOT||'tmp/local-recording-spike/quality-20261130/server');
const pilot=process.env.QUALITY_PILOT==='1';
const quality=recordingQuality({profile:process.env.QUALITY_PROFILE||'720p30',readback:process.env.QUALITY_READBACK||'full',sourceOnly:pilot});
const direct=pilot||process.env.QUALITY_DIRECT==='1',dwell=Number(process.env.QUALITY_DWELL_SECONDS||12),soak=Number(process.env.QUALITY_SOAK_SECONDS||0);
const cameras=process.env.QUALITY_CAMERAS!=='0';
assert(dwell>=10&&dwell<=30);assert(soak>=0&&soak<=3600);
assert(!pilot||(!soak&&process.env.QUALITY_LOCAL_ONLY!=='1'&&process.env.QUALITY_PREWARM_EMBED!=='1'&&process.env.QUALITY_WARM_EMBEDS!=='1'));
const files=['recorder.mjs','direct-recorder.mjs','media-clock.mjs','delivery-probe.mjs','recording-audio.mjs','display-audio-router.mjs','controlled-media.mjs','source-controls.mjs','recording-quality.mjs','reference-sampler.mjs','frame-clock.mjs','deadline-clock.mjs','source-adapters.mjs','switching-source.mjs','canvg-source.mjs','svg-snapshot.mjs','window-capture.mjs','loopback-input.mjs','workspace-capture.mjs','tagged-crop.mjs','app.mjs','bookmarks.mjs','storage.mjs','mediabunny-remux.mjs','harness.mjs','background-fixture.mjs','quality-harness.mjs','fixture-affinity.py','quality-affinity.py','../../assets/js/replay_native.mjs','../../assets/js/playback_native.mjs','../../priv/static/assets/js/app.js'];
const hashes=()=>Promise.all(files.map(async f=>[f,createHash('sha256').update(await readFile(new URL(f,import.meta.url))).digest('hex')])).then(Object.fromEntries);
const scope=process.env.QUALITY_SCOPE||(process.env.RECORDING_BROWSER==='firefox'?'recording-modest-firefox-20261130.scope':'recording-modest-chrome-20261130.scope');
const cg='/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/'+scope;
// memory.current includes page cache; memory.stat separates anonymous memory.
const resources=async()=>{const stat=await readFile(cg+'/memory.stat','utf8').catch(()=>'');const field=name=>Number(stat.match(new RegExp('^'+name+' (\\d+)$','m'))?.[1]??NaN);
 return {cpu:await readFile(cg+'/cpu.stat','utf8').catch(()=>null),memory:await readFile(cg+'/memory.current','utf8').then(Number).catch(()=>null),anon:field('anon'),file:field('file')};};
// Browser processes in the owned scope, with resident memory (warm-embed cost).
const scopeProcesses=async()=>{const pids=(await readFile(cg+'/cgroup.procs','utf8').catch(()=>'')).split('\n').filter(Boolean);
 return (await Promise.all(pids.map(async pid=>{const cmd=(await readFile('/proc/'+pid+'/cmdline','utf8').catch(()=>'')).split('\0').filter(Boolean),status=await readFile('/proc/'+pid+'/status','utf8').catch(()=>'');
  return {pid:Number(pid),name:status.match(/^Name:\s+(.*)$/m)?.[1]??null,kind:cmd.includes('-contentproc')?cmd.at(-1):'parent',rss_mib:Number(status.match(/VmRSS:\s+(\d+)/)?.[1]??0)/1024};}))).filter(p=>p.name);};
const nativeFocus=async kind=>{if(process.env.FIREFOX_NATIVE_FOCUS==='1')await promisify(execFile)('/nix/store/0zsblbgpf76s35jqrd41ncs8k7vs0cdy-python3-3.14.8-env/bin/python3',['scripts/local_recording_spike/x11-input.py',':103','focus-'+kind]);};
const fixtureAffinity=async(label,pin=false)=>{
 if(!process.env.QUALITY_FIXTURE_SERVICES_ROOT)return;
 const path=join(output,'fixture-affinity-'+label+'.json');
 await promisify(execFile)('/nix/store/0zsblbgpf76s35jqrd41ncs8k7vs0cdy-python3-3.14.8-env/bin/python3',['scripts/local_recording_spike/fixture-affinity.py',process.env.QUALITY_FIXTURE_SERVICES_ROOT,path,...(pin?['--pin']:[])]);
 return JSON.parse(await readFile(path,'utf8'));
};
await mkdir(output,{recursive:true});await copyFile(join(fixtureRoot,'fixture.mp4'),join(output,'fixture.mp4'));
const b=await connect(),r={date:new Date().toISOString(),result:'running',browser:b.version,guest_browser:b.guestBrowser?.version??b.version,participants:5,cameras,quality,direct,pilot,dwell_seconds:dwell,source_scope:direct?'Local owned MP4 and real Slippi singles':'Local owned MP4, real Slippi singles and owned cross-origin embed',guest_source_playback_qualified:process.env.RECORDING_SKIP_GUEST_SOURCE_READY!=='1',guest_frequencies:direct?[660,770,880,990]:[660,1100,880,990],phases:[],transitions:[],implementation_sha256:await hashes()};
let host,guests=[],distraction;
if(pilot)r.fixture_root=fixtureRoot;
const save=()=>writeFile(join(output,'quality.json'),JSON.stringify(r,null,2));
const sample=()=>evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames,stats:{...LocalRecordingLab.recorder.meta.stats},active:LocalRecordingLab.recorder.active,error:LocalRecordingLab.recorder.error,unavailable:LocalRecordingLab.recorder.lastSource?.capture_unavailable,position:LocalRecordingLab.recorder.lastSource?.position,frame_index:LocalRecordingLab.recorder.lastSource?.frame_index,raster_size:LocalRecordingLab.recorder.lastSource?.raster_size,crop:LocalRecordingLab.recorder.lastSource?.crop??null,visibility:document.visibilityState,focus:document.hasFocus(),presentation:document.getElementById("workspace").contentWindow.ReviewPlaybackNative.read()?.presentation??null,file_share:document.getElementById("workspace").contentWindow.ReviewFileShare?.diagnostics,tiles:document.getElementById("workspace").contentDocument.querySelectorAll(".conference-tile[data-video=true]").length})');
async function pilotDrawing(kind){
 await room(host,"(()=>{const e=document.getElementById('video-seek');e.value=4;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()");
 await until(()=>room(host,'Math.abs(ReviewPlaybackNative.read().position-4)<.5'),'pilot seek');
 await clickRoom(host,'drawing-marker');
 await until(()=>room(host,"document.getElementById('drawing-canvas')?.dataset.input==='true'"),'pilot drawing input');
 const line=await evaluate(host,`(()=>{
  const f=document.getElementById('workspace'),c=f.contentDocument.getElementById('drawing-canvas');
  c.scrollIntoView({block:'center',behavior:'instant'});f.scrollIntoView({block:'start',behavior:'instant'});
  const a=f.getBoundingClientRect(),z=c.getBoundingClientRect();
  return [.35,.55].map(x=>({x:Math.round(a.x+z.x+x*z.width),y:Math.round(a.y+z.y+.4*z.height)}));
 })()`);
 const [a,z]=line;
 const before=(await sample()).at;
 if(b.kind==='firefox'){
  await b.send('input.performActions',{context:host.context,actions:[{type:'pointer',id:'pilot-drawing',parameters:{pointerType:'mouse'},actions:[
   {type:'pointerMove',...a,duration:0},{type:'pointerDown',button:0},{type:'pointerMove',...z,duration:200},{type:'pointerUp',button:0},
  ]}]});
 }else{
  for(const [type,point,buttons] of [['mousePressed',a,1],['mouseMoved',z,1],['mouseReleased',z,0]]){
   await b.send('Input.dispatchMouseEvent',{type,...point,button:'left',buttons,clickCount:1},host.session);
  }
 }
 await until(()=>room(host,`(()=>{
  const c=document.getElementById('drawing-canvas');
  return c?.getContext('2d').getImageData(Math.floor(c.width*.45),Math.floor(c.height*.4),1,1).data[3]>0;
 })()`),'drawing fixture painted');
 const after=(await sample()).at+250;await delay(600);
 (r.drawings??=[]).push({kind,before_ms:before-150,after_ms:after});
 await clickRoom(host,'drawing-save');
 await until(()=>room(host,"document.getElementById('drawing-canvas')?.dataset.input!=='true'"),'pilot drawing saved');
}
async function measure(label,kind,variant,seconds,{hidden=false}={}){
 if(direct){if(!distraction)distraction=b.kind==='firefox'?(await b.send('browsingContext.create',{type:'tab',userContext:host.browserContextId})).context:(await b.send('Target.createTarget',{url:'about:blank'})).targetId;
  await b.activate(hidden?{context:distraction,browser:b}:host);
  await until(()=>evaluate(host,`document.hidden===${hidden}`),'actual phase visibility');
 }
 const source=await room(host,'ReviewPlaybackNative.read()'),a=await sample();
 const p={label,kind,variant,hidden,source_id:source.video_id,source_at_begin:source,begin_ms:a.at,steady_begin_ms:a.at+3000,samples:[],resource_begin:await resources()};
 r.phases.push(p);await evaluate(host,`LocalRecordingLab.recorder.bookmark('quality_probe',${JSON.stringify(label)})`);
 while(true){
  const s=await sample();p.samples.push(s);assert(s.active,s.error);assert.equal(s.tiles,cameras?5:0);
  if(kind==='slippi'&&s.at-a.at>3000)assert.deepEqual(s.raster_size,{width:quality.sourceWidth,height:quality.sourceHeight});
  if(s.at-a.at>=seconds*1000)break;
  await delay(1000);
 }
 const z=p.samples.at(-1);p.end_ms=z.at;p.paint_fps=(z.frames-a.frames)*1000/(z.at-a.at);p.resource_end=await resources();
 p.references=await evaluate(host,`LocalRecordingLab.recorder.meta.source_samples.filter(s=>s.source_id===${JSON.stringify(source.video_id)}&&s.recording_ms>=${a.at}&&s.recording_ms<=${z.at})`);
 assert(p.references.length,'No independent geometry reference retained during phase');
 if(kind==='slippi')assert(new Set(p.samples.map(s=>s.frame_index)).size>3,'Replay did not advance');
 console.log(label,p.paint_fps.toFixed(2),'paint fps');await save();
}
try{
 await nativeFocus('firefox');const f=await createRoom(b);host=f.host;
 if(process.env.QUALITY_NARROW_VIEWPORT==='1'){
  assert.equal(b.kind,'firefox');
  const dimensions=await evaluate(host,'({dpr:devicePixelRatio,chromeHeight:outerHeight-innerHeight})');
  let nativeWidth=Math.round(960*dimensions.dpr),nativeHeight=Math.round((760+dimensions.chromeHeight)*dimensions.dpr);
  r.resize_attempts=[];
  for(let attempt=0;attempt<3;attempt++){
   await promisify(execFile)('/nix/store/0zsblbgpf76s35jqrd41ncs8k7vs0cdy-python3-3.14.8-env/bin/python3',['scripts/local_recording_spike/x11-input.py',':103','resize-firefox',String(nativeWidth),String(nativeHeight)]);
   await delay(500);const actual=await evaluate(host,'({width:innerWidth,height:innerHeight,dpr:devicePixelRatio})');r.resize_attempts.push({nativeWidth,nativeHeight,actual});console.log('Native viewport',JSON.stringify(actual));await save();
   if(Math.abs(actual.width-960)<3&&Math.abs(actual.height-760)<3)break;
   nativeWidth+=Math.round((960-actual.width)*actual.dpr);nativeHeight+=Math.round((760-actual.height)*actual.dpr);
  }
  assert(await evaluate(host,'Math.abs(innerWidth-960)<3&&Math.abs(innerHeight-760)<3'),'Native viewport did not settle at the requested size');
  await evaluate(host,"(()=>{for(const[id,right]of [['record-local',10],['stop-local',125]])document.getElementById(id).style.cssText='position:fixed;top:0;right:'+right+'px;z-index:2001';})()");
  r.capture_viewport={width:960,height:760,source_iframe_width:960};
 }
 await evaluate(host,`LocalRecordingLab.recorder.researchOptions=${JSON.stringify({sourceOnly:pilot,profile:quality.profile,readback:quality.readback,engine:process.env.QUALITY_ENGINE||(pilot?'webcodecs':'native'),...(process.env.QUALITY_CAPTURE_FPS?{captureFps:Number(process.env.QUALITY_CAPTURE_FPS)}:{}),nativeAllSources:process.env.QUALITY_NATIVE_ALL==='1',captureOnChange:process.env.QUALITY_CAPTURE_ON_CHANGE==='1',deliveryProbe:process.env.QUALITY_DELIVERY_PROBE==='1',...(process.env.QUALITY_CAPTURE_LAYOUT?{captureLayout:process.env.QUALITY_CAPTURE_LAYOUT}:{}),frameDriven:process.env.QUALITY_FRAME_DRIVEN==='1',legacyStereoVoices:process.env.QUALITY_LEGACY_STEREO_VOICES==='1',...(process.env.QUALITY_AUDIO_CLOCK?{audioClock:process.env.QUALITY_AUDIO_CLOCK}:{}),refreshKeepalive:process.env.QUALITY_REFRESH_KEEPALIVE==='1',...(process.env.QUALITY_VIDEO_BITS_PER_SECOND?{videoBitsPerSecond:Number(process.env.QUALITY_VIDEO_BITS_PER_SECOND)}:{})})}`);
 // The source-priority capture layout covers the lab viewport; keep the lab's
 // own record/stop controls reachable above it (as in the narrow-viewport test).
 if(process.env.QUALITY_CAPTURE_LAYOUT==='source-priority')await evaluate(host,"(()=>{for(const[id,right]of [['record-local',10],['stop-local',125]])document.getElementById(id).style.cssText='position:fixed;top:0;right:'+right+'px;z-index:2001';})()");
 for(let i=1;i<5;i++){guests.push(await guest(b,f.invitation,i));await delay(500);}
 // Keep synthetic cameras moving during RTP warm-up; start() subsequently
 // calibrates every camera to the actual recording origin as before.
 const warmOrigin=await evaluate(host,'performance.timeOrigin+performance.now()-1000');
 await room(host,`__recordingFixture.offset=performance.timeOrigin;__recordingFixture.origin=${warmOrigin}`);
 for(const g of guests)await evaluate(g,`(()=>{__recordingFixture.offset=performance.timeOrigin;__recordingFixture.origin=${warmOrigin};})()`);
 await devices(host,guests,{guestFrequencies:r.guest_frequencies,cameras});
 const cameraAudit=async()=>{
  const code=`(async()=>{const stats=(await Promise.all(__recordingFixture.peers.map(p=>p.getStats()))).flatMap(s=>[...s.values()]);return {camera_requests:(__recordingFixture.requests||[]).filter(q=>q.video).length,local_video_tracks:__recordingFixture.streams.flatMap(s=>s.getVideoTracks()).filter(t=>t.readyState==='live').length,rtp_video_sent:stats.filter(s=>s.type==='outbound-rtp'&&s.kind==='video').reduce((n,s)=>n+(s.bytesSent||0),0),rtp_video_received:stats.filter(s=>s.type==='inbound-rtp'&&s.kind==='video').reduce((n,s)=>n+(s.bytesReceived||0),0),rtp_video_bytes:stats.filter(s=>['inbound-rtp','outbound-rtp'].includes(s.type)&&s.kind==='video').reduce((n,s)=>n+(s.bytesSent||0)+(s.bytesReceived||0),0)};})()`;
  const rows=[await room(host,code),...await Promise.all(guests.map(g=>evaluate(g,code)))];
  if(!cameras)assert(rows.every(x=>x.camera_requests===0&&x.local_video_tracks===0&&x.rtp_video_bytes===0),'Camera-free run acquired or transmitted webcam video');return rows;
 };
 if(pilot||!cameras)r.camera_audit_begin=await cameraAudit();
 const cameraFreshness=()=>evaluate(host,`(()=>{
  const expected=performance.timeOrigin+performance.now()-${warmOrigin},c=document.createElement('canvas');c.width=320;c.height=180;const ctx=c.getContext('2d',{willReadFrequently:true});
  const cameras=[...document.getElementById('workspace').contentDocument.querySelectorAll('.conference-tile')].map(t=>{const v=t.querySelector('video');if(!v||v.readyState<2)return null;ctx.drawImage(v,0,0,320,180);const d=ctx.getImageData(0,0,320,18).data;let n=0;for(let bit=0;bit<20;bit++){const k=(6*320+5+bit*10)*4;if(d[k]+d[k+1]+d[k+2]>384)n+=2**bit;}return n*10;});
  return {expected_ms:expected,cameras_ms:cameras,fresh:cameras.length===5&&cameras.every(t=>t!==null&&Math.abs(t-expected)<1500)};
 })()`);
 r.camera_warmup=[];
 for(let attempt=0;cameras;attempt++){
  try{await until(async()=>{const s=await cameraFreshness();r.camera_warmup[attempt]=s;return s.fresh;},'fresh incoming camera clocks',15000);break;}
  catch(error){if(attempt>=1)throw error;r.camera_recovery='Normal camera off/on before recording; original failed warm-up retained';await clickRoom(host,'conference-camera');await clickRoom(host,'conference-camera');for(const g of guests){await g.browser.click(g,'conference-camera');await g.browser.click(g,'conference-camera');}}
 }
 // Test sample equivalence on a throwaway canvas, outside the measured run.
 r.reference_equivalence=await evaluate(host,`(async()=>{
  const {referenceSampler}=await import('/__local_recording/reference-sampler.mjs'),out=[];
  for(const scale of [1,.75]){
   const c=document.createElement('canvas');c.width=1280*scale;c.height=720*scale;const ctx=c.getContext('2d');
   const data=ctx.createImageData(c.width,c.height);for(let i=0;i<data.data.length;i+=4){const n=i/4;data.data.set([n%251,Math.floor(n/c.width)%251,(n*17)%251,255],i);}ctx.putImageData(data,0,0);
   const a=referenceSampler(c,{mode:'full',scale})(),z=referenceSampler(c,{mode:'tiny',scale})();out.push({scale,max_difference:Math.max(...a.rgb.map((v,i)=>Math.abs(v-z.rgb[i]))),full_bytes:a.bytes,tiny_bytes:z.bytes});
  }return out;
 })()`);assert(r.reference_equivalence.every(x=>x.max_difference<=1),'Small reference sampler changes the sample grid');
 if(!direct){
  if(b.kind==='firefox'){
   await evaluate(host,'LocalRecordingLab.ownedCaptureDebug=true');
   await b.send('permissions.setPermission',{descriptor:{name:'microphone'},state:'granted',origin:app,userContext:host.browserContextId});
   await b.click(host,'refresh-loopback');await until(()=>evaluate(host,"[...document.getElementById('loopback-input').options].some(o=>o.textContent.includes('Recording_Research_Loopback'))"),'native OS loopback');
   await evaluate(host,"document.getElementById('loopback-input').value=[...document.getElementById('loopback-input').options].find(o=>o.textContent.includes('Recording_Research_Loopback')).value");await b.click(host,'capture-window');
  }else await b.click(host,'capture-workspace');
  r.step='capture picker';await save();console.log('Waiting for native capture picker');
  await until(async()=>{const state=await evaluate(host,'({selected:!!LocalRecordingLab.recorder.sourceOverride,error:document.getElementById("record-error").textContent,progress:LocalRecordingLab.captureProgress})');if(state.progress!==r.capture_progress){r.capture_progress=state.progress;console.log('Capture stage',state.progress);await save();}return state.selected||!!state.error;},'capture granted',60000);
  r.capture=await evaluate(host,'({settings:LocalRecordingLab.captureSettings,error:document.getElementById("record-error").textContent})');assert(!r.capture.error,r.capture.error);
  await nativeFocus('firefox');
  if(b.kind==='firefox'){r.calibration=await evaluate(host,'LocalRecordingLab.windowCapture.diagnostics()');await save();await until(()=>evaluate(host,'(async()=>!!(await LocalRecordingLab.windowCapture.snapshot()).image)()'),'native crop calibration');}
 }
 if(process.env.QUALITY_PREWARM_EMBED==='1'){
  // Hypothesis test (item 1): initialise the cross-origin embed's process and
  // decoder once before recording, then return to the original local source.
  // The measured sequence and every gate are unchanged.
  await selectOwnedEmbed(host,'a',app);await delay(2000);r.prewarmed_embed={at:new Date().toISOString()};
  await selectLocal(host,join(fixtureRoot,'fixture.mp4'));
 }else await clickRoom(host,'video-play-pause');
 if(process.env.QUALITY_WARM_EMBEDS==='1'){
  // Item 1, option 1: when an embed is added to the session, keep a paused,
  // never-played player for it loaded off-screen for the rest of the session.
  // The visible player is still created on each switch, as before. Records
  // what the warm players cost (cgroup memory, new browser processes).
  assert(process.env.QUALITY_PREWARM_EMBED!=='1','Warm-on-add and the play-and-discard pre-warm are separate experiments');
  const before={resources:await resources(),processes:await scopeProcesses()};
  await room(host,`(()=>{globalThis.__warmEmbeds=[];globalThis.__warmReady=[false,false];
   addEventListener('message',e=>{const i=__warmEmbeds.findIndex(f=>f.contentWindow===e.source);if(i>=0&&e.data?.controlled){__warmReady[i]=e.data.ready&&e.data.paused;}});
   for(const v of ['a','b']){const u=new URL('/__local_recording/controlled-media.html?fixture=embedded-'+v+'.mp4',location.href);u.hostname='127.0.0.1';
    const f=document.createElement('iframe');f.src=u.href;f.tabIndex=-1;f.setAttribute('aria-hidden','true');f.style.cssText='position:fixed;left:-4000px;top:0;width:480px;height:270px;border:0';document.body.append(f);__warmEmbeds.push(f);}})()`);
  await until(()=>room(host,"(()=>{__warmEmbeds.forEach(f=>f.contentWindow?.postMessage({command:'read'},'*'));return __warmReady.every(Boolean);})()"),'warm embeds loaded and paused',30000);
  await delay(5000);
  const after={resources:await resources(),processes:await scopeProcesses()},known=new Set(before.processes.map(p=>p.pid));
  r.warm_embeds={variants:['a','b'],placement:'off-screen 480x270 iframes in the room document, paused, preload=auto, never played',
   anon_delta_mib:(after.resources.anon-before.resources.anon)/2**20,memory_current_delta_mib:(after.resources.memory-before.resources.memory)/2**20,
   processes_before:before.processes.length,processes_after:after.processes.length,new_processes:after.processes.filter(p=>!known.has(p.pid)),
   gone_processes:before.processes.filter(p=>!after.processes.some(q=>q.pid===p.pid)).map(p=>p.pid),at:new Date().toISOString()};
  console.log('Warm embeds',JSON.stringify({anon:r.warm_embeds.anon_delta_mib,processes:[r.warm_embeds.processes_before,r.warm_embeds.processes_after]}));await save();
 }
 await until(()=>room(host,'ReviewPlaybackNative.read().state===1'),'initial source playing');r.fixture_affinity_begin=await fixtureAffinity('begin',true);await start(host,guests);
 r.recording_id=await evaluate(host,'LocalRecordingLab.recorder.meta.id');r.user_context=host.browserContextId;r.resource_begin=await resources();await save();
 if(process.env.QUALITY_NATIVE_PROFILE==='1'){
  r.profiler={preset:'web-developer',diagnostic_only:true};
  try{await b.send('moz:profiler.start',{preset:'web-developer',activeContext:host.context});r.profiler.started=true;}
  catch(error){r.profiler.error=error.message;}
 }
 const sequence=process.env.QUALITY_LOCAL_ONLY==='1'?[['local','a'],['local','b'],['local','a']]:direct?[['local','a'],['local','b'],['slippi','a'],['slippi','b'],['local','a']]:[['local','a'],['local','b'],['embedded','a'],['embedded','b'],['slippi','a'],['slippi','b'],['embedded','a'],['local','a'],['slippi','a'],['local','b']];
 r.measured_sequence=sequence;r.targeted_local_test=process.env.QUALITY_LOCAL_ONLY==='1';
 for(const[index,[kind,variant]]of sequence.entries()){
  const requested=await evaluate(host,'LocalRecordingLab.recorder.elapsed()');
  if(index){if(kind==='local')await selectLocal(host,join(fixtureRoot,variant==='a'?'fixture.mp4':'local-b.mp4'));else if(kind==='slippi')await selectReplay(host,'FodPlatforms',output);else await selectOwnedEmbed(host,variant,app);}
  await room(host,"document.getElementById('video-player-host').scrollIntoView({block:'center',behavior:'instant'})");
  await until(()=>room(host,'ReviewPlaybackNative.read().ready&&ReviewPlaybackNative.read().state===1'),'ready and playing');
  const ready=await evaluate(host,'LocalRecordingLab.recorder.elapsed()');if(index)r.transitions.push({from:sequence[index-1][0],to:kind,requested_ms:requested,ready_ms:ready});
  await measure(index+': '+kind+' '+variant,kind,variant,dwell);
  if(!pilot&&direct&&kind==='slippi'&&variant==='b')await measure('hidden singles','slippi','b',dwell,{hidden:true});
  if(pilot&&(index===3||index===4))await pilotDrawing(kind);
 }
 if(pilot)await chat(host,guests[0],'Guest pilot bookmark');
 if(!direct){
  await selectOwnedEmbed(host,'a',app);await guests[0].browser.activate(guests[0]);await nativeFocus('chrome');
  await measure('unfocused embed','embedded','a',dwell);assert(r.phases.at(-1).samples.every(s=>!s.focus),'No real focus loss');await b.activate(host);await nativeFocus('firefox');
 }
 if(soak){
  // Long-session options (RECORDING_GAPS item 3): an owned A/V pulse source,
  // alternating visible/hidden periods, periodic bookmarks and cgroup memory.
  const soakSource=process.env.QUALITY_SOAK_SOURCE||'slippi',hiddenPeriod=Number(process.env.QUALITY_SOAK_HIDDEN_PERIOD_SECONDS||0);
  assert(['slippi','pulse'].includes(soakSource));assert(!hiddenPeriod||direct,'Alternating hidden periods need direct sources');r.soak_source=soakSource;
  if(soakSource==='pulse')await selectLocal(host,resolve(process.env.QUALITY_PULSE_FIXTURE));else await selectReplay(host,'FodPlatforms',output);
  if(soakSource==='pulse')await until(()=>room(host,'ReviewPlaybackNative.read().ready&&ReviewPlaybackNative.read().state===1'),'pulse source playing');
  r.soak={seconds:soak,samples:[],seeks:[],visibility_changes:[],resources:[],hidden_period_seconds:hiddenPeriod||null};
  let hidden=false;
  if(direct){hidden=!hiddenPeriod;await b.activate(hidden?{context:distraction,browser:b}:host);}else{await guests[0].browser.activate(guests[0]);await nativeFocus('chrome');}
  r.soak.initially_hidden=hidden;
  const began=await evaluate(host,'LocalRecordingLab.recorder.elapsed()');r.soak.began_ms=began;let lastSeek=began,lastToggle=began,lastMark=began;
  while(true){const s=await sample();assert(s.active&&!s.unavailable);r.soak.samples.push(s);if(s.at-began>=soak*1000)break;
   if(s.at-lastSeek>120000){await room(host,"(()=>{const e=document.getElementById('video-seek');e.value=5;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()");r.soak.seeks.push(s.at);lastSeek=s.at;}
   if(hiddenPeriod&&s.at-lastToggle>=hiddenPeriod*1000){
    hidden=!hidden;await b.activate(hidden?{context:distraction,browser:b}:host);await until(()=>evaluate(host,`document.hidden===${hidden}`),'soak visibility change');
    const at=await evaluate(host,'LocalRecordingLab.recorder.elapsed()');r.soak.visibility_changes.push({at,hidden});lastToggle=at;
   }
   if(s.at-lastMark>=60000){await evaluate(host,`LocalRecordingLab.recorder.bookmark('soak_checkpoint','Soak checkpoint ${r.soak.samples.length}')`);lastMark=s.at;}
   if(r.soak.samples.length%30===0){r.soak.resources.push({at:s.at,...await resources()});console.log('Soak',Math.round((s.at-began)/1000));await save();}await delay(1000);
  }
 }
 if(process.env.QUALITY_CRASH==='1'){
  // Abrupt-termination qualification: commit one final bookmark, add an
  // uncommitted tail bookmark, then hand the live recording to the runner,
  // which SIGKILLs the owned Firefox scope. No graceful stop or export runs.
  await evaluate(host,"LocalRecordingLab.recorder.bookmark('pre_termination','Bookmark committed before abrupt termination')");
  const chunks=await evaluate(host,'LocalRecordingLab.recorder.meta.chunks');
  await until(()=>evaluate(host,`LocalRecordingLab.recorder.meta.chunks>${chunks+1}`),'journal commit including the final bookmark',15000);
  r.fixture_affinity_end=await fixtureAffinity('end');r.budget_audit=await auditFirefoxBudget(output);r.resource_end=await resources();
  r.soak?.resources.push({at:await evaluate(host,'LocalRecordingLab.recorder.elapsed()'),...r.resource_end});
  await evaluate(host,"LocalRecordingLab.recorder.bookmark('uncommitted_tail','Bookmark that may not reach the journal')");
  r.before=await evaluate(host,'(()=>{const x=LocalRecordingLab.recorder,m=x.meta;return {id:m.id,status:m.status,chunks:m.chunks,bytes:m.bytes,saved_through_ms:m.saved_through_ms,elapsed_ms:x.elapsed(),origin_absolute_ms:m.origin_absolute_ms,bookmarks:m.bookmarks,stats:m.stats,engine_audit:m.engine_audit,warnings:m.warnings,composition_clock:m.composition_clock,visibility:document.visibilityState}})()');
  r.implementation_unchanged=JSON.stringify(await hashes())===JSON.stringify(r.implementation_sha256);
  r.result='awaiting-crash';await save();console.log('Awaiting owned browser termination');
  await new Promise(()=>{});
 }
 if(r.profiler?.started){const saved=await b.send('moz:profiler.stop',{});r.profiler.path=join(output,'native-profile.json');await copyFile(saved.path,r.profiler.path);}
 r.resource_end=await resources();r.native_diagnostics=await evaluate(host,'LocalRecordingLab.windowCapture?.diagnostics()');r.delivery=await evaluate(host,'LocalRecordingLab.windowCapture?.deliveryLog?.()??null');r.source_resolution=await evaluate(host,'LocalRecordingLab.windowCapture?.sourceResolution?.()??null');r.compositor_delivery=await evaluate(host,'LocalRecordingLab.recorder.meta.compositor_delivery??null');if(pilot||!cameras)r.camera_audit_end=await cameraAudit();r.fixture_affinity_end=await fixtureAffinity('end');r.manifest=await stop(host);r.budget_audit=await auditFirefoxBudget(output);r.download=await download(host);
 // Saved-file correctness is independent of extra simultaneous preview load.
 // Keep the measured five-person call unchanged until capture has stopped.
 for(const g of guests)await g.browser.send(g.browser.kind==='firefox'?'browsingContext.close':'Target.closeTarget',g.browser.kind==='firefox'?{context:g.context}:{targetId:g.context});
 if(await room(host,'ReviewPlaybackNative.read().state===1'))await clickRoom(host,'video-play-pause');
 if(cameras)await clickRoom(host,'conference-camera');await clickRoom(host,'conference-microphone');
 r.seek_verification_load='Capture ended; guests closed, host devices stopped, source paused';
 r.bookmark_checks=await verifyBookmarks(await reopen(b,r.download));
 r.implementation_unchanged=JSON.stringify(await hashes())===JSON.stringify(r.implementation_sha256);assert(r.implementation_unchanged);
 // Raster accuracy against browser-native SVG at the same paused replay frame,
 // outside the performance interval and independent of saved RGB references.
 await b.activate(host);await selectReplay(host,'FodPlatforms',output);await clickRoom(host,'video-play-pause');await until(()=>room(host,'ReviewPlaybackNative.read().state===2'),'paused raster proof');
 r.raster_proof=await evaluate(host,`(async()=>{
  const f=document.getElementById('workspace'),w=f.contentWindow,shot=w.ReviewPlaybackNative.captureReplayFrame();
  const {canvgAdapter}=await import('/__local_recording/canvg-source.mjs'),{createReplaySvgSnapshotter}=await import('/__local_recording/svg-snapshot.mjs');
  const width=${quality.sourceWidth},height=${quality.sourceHeight},adapter=canvgAdapter(f,{width,height}),actual=await adapter.snapshot();
  const svg=createReplaySvgSnapshotter(w)(shot.svg),url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}));
  try{const img=new Image();await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;img.src=url;});
   const c=document.createElement('canvas');c.width=width;c.height=height;const ctx=c.getContext('2d');ctx.fillStyle='#f8fafc';ctx.fillRect(0,0,width,height);ctx.drawImage(img,0,0,width,height);
   const a=ctx.getImageData(0,0,width,height).data,z=actual.image.getContext('2d').getImageData(0,0,width,height).data;let sum=0;
   for(let i=0;i<a.length;i++)if(i%4!==3)sum+=Math.abs(a[i]-z[i]);return {width,height,frame_index:shot.frame_index,mae:sum/(width*height*3)};
  }finally{adapter.close();URL.revokeObjectURL(url);}
 })()`);assert(r.raster_proof.mae<2,'Scaled replay differs from native SVG');
 r.result='captured-awaiting-file-validation';
}catch(e){r.result='fail';r.error=e.stack;process.exitCode=1;console.error(e.stack);if(host)try{r.fixture_diagnostics=await room(host,"(async()=>({errors:globalThis.__labErrors,peers:await Promise.all(__recordingFixture.peers.map(async p=>({connection:p.connectionState,ice:p.iceConnectionState,stats:[...(await p.getStats()).values()].filter(s=>s.type==='inbound-rtp').map(s=>({kind:s.kind,frames:s.framesDecoded,bytes:s.bytesReceived}))})))}))()");r.calibration=await evaluate(host,'LocalRecordingLab.windowCapture?.diagnostics()');const png=await evaluate(host,'LocalRecordingLab.windowCapture?.debugFrame()');if(png)await writeFile(join(output,'owned-capture-debug.png'),Buffer.from(png,'base64'));if(await evaluate(host,'LocalRecordingLab.recorder.active')){r.manifest=await evaluate(host,"LocalRecordingLab.recorder.stop('test-error')");r.download=await download(host);}}catch(e){r.preservation_error=e.stack;}}
finally{r.implementation_unchanged=JSON.stringify(await hashes())===JSON.stringify(r.implementation_sha256);await save();if(host)await restoreOwned(host).catch(()=>{});if(distraction)await b.send(b.kind==='firefox'?'browsingContext.close':'Target.closeTarget',b.kind==='firefox'?{context:distraction}:{targetId:distraction}).catch(()=>{});await cleanup(b,host,guests);}
console.log(r.result);
