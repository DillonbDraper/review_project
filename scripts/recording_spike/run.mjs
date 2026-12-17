// Uses a separately started local server/profile. See docs/recording-timestamp-spike.md.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {cpus,totalmem,availableParallelism} from 'node:os';
import {until} from '../lib/spike_browser.mjs';
import {drawingBrowser} from '../lib/drawing_browser.mjs';
import {installRecordingFixture} from './browser_fixture.mjs';
import {generateSource,compose,browserResources,verifyAudio} from './compose.mjs';
import {bookmarks} from './timeline.mjs';
import {verifyBookmarks} from './verify.mjs';

const root=resolve(process.env.RECORDING_OUTPUT||'tmp/recording-spike/run-20261128');
await mkdir(root,{recursive:true});
const fixture=JSON.parse(await readFile(join(root,'fixture.json'),'utf8'));
for(const url of [fixture.app,fixture.api])assert(['localhost','127.0.0.1'].includes(new URL(url).hostname));
process.env.CHROME_DEBUG_URL||='http://127.0.0.1:9246';
const browser=await drawingBrowser(),report={date:new Date().toISOString(),browser:browser.version,
  scope:'Two isolated Chromium contexts, synthetic camera/audio, real app room/chat/drawing and loopback WebRTC; post-session FFmpeg composition',
  hardware:{cpu:cpus()[0]?.model,available_parallelism:availableParallelism(),system_memory_bytes:totalmem(),node:process.version},
  result:'fail',checks:[],bookmark_checks:[]};
// This dedicated profile belongs to the harness. Clear targets left by an
// interrupted run so capture resource measurements cover only this scenario.
for(const target of (await browser.send('Target.getTargets')).targetInfos.filter(t=>t.type==='page'))
  await browser.send('Target.closeTarget',{targetId:target.targetId});
const evaluate=(tab,code)=>browser.evaluate(tab,code),check=label=>{report.checks.push(label);console.log('PASS',label);};
const api=async(path,method='GET')=>{
  const response=await fetch(fixture.api+path,{method,headers:{authorization:'Bearer '+fixture.api_token}});
  if(!response.ok)throw Error(`Spike API ${path}: ${response.status} ${await response.text()}`);
  return response.json();
};
const navigate=browser.navigate.bind(browser);
browser.navigate=async(tab,...args)=>{
  if(!tab.recordingInstalled){
    await browser.send('Page.addScriptToEvaluateOnNewDocument',{source:`(${installRecordingFixture.toString()})()`},tab.session);
    tab.recordingInstalled=true;
  }
  return navigate(tab,...args);
};
const open=async(url,module='ReviewProjectWeb.Hologram.WatchPage')=>{
  const {browserContextId}=await browser.send('Target.createBrowserContext',{disposeOnDetach:true});
  return browser.open(url,module,browserContextId);
};
const sample=tab=>evaluate(tab,'ReviewPlaybackNative.read()');
const ready=tab=>until(()=>evaluate(tab,"document.getElementById('room-panel')?.dataset.ready==='true'"),'workspace ready');
const playbackReady=tab=>until(()=>evaluate(tab,"!document.getElementById('video-play-pause').disabled"),'playback control ready');
const chat=async(tab,body)=>{
  await browser.setInput(tab,'chat-draft',body);await browser.click(tab,'send-message');
  await until(()=>evaluate(tab,`[...document.querySelectorAll('.chat-message p')].some(e=>e.textContent===${JSON.stringify(body)})`),'accepted chat');
};
async function draw(tab,tool='pencil'){
  await browser.click(tab,'drawing-'+tool);
  await until(()=>evaluate(tab,"document.getElementById('drawing-canvas')?.dataset.input==='true'"),'drawing accepted and aligned');
  await evaluate(tab,"document.getElementById('drawing-canvas').scrollIntoView({block:'center',behavior:'instant'})");
  const b=await evaluate(tab,"(()=>{const b=document.getElementById('drawing-canvas').getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}})()");
  const point=i=>({x:b.x+b.w*(.25+i*.04),y:b.y+b.h*(.35+i*.025)});
  await browser.send('Input.dispatchMouseEvent',{type:'mouseMoved',...point(0)},tab.session);
  await browser.send('Input.dispatchMouseEvent',{type:'mousePressed',...point(0),button:'left',buttons:1,clickCount:1},tab.session);
  for(let i=1;i<=8;i++){
    await delay(80);await browser.send('Input.dispatchMouseEvent',{type:'mouseMoved',...point(i),button:'left',buttons:1},tab.session);
  }
  await browser.send('Input.dispatchMouseEvent',{type:'mouseReleased',...point(8),button:'left',buttons:0,clickCount:1},tab.session);
  await until(()=>evaluate(tab,"ReviewDrawingNative.buffered_ids().length===0"),'accepted stroke batches');
}

