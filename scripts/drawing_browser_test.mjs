// Local-only acceptance: real Hologram, native canvas and room channel.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {until} from './lib/spike_browser.mjs';
import {drawingBrowser} from './lib/drawing_browser.mjs';
const app=process.env.APP_URL||'http://localhost:4127';
assert.ok(['localhost','127.0.0.1'].includes(new URL(app).hostname));
const browser=await drawingBrowser();
const report={date:new Date().toISOString(),browser:browser.version,videoFixture:process.env.DRAWING_VIDEO_FILE||`${process.cwd()}/sample-30s-720p.mp4`,consoleCapture:'in-page errors; CDP profiler log streaming disabled',checks:[],result:'fail'};
const check=label=>{report.checks.push(label);console.log('PASS',label);};
const evaluate=(tab,expression)=>browser.evaluate(tab,expression);
const state=tab=>evaluate(tab,`({sample:ReviewPlaybackNative.read(),status:document.getElementById('drawing-status').textContent,error:document.getElementById('drawing-error')?.textContent,canvas:!!document.getElementById('drawing-canvas'),input:document.getElementById('drawing-canvas')?.dataset.input,bot:document.querySelectorAll('[id^="drawing-reference-"]').length})`);
const inputReady=tab=>until(async()=>{const s=await state(tab);if(s.error)throw Error(s.error);return s.input==='true';},'drawing input');
const idle=tab=>until(()=>evaluate(tab,"!document.getElementById('drawing-pencil').disabled"),'drawing idle');
const pixels=tab=>evaluate(tab,"(()=>{const c=document.getElementById('drawing-canvas');if(!c||c.hidden)return 0;return c.getContext('2d').getImageData(0,0,c.width,c.height).data.filter((v,i)=>i%4===3&&v>0).length;})()");
async function choose(tab,kind='replay'){
 await browser.click(tab,kind==='replay'?'upload-replay':'share-video');
 await until(()=>evaluate(tab,`document.getElementById('${kind==='replay'?'replay-dialog':'share-video-dialog'}').open`),'source dialog');
 await evaluate(tab,"(()=>{document.getElementById('drawing-test-file')?.remove();const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){this.id='drawing-test-file';document.body.append(this);HTMLInputElement.prototype.click=original;}else original.call(this);};})()");
 await browser.click(tab,kind==='replay'?'choose-replay':'choose-share');
 // A source change first commits the active drawing. Wait for its continuation
 // to create the new chooser instead of filling a previous replay's input.
 await until(()=>evaluate(tab,"!!document.getElementById('drawing-test-file')"),'new file chooser');
 if(kind==='replay')await writeFile('/tmp/drawing-replay.slp',gunzipSync(await readFile('test/fixtures/slippi/doubles.slp.gz')));
 const {root}=await browser.send('DOM.getDocument',{},tab.session);
 const {nodeId}=await browser.send('DOM.querySelector',{nodeId:root.nodeId,selector:'#drawing-test-file'},tab.session);
 await browser.send('DOM.setFileInputFiles',{nodeId,files:[kind==='replay'?'/tmp/drawing-replay.slp':(process.env.DRAWING_VIDEO_FILE||`${process.cwd()}/sample-30s-720p.mp4`)]},tab.session);
 await until(async()=>{const s=(await state(tab)).sample;return s.ready&&s.video_id.startsWith(kind==='replay'?'slippi_replay:':'local_file:');},'prepared source',60000);
}
async function stroke(tab,tool='pencil'){
 await browser.click(tab,`drawing-${tool}`);await inputReady(tab);
 await until(()=>evaluate(tab,"!document.getElementById('drawing-save').disabled"),'Save ready');
 await evaluate(tab,"(()=>{window.__saveChanges=0;window.__saveObserver=new MutationObserver(records=>window.__saveChanges+=records.length);__saveObserver.observe(document.getElementById('drawing-save'),{attributes:true,attributeFilter:['disabled']});})()");
 await evaluate(tab,"document.getElementById('drawing-canvas').scrollIntoView({block:'center',behavior:'instant'})");
 const box=await evaluate(tab,"(()=>{const r=document.getElementById('drawing-canvas').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()");
 const x=box.x+box.w*.25,y=box.y+box.h*.35;
 await browser.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y},tab.session);
 await browser.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1},tab.session);
 for(let i=1;i<=8;i++)await browser.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:x+box.w*.04*i,y:y+box.h*.025*i,button:'left',buttons:1},tab.session);
 await browser.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:x+box.w*.32,y:y+box.h*.2,button:'left',buttons:0,clickCount:1},tab.session);
 await evaluate(tab,"new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
 const changes=await evaluate(tab,"(()=>{const n=__saveChanges+__saveObserver.takeRecords().length;__saveObserver.disconnect();return n;})()");
 assert.equal(changes,0,'Save must not flicker disabled during stroke traffic');
 await idle(tab);assert.ok(await pixels(tab)>10);
}
const alphaAt=(tab,x,y)=>evaluate(tab,`(()=>{const c=document.getElementById('drawing-canvas');if(!c||c.hidden)return 0;const x=Math.round(c.width*${x}),y=Math.round(c.height*${y});return Math.max(...c.getContext('2d').getImageData(x-2,y-2,5,5).data.filter((v,i)=>i%4===3));})()`);
async function eraserSweep(tab){
 await browser.click(tab,'drawing-eraser');await inputReady(tab);
 await evaluate(tab,"document.getElementById('drawing-canvas').scrollIntoView({block:'center',behavior:'instant'})");
 const box=await evaluate(tab,"(()=>{const r=document.getElementById('drawing-canvas').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()");
 const x=box.x+box.w*.41,y=box.y+box.h*.3;
 await browser.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1},tab.session);
 await browser.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y:box.y+box.h*.6,button:'left',buttons:1},tab.session);
 await browser.send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y:box.y+box.h*.6,button:'left',buttons:0,clickCount:1},tab.session);
}
async function eraseSection(tab){
 await eraserSweep(tab);
 await until(async()=>await alphaAt(tab,.41,.45)===0,'erased middle');
 assert.ok(await alphaAt(tab,.29,.375)>0,'left part must survive erasing');
 assert.ok(await alphaAt(tab,.53,.525)>0,'right part must survive erasing');
}
async function eraseBlankThenDraw(tab,followers=[]){
 if(followers.length)await evaluate(tab,`(()=>{const s=window.__eraserAck={dispatch:Hologram.dispatchAction,finished:false,delayed:false};Hologram.dispatchAction=function(a,t,p={}){
  if(a==='drawing_mutation'&&p.mutation.op==='finish')s.finished=true;
  if(a==='drawing_result'&&p.status==='ok'&&s.finished&&!s.delayed&&!p.result.snapshot&&p.result.drawing?.editing===true&&p.result.drawing?.preview===null&&p.result.drawing?.elements.length===0){s.delayed=true;setTimeout(()=>s.dispatch.call(Hologram,a,t,p),500);return;}
  return s.dispatch.call(Hologram,a,t,p);
 };})()`);
 try{
  await eraserSweep(tab);await stroke(tab);
  await until(()=>evaluate(tab,"ReviewDrawingNative.buffered_ids().length===0"),'completed previews settle');
  assert.ok(await alphaAt(tab,.41,.45)>0,'new pencil ink must survive the earlier no-op eraser');
  for(const follower of followers)await until(async()=>await alphaAt(follower,.41,.45)>0,'follower receives uncut newer ink');
  if(followers.length)assert.equal(await evaluate(tab,'__eraserAck.delayed'),true,'exercise a delayed no-op eraser acknowledgment');
 }finally{
  if(followers.length)await evaluate(tab,'Hologram.dispatchAction=__eraserAck.dispatch');
 }
 const source=(await state(tab)).sample.video_id.startsWith('local_file:')?'local video':'replay';
 check(followers.length?`five-participant ${source}: a delayed no-op eraser acknowledgment does not cut into newer synchronized ink`:'solo replay: erasing a blank draft cannot cut into newer pencil ink after completion');
}
async function destroyStroke(tab){
 await browser.click(tab,'drawing-destroy');await inputReady(tab);
 await evaluate(tab,"document.getElementById('drawing-canvas').scrollIntoView({block:'center',behavior:'instant'})");
 const p=await evaluate(tab,"(()=>{const r=document.getElementById('drawing-canvas').getBoundingClientRect();return {x:r.x+r.width*.29,y:r.y+r.height*.375}})()");
 await browser.send('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'left',buttons:1,clickCount:1},tab.session);
 await browser.send('Input.dispatchMouseEvent',{type:'mouseReleased',...p,button:'left',buttons:0,clickCount:1},tab.session);
 await until(async()=>await pixels(tab)===0,'Destroy removes whole stroke');
}
async function seek(tab,position){
 await evaluate(tab,`(()=>{const e=document.getElementById('video-seek');e.value=${position};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await until(async()=>Math.abs((await state(tab)).sample.position-position)<.15,'seek');
}
async function toolbar(tab){
 const result=await evaluate(tab,"(()=>{const t=document.getElementById('drawing-toolbar'),a=document.getElementById('drawing-actions'),r=t.getBoundingClientRect(),b=a.getBoundingClientRect();return {clear:!!document.getElementById('drawing-clear'),buttons:[...a.querySelectorAll('button')].map(e=>({id:e.id,label:e.getAttribute('aria-label')})),icons:[...t.querySelectorAll('.drawing-icon-button')].map(e=>{const i=e.querySelector('[data-icon]');return {name:e.id.slice(8),label:e.getAttribute('aria-label'),title:e.title,text:e.textContent.trim(),icon:i?.dataset.icon,mask:i&&getComputedStyle(i).maskImage,width:e.getBoundingClientRect().width}}),rightGap:r.right-parseFloat(getComputedStyle(t).paddingRight)-b.right,overflow:t.scrollWidth>t.clientWidth}})()");
 assert.equal(result.clear,false);assert.deepEqual(result.buttons,[{id:'drawing-save',label:'Save'},{id:'drawing-discard',label:'Discard'}]);
 const icons={pencil:'pencil-line',marker:'highlighter',arrow:'arrow-down',eraser:'eraser',destroy:'bomb',undo:'arrow-counter-clockwise',save:'floppy-disk',discard:'trash'};
 assert.equal(result.icons.length,8);
 for(const button of result.icons){assert.equal(button.icon,icons[button.name]);assert.equal(button.title,button.label);assert.equal(button.text,'');assert.ok(button.width<72,'icon buttons should retain compact sizing');assert.ok(button.mask?.includes('data:image/svg+xml'),'the bundled SVG mask must render');}
 assert.ok(Math.abs(result.rightGap)<1.5,'Save and Discard group aligns with the toolbar right edge');assert.equal(result.overflow,false);
 if(process.env.DRAWING_TOOLBAR_SCREENSHOT){
  const clip=await evaluate(tab,"(()=>{const r=document.getElementById('drawing-toolbar').getBoundingClientRect();return {x:r.left+scrollX,y:r.top+scrollY,width:r.width,height:r.height,scale:1}})()");
  const {data}=await browser.send('Page.captureScreenshot',{format:'png',clip,captureBeyondViewport:true},tab.session);
  const width=await evaluate(tab,'innerWidth');await writeFile(`${process.env.DRAWING_TOOLBAR_SCREENSHOT}-${width}.png`,Buffer.from(data,'base64'));
 }
}
async function autosavePlay(tab,label){
 // Native play events and room notifications are independent. Delay the newer
 // playback/hide updates so the duplicate save broadcast arrives during resume.
 await evaluate(tab,`(()=>{const s=window.__autosave={commands:[],replies:[],delayed:0,sampleDelayed:false,started:performance.now(),origin:ReviewPlaybackNative.read(),videoFrames:document.querySelector('#video-player-host video')?.getVideoPlaybackQuality?.().totalVideoFrames,dispatch:Hologram.dispatchAction,command:ReviewPlaybackNative.command};
 Hologram.dispatchAction=function(a,t,p={}){
  if(a==='drawing_result')s.replies.push({status:p.status,reason:p.result?.reason,editing:p.result?.drawing?.editing});
  let delay=0;
  if(a==='player_sample'&&p.state===1&&!s.sampleDelayed){s.sampleDelayed=true;delay=100;}
  if((a==='control_result'&&p.result?.playing)||(a==='transport'&&p.type==='room_state'&&p.result?.playing)||(a==='transport'&&p.type==='drawing'&&p.result?.drawing===null))delay=500;
  if(delay){s.delayed++;setTimeout(()=>{s.delayed--;s.dispatch.call(Hologram,a,t,p);},delay);return;}
  return s.dispatch.call(Hologram,a,t,p);
 };
 ReviewPlaybackNative.command=function(g,o,v){s.commands.push({op:o,value:v,at:performance.now()});return s.command.call(ReviewPlaybackNative,g,o,v);};})()`);
 let measured;
 try{
  await browser.click(tab,'video-play-pause');
  await until(()=>evaluate(tab,"(()=>{const s=__autosave;return performance.now()-s.started>=1400&&s.delayed===0})()"),label+' delayed updates drain',5000);
  measured=await evaluate(tab,"(()=>{const s=__autosave,v=ReviewPlaybackNative.read();return {elapsedMs:performance.now()-s.started,playDelayMs:s.commands.find(c=>c.op==='play')?.at-s.started,positionAdvance:v.position-s.origin.position,replayFrameAdvance:v.frame_index!=null&&s.origin.frame_index!=null?v.frame_index-s.origin.frame_index:null,videoFrameAdvance:document.querySelector('#video-player-host video')?.getVideoPlaybackQuality?.().totalVideoFrames-s.videoFrames,commands:s.commands,replies:s.replies,error:document.getElementById('drawing-error')?.textContent||'',state:v.state,overlay:!!document.getElementById('drawing-canvas'),timelineGap:Math.abs(Number(document.getElementById('video-seek').value)-v.position)}})()");
 }finally{
  await evaluate(tab,"(()=>{Hologram.dispatchAction=__autosave.dispatch;ReviewPlaybackNative.command=__autosave.command;})()");
 }
 assert.equal(measured.error,'',JSON.stringify(measured));assert.equal(measured.state,1);assert.equal(measured.overlay,false);
 assert.equal(measured.replies.length,1,'Play must save once, without a second stale commit');assert.equal(measured.replies[0].status,'ok');
 assert.deepEqual(measured.commands.filter(c=>c.op==='play'||c.op==='pause').map(c=>c.op),['play'],'resumed playback must not be paused by a duplicate drawing broadcast');
 assert.ok(measured.timelineGap<.5,'visible timeline must follow the playing media');
 assert.ok(measured.playDelayMs<2000,'autosave must not cause the reported multi-second play delay');
 assert.ok(measured.positionAdvance>.5,'the native media position must advance with the timer');
 if(measured.replayFrameAdvance!=null)assert.ok(measured.replayFrameAdvance>0,'replay frames must advance');
 if(measured.videoFrameAdvance!=null)assert.ok(measured.videoFrameAdvance>0,'video frames must advance');
 report.autosaves??=[];report.autosaves.push({label,...measured});check(label);
 await until(()=>evaluate(tab,"!document.getElementById('video-play-pause').disabled"),'play control ready');
 await browser.click(tab,'video-play-pause');
 await until(async()=>(await state(tab)).sample.state===2&&await evaluate(tab,"!document.getElementById('video-play-pause').disabled"),'settled pause');
 const reference=await evaluate(tab,"[...document.querySelectorAll('[id^=drawing-reference-]')].at(-1).id");
 await browser.click(tab,reference);await until(async()=>await pixels(tab)>10,'reopen autosaved drawing');
}
try{
 const solo=await browser.open(app,'ReviewProjectWeb.Hologram.WatchPage',(await browser.send('Target.createBrowserContext')).browserContextId);
 assert.equal(await evaluate(solo,"document.getElementById('drawing-pencil').disabled"),true);
 assert.equal((await state(solo)).canvas,false);
 await choose(solo);await toolbar(solo);await eraseBlankThenDraw(solo);
 await browser.click(solo,'drawing-save');await idle(solo);
 assert.equal((await state(solo)).sample.state,2);assert.ok(await pixels(solo)>10);
 assert.ok(await alphaAt(solo,.41,.45)>0,'Save preserves ink over the old no-op eraser');
 await browser.click(solo,'drawing-pencil');await inputReady(solo);
 await destroyStroke(solo);assert.equal(await pixels(solo),0);
 await browser.click(solo,'drawing-undo');assert.ok(await pixels(solo)>10);
 await browser.click(solo,'drawing-discard');assert.ok(await pixels(solo)>10);
 await browser.click(solo,'video-play-pause');await until(async()=>(await state(solo)).sample.state===1,'solo play');
 assert.equal((await state(solo)).canvas,false);
 await browser.click(solo,'video-play-pause');await until(async()=>(await state(solo)).sample.state===2,'solo pause');
 assert.equal((await state(solo)).canvas,false);
 check('solo replay: requested Phosphor icons with hover text, accessible names and compact buttons; right-aligned Save/Discard, Destroy/Undo/Discard and playback workflow');
 await stroke(solo);await eraseSection(solo);
 await browser.click(solo,'drawing-undo');await until(async()=>await alphaAt(solo,.41,.45)>0,'Undo partial erase');
 await eraseSection(solo);await destroyStroke(solo);
 await browser.click(solo,'drawing-undo');await until(async()=>await pixels(solo)>10,'Undo Destroy');
 await browser.click(solo,'drawing-save');await idle(solo);
 assert.equal(await alphaAt(solo,.41,.45),0);
 check('solo Eraser cuts only the swept section; Destroy removes the complete stroke; Undo and Save retain the correct geometry');
 await stroke(solo,'marker');await until(()=>evaluate(solo,"ReviewDrawingNative.buffered_ids().length===0"),'marker synchronized');
 assert.ok(await alphaAt(solo,.41,.45)>0,'new marker draws over an actual erased gap');
 await browser.click(solo,'drawing-undo');await until(async()=>await alphaAt(solo,.41,.45)===0,'Undo restores erased gap');
 await stroke(solo,'marker');await browser.click(solo,'drawing-save');await idle(solo);
 assert.ok(await alphaAt(solo,.41,.45)>0,'Save preserves new ink above the old eraser');
 await browser.click(solo,'drawing-pencil');await inputReady(solo);await browser.click(solo,'drawing-discard');
 assert.ok(await alphaAt(solo,.41,.45)>0,'Discard restores the saved new ink');
 check('new marker ink over an erased gap survives synchronization, Save and Discard; Undo preserves eraser ordering');
 await stroke(solo,'arrow');await browser.click(solo,'drawing-color-toggle');
 await until(()=>evaluate(solo,"!!document.getElementById('drawing-rgb-picker')?.shadowRoot"),'RGB Shadow DOM');
 await evaluate(solo,"(()=>{const p=document.getElementById('drawing-rgb-picker');p.color={r:25,g:127,b:200};p.dispatchEvent(new CustomEvent('color-changed',{detail:{value:p.color}}));})()");
 await until(()=>evaluate(solo,"document.getElementById('drawing-color-toggle').getAttribute('style').includes('#197fc8')"),'RGB color propagation');
 check('pinned RGB picker mounts in Hologram, updates swatch and retains its Shadow DOM');
 await browser.navigate(solo,app,'ReviewProjectWeb.Hologram.WatchPage');
 assert.equal((await state(solo)).canvas,false);
 assert.equal(await evaluate(solo,"document.getElementById('drawing-rgb-picker')===null"),true);
 check('navigation releases drawing and picker resources');
 const host=await browser.open(app,'ReviewProjectWeb.Hologram.WatchPage',(await browser.send('Target.createBrowserContext')).browserContextId);
 const fixture=JSON.parse(await readFile(process.env.PLAYBACK_FIXTURE||'/tmp/review-drawing-fixture.json','utf8'));
 await browser.send('Page.navigate',{url:app+'/users/log-in/'+fixture.login_token},host.session);
 await until(()=>evaluate(host,"document.querySelector('#confirmation_form button,#login_form button')&&globalThis.liveSocket?.isConnected()"),'login form');
 await evaluate(host,"document.querySelector('#confirmation_form button,#login_form button').id='drawing-login'");await browser.click(host,'drawing-login');
 await until(()=>evaluate(host,"document.getElementById('account-email')&&document.getElementById('room-panel')?.dataset.ready==='true'"),'signed-in workspace');
 await browser.click(host,'open-create-room');await browser.setInput(host,'room-title','Drawing acceptance');await browser.setInput(host,'host-name','Drawing host');await browser.click(host,'create-room-submit');
 await until(()=>evaluate(host,"document.getElementById('invitation-dialog')?.open"),'invitation');
 const invitation=await evaluate(host,"document.getElementById('invitation-link').value");await browser.click(host,'close-invitation');
 const guests=[];
 for(let i=0;i<4;i++){
  const guest=await browser.open(invitation,'ReviewProjectWeb.Hologram.RoomPage',(await browser.send('Target.createBrowserContext')).browserContextId);
  await until(()=>evaluate(guest,"document.getElementById('join-room-dialog')?.open"),'guest form');
  await browser.setInput(guest,'guest-name',`Drawing guest ${i+1}`);await browser.click(guest,'join-room-submit');guests.push(guest);
 }
 await choose(host);
 for(const tab of guests)await until(async()=>(await state(tab)).sample.ready,'follower ready',60000);
 await seek(host,2.5);await eraseBlankThenDraw(host,guests);
 for(const tab of guests){await until(async()=>await pixels(tab)>10,'live follower stroke');assert.equal((await state(tab)).input,'false');assert.equal(await evaluate(tab,"document.getElementById('drawing-pencil').disabled"),true);}
 check('five-participant room: live normalized drawing reaches four read-only guests');
 await autosavePlay(host,'shared replay: unsaved Play saves once and stays playing despite delayed replies and duplicate drawing updates');
 await eraseSection(host);
 for(const tab of guests){await until(async()=>await alphaAt(tab,.41,.45)===0&&await alphaAt(tab,.29,.375)>0,'live partial erase');}
 await browser.click(host,'drawing-undo');
 for(const tab of [host,...guests])await until(async()=>await alphaAt(tab,.41,.45)>0,'Undo eraser reaches every participant');
 await destroyStroke(host);
 for(const tab of guests)await until(async()=>await pixels(tab)===0,'Destroy reaches every participant');
 await browser.click(host,'drawing-undo');
 for(const tab of [host,...guests])await until(async()=>await pixels(tab)>10,'Undo Destroy reaches every participant');
 check('partial erasing, Destroy and Undo synchronize across five participants; Save stays enabled during stroke batches');
 await browser.click(host,'drawing-save');await idle(host);
 await until(async()=>(await state(host)).bot===1,'atomic bot entry');
 for(const tab of guests)await until(async()=>(await state(tab)).bot===1,'guest bot entry');
 const reference=await evaluate(host,"document.querySelector('[id^=drawing-reference-]').id");
 assert.equal(await evaluate(guests[0],"document.querySelector('[id^=drawing-reference-]').disabled"),true);
 await browser.click(host,'video-play-pause');await until(async()=>(await state(host)).sample.state===1,'room play');
 assert.equal((await state(host)).canvas,false);
 await browser.click(host,reference);await until(async()=>await pixels(host)>10,'host reopens saved annotation');
 await stroke(host,'marker');await browser.click(host,'drawing-save');await idle(host);
 assert.equal((await state(host)).bot,1);
 check('Drawing Bot host seek reopens and edits in place; guests cannot seek; one chat entry remains');
 await browser.send('Emulation.setDeviceMetricsOverride',{width:1080,height:900,deviceScaleFactor:2,mobile:false},host.session);
 await until(async()=>await pixels(host)>10,'resize redraw');
 await toolbar(host);
 const ratio=await evaluate(host,"(()=>{const c=document.getElementById('drawing-canvas'),svg=document.getElementById('slippi-scene');return {canvas:c.getBoundingClientRect().width/c.getBoundingClientRect().height,media:svg.viewBox.baseVal.width/svg.viewBox.baseVal.height,dpr:c.width/c.getBoundingClientRect().width}})()");
 assert.ok(Math.abs(ratio.canvas-ratio.media)<.01);assert.ok(Math.abs(ratio.dpr-2)<.02);
 check('Slippi letterboxing, resize and device-pixel-ratio geometry remain aligned');
 await choose(host,'video');
 for(const tab of guests)await until(async()=>{const s=(await state(tab)).sample;return s.ready&&s.video_id.startsWith('local_file:');},'local video receiver',60000);
 await eraseBlankThenDraw(host,guests);
 await autosavePlay(host,'shared local video: unsaved Play saves once with no pause/rewind, timer gap or Retry under delayed updates');
 await stroke(host);
 await evaluate(host,`(()=>{const original=Hologram.dispatchAction.bind(Hologram);Hologram.dispatchAction=function(action,target,params){if(action==='drawing_result'&&params.status==='ok'&&params.result.drawing?.editing===false){Hologram.dispatchAction=original;return original(action,target,{...params,status:'timeout',result:{}});}return original(action,target,params);};})()`);
 await browser.click(host,'video-play-pause');
 await until(()=>evaluate(host,"!!document.getElementById('drawing-error')?.textContent"),'uncertain save acknowledgment');
 assert.equal((await state(host)).sample.state,2);
 assert.equal((await state(host)).bot,2);
 await browser.click(host,'drawing-retry');
 await until(async()=>(await state(host)).sample.state===1,'save before video play');
 await until(async()=>(await state(host)).bot===2,'video drawing saved automatically');
 const videoRef=await evaluate(host,"[...document.querySelectorAll('[id^=drawing-reference-]')].at(-1).id");
 await browser.click(host,videoRef);await until(async()=>await pixels(host)>10,'video annotation revisit');
 await stroke(host,'arrow');
 await evaluate(host,"document.querySelector('#video-player-host video').play()");
 await until(async()=>(await state(host)).sample.state===1,'native playback saves before continuing');
 assert.equal((await state(host)).canvas,false);assert.equal((await state(host)).bot,2);
 check('direct local video: automatic save before shared and native play, saved host revisit');
 check('uncertain commit acknowledgment retains paused overlay; Retry resumes pending play without duplicate bot entry');
 await browser.click(host,videoRef);await until(async()=>await pixels(host)>10,'native-seek annotation revisit');
 await stroke(host,'pencil');
 await evaluate(host,"document.querySelector('#video-player-host video').currentTime=10");
 await until(async()=>{const s=await state(host);return !s.canvas&&Math.abs(s.sample.position-10)<.15&&s.sample.state===2;},'native seek saves and hides overlay');
 assert.equal((await state(host)).bot,2);
 check('native video seek saves the draft before shared movement and leaves the new position paused');
 await browser.click(host,'open-switch-video');await browser.setInput(host,'switch-video-source','M7lc1UVf-VE');await browser.click(host,'switch-video-submit');
 await until(()=>evaluate(host,"document.getElementById('current-video-source').value.includes('M7lc1UVf-VE')"),'YouTube selected');
 assert.equal(await evaluate(host,"document.getElementById('drawing-pencil').disabled"),true);
 assert.equal((await state(host)).canvas,false);
 assert.ok(await evaluate(host,"[...document.querySelectorAll('[id^=drawing-reference-]')].every(e=>e.disabled&&e.textContent.includes('Source unavailable'))"));
 assert.equal(await evaluate(host,"getComputedStyle(document.getElementById('drawing-pencil')).cursor"),'default');
 assert.equal(await evaluate(host,"document.getElementById('drawing-colors')===null"),true);
 assert.equal(await evaluate(host,"document.getElementById('drawing-toolbar').dataset.unavailable"),'true');
 await browser.click(host,'drawing-unavailable-info');
 await until(()=>evaluate(host,"document.getElementById('drawing-unavailable-explanation').matches(':popover-open')"),'YouTube explanation popover');
 assert.equal(await evaluate(host,"document.getElementById('drawing-unavailable-explanation').textContent.trim()"),'Youtube forbids drawing over the Youtube iframe.  We apologize for the inconvenience!');
 const popover=await evaluate(host,"(()=>{const r=document.getElementById('drawing-unavailable-explanation').getBoundingClientRect();return {top:r.top,right:r.right,width:innerWidth}})()");
 assert.ok(popover.top>=0&&popover.right<=popover.width,'popover stays in viewport');
 await browser.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27},host.session);
 await browser.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27},host.session);
 await until(()=>evaluate(host,"!document.getElementById('drawing-unavailable-explanation').matches(':popover-open')"),'popover Escape dismissal');
 check('YouTube toolbar is greyed out with default cursors, disabled tools, and the requested dismissible info popover');
 check('YouTube excludes overlay and disables tools; replaced-source entries show Source unavailable');
 report.errors=await browser.drawingErrors();assert.deepEqual(report.errors,[]);report.result='pass';
}catch(error){report.error=error.stack;report.errors=await browser.drawingErrors().catch(()=>browser.errors);report.last=await Promise.all(browser.tabs.map(async t=>{try{return await state(t);}catch{return null;}}));throw error;}
finally{await writeFile(process.env.DRAWING_REPORT||'/tmp/drawing-browser-report.json',JSON.stringify(report,null,2));await browser.close();}