let host,guest,recording=false,attached=false;
try{
  await generateSource(join(root,'source.mp4'));
  check('generated an original test video with source-frame time codes and audio; no YouTube access');
  host=await open(fixture.app);await ready(host);
  await browser.send('Page.navigate',{url:fixture.app+'/users/log-in/'+fixture.login_token},host.session);
  await until(()=>evaluate(host,"document.querySelector('#confirmation_form button,#login_form button')&&globalThis.liveSocket?.isConnected()"),'fixture login');
  await evaluate(host,"document.querySelector('#confirmation_form button,#login_form button').id='recording-login'");
  await browser.click(host,'recording-login');
  await until(()=>evaluate(host,"!!document.getElementById('account-email')"),'signed-in host');await ready(host);
  await browser.click(host,'open-create-room');await browser.setInput(host,'room-title','Recording timestamp research');
  await browser.setInput(host,'host-name','Recording host');await browser.click(host,'create-room-submit');
  await until(()=>evaluate(host,"document.getElementById('invitation-dialog')?.open"),'room invitation');
  const invitation=await evaluate(host,"document.getElementById('invitation-link').value");
  await browser.click(host,'close-invitation');
  guest=await open(invitation,'ReviewProjectWeb.Hologram.RoomPage');
  await until(()=>evaluate(guest,"document.getElementById('join-room-dialog')?.open"),'guest admission');
  await browser.setInput(guest,'guest-name','Recording guest');await browser.click(guest,'join-room-submit');
  await until(()=>evaluate(guest,"document.getElementById('chat-panel')?.dataset.connected==='true'"),'guest joined');

  await browser.click(host,'share-video');
  await until(()=>evaluate(host,"document.getElementById('share-video-dialog').open"),'file dialog');
  await evaluate(host,"(()=>{const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){this.id='recording-file';document.body.append(this);HTMLInputElement.prototype.click=original;}else original.call(this);};})()");
  await browser.click(host,'choose-share');await until(()=>evaluate(host,"!!document.getElementById('recording-file')"),'file chooser');
  const {root:documentRoot}=await browser.send('DOM.getDocument',{},host.session);
  const {nodeId}=await browser.send('DOM.querySelector',{nodeId:documentRoot.nodeId,selector:'#recording-file'},host.session);
  await browser.send('DOM.setFileInputFiles',{nodeId,files:[join(root,'source.mp4')]},host.session);
  for(const tab of [host,guest]){
    await until(async()=>{const s=await sample(tab);return s.ready&&s.video_id.startsWith('local_file:');},'shared source ready',60000);
    if(await evaluate(tab,"!!document.getElementById('video-enable')"))await browser.click(tab,'video-enable');
  }
  const roomId=new URL(invitation).pathname.split('/').at(-1);
  const anchor=await api('/api/attach/'+roomId,'POST');attached=true;
  report.recording_id=anchor.recording_id;
  report.calibrations=[];
  for(const tab of [host,guest])report.calibrations.push(await evaluate(tab,
    `__recordingFixture.calibrate(${JSON.stringify(fixture.api)},${JSON.stringify(fixture.api_token)},${anchor.server_origin_ms})`));
  for(const [i,tab] of [host,guest].entries()){
    await evaluate(tab,`__recordingFixture.frequency=${i===0?440:660}`);
    await browser.click(tab,'conference-camera');await browser.click(tab,'conference-microphone');
  }
  for(const tab of [host,guest])await until(()=>evaluate(tab,`(async()=>{
    const peers=__recordingFixture.peers.filter(p=>p.connectionState==='connected');
    const stats=(await Promise.all(peers.map(p=>p.getStats()))).flatMap(s=>[...s.values()]);
    return stats.some(s=>s.type==='inbound-rtp'&&s.kind==='video'&&s.framesDecoded>15)&&
      stats.some(s=>s.type==='inbound-rtp'&&s.kind==='audio'&&s.bytesReceived>1000);
  })()`),'advancing WebRTC participant video and audio');
  check('real two-participant room, direct local-file sharing, and bidirectional WebRTC media');
  const before=await browserResources(browser),captureStarted=performance.now();
  report.media_started=await evaluate(host,'__recordingFixture.startRecording()');recording=true;
  await playbackReady(host);await browser.click(host,'video-play-pause');
  await until(async()=>(await sample(host)).state===1,'initial play');
  await chat(guest,'Opening observation while the source plays.');await delay(2200);
  await draw(host);
  const pausedPosition=(await sample(host)).position;await delay(2200);
  await chat(guest,'Discussing the paused drawing; the recording keeps moving.');await delay(3000);
  assert(Math.abs((await sample(host)).position-pausedPosition)<.05,'drawing pause holds the source');
  await browser.click(host,'drawing-save');
  await until(()=>evaluate(host,"document.querySelectorAll('[id^=drawing-reference-]').length===1"),'Drawing Bot posted');
  const bot=await evaluate(host,"document.querySelector('[id^=drawing-reference-]').id");
  await chat(host,'The drawing is saved; its posting time follows the explanation.');await delay(1200);
  await playbackReady(host);await browser.click(host,'video-play-pause');
  await until(async()=>(await sample(host)).state===1,'resume');await delay(2500);
  await evaluate(host,"(()=>{const e=document.getElementById('video-seek');e.value=1;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until(async()=>(await sample(host)).position<2,'backward seek');
  await chat(guest,'We sought backward in the original video.');await delay(1500);
  await browser.click(host,bot);
  await until(()=>evaluate(host,"!!document.getElementById('drawing-canvas')"),'reopened drawing');
  await draw(host,'marker');await browser.click(host,'drawing-save');
  await until(()=>evaluate(host,"!document.getElementById('drawing-pencil').disabled"),'edited drawing saved');
  assert.equal(await evaluate(host,"document.querySelectorAll('[id^=drawing-reference-]').length"),1);
  await chat(host,'Revisiting and editing the same drawing leaves the original bot entry intact.');await delay(2000);
  await playbackReady(host);await browser.click(host,'video-play-pause');
  await until(async()=>(await sample(host)).state===1,'final resume');await delay(2000);
  const media=await evaluate(host,'__recordingFixture.stopRecording()');recording=false;
  const captureWallMs=performance.now()-captureStarted,after=await browserResources(browser);
  report.capture_resources={wall_ms:captureWallMs,browser_cpu_seconds:after.cpu_seconds-before.cpu_seconds,
    cpu_core_equivalents:(after.cpu_seconds-before.cpu_seconds)/(captureWallMs/1000),
    before_summed_rss_kib:before.summed_rss_kib,after_summed_rss_kib:after.summed_rss_kib,
    caveat:'Whole isolated Chrome process tree including both app contexts and recording; summed RSS double-counts shared pages; two snapshots are not peak memory.'};
  for(const track of media){
    const bytes=Buffer.from(track.base64,'base64');assert.equal(bytes.length,track.bytes,'complete encoded browser media transferred');
    await writeFile(join(root,track.name+'.webm'),bytes);delete track.base64;
  }
  report.media=media;await writeFile(join(root,'media.json'),JSON.stringify(media,null,2));
  const journal=await api('/api/finish','POST');attached=false;
  await writeFile(join(root,'journal.json'),JSON.stringify(journal,null,2));
  report.event_counts=Object.fromEntries(['room_state','room_drawing','room_chat_message'].map(type=>[type,journal.events.filter(e=>e.type===type).length]));
  const marks=bookmarks(journal);assert.equal(marks.filter(m=>m.kind==='drawing').length,1);
  const drawingMark=marks.find(m=>m.kind==='drawing');
  assert(drawingMark.recording_ms-drawingMark.drawing_started_ms>5000,'bot time and drawing start differ');
  assert.equal(drawingMark.drawing_visits_ms.length,2,'initial explanation and later revisit');
  check('captured chat, a long source pause, a backward seek, and an edited drawing revisit with distinct anchors');
  report.composition=await compose(root,journal,media,model=>evaluate(host,`__recordingFixture.renderOverlay(${JSON.stringify(model)})`));
  await writeFile(join(root,'bookmarks.json'),JSON.stringify(marks,null,2));
  const tracks=report.composition.probe.streams;
  assert.equal(tracks.filter(t=>t.codec_type==='video').length,1);assert.equal(tracks.filter(t=>t.codec_type==='audio').length,1);
  assert.equal(tracks.find(t=>t.codec_type==='video').codec_name,'h264');assert.equal(tracks.find(t=>t.codec_type==='audio').codec_name,'aac');
  check('recomposed the original file, accepted vector history, both participant videos and mixed audio into MP4');
  report.audio_checks=await verifyAudio(root,marks);
  assert(report.audio_checks[0].source_220hz>.005,'source audio is present during playback');
  assert(report.audio_checks[1].source_220hz<.001,'source audio is silent during drawing pause');
  assert(report.audio_checks.every(a=>a.host_440hz>.002&&a.guest_660hz>.002),'both participant audio tracks continue during the pause');
  check('measured source and both participant tones in mixed audio, with source silence during the pause');

  report.bookmark_checks=await verifyBookmarks(browser,journal,marks,fixture.api);
  check('clicked every message/start/revisit bookmark and measured decoded source and participant-frame timestamps');
  const errors=await Promise.all([host,guest].map(t=>evaluate(t,'__recordingFixture.errors')));
  assert.deepEqual(errors.flat(),[],'no browser exceptions');
  report.result='pass';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{
  if(recording)try{await evaluate(host,'__recordingFixture.stopRecording()');}catch{}
  if(attached)try{await api('/api/finish','POST');}catch{}
  await writeFile(join(root,'report.json'),JSON.stringify(report,null,2));
  for(const tab of [guest,host].filter(Boolean))try{await browser.click(tab,'leave-room');}catch{}
  await browser.close();
}
console.log(`Report: ${join(root,'report.json')}\nPreview: ${fixture.api}/`);
