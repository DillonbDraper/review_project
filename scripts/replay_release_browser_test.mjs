// Real room UI and native renderer, with public Project Slippi fixtures.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {setTimeout as delay} from 'node:timers/promises';
import {SpikeBrowser,until} from './lib/spike_browser.mjs';
const app=process.env.APP_URL||'http://localhost:4127';
assert.ok(['localhost','127.0.0.1'].includes(new URL(app).hostname),'Local verification app only');
const chrome=await SpikeBrowser.connect('chrome');
const synthetic="(()=>{globalThis.__replaySockets=[];const WS=WebSocket;globalThis.WebSocket=class extends WS{constructor(...args){super(...args);__replaySockets.push(this)}};globalThis.__replayPeers=[];const Peer=RTCPeerConnection;globalThis.RTCPeerConnection=class extends Peer{constructor(...args){super(...args);__replayPeers.push(this)}};navigator.mediaDevices.getUserMedia=async request=>{const tracks=[];if(request.audio){const ctx=new AudioContext(),osc=ctx.createOscillator(),out=ctx.createMediaStreamDestination();osc.connect(out);osc.start();await ctx.resume();tracks.push(...out.stream.getAudioTracks());}if(request.video){const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;const ctx=canvas.getContext('2d');let i=0;setInterval(()=>{ctx.fillStyle=i++%2?'#428':'#284';ctx.fillRect(0,0,320,180)},100);tracks.push(...canvas.captureStream(10).getVideoTracks());}return new MediaStream(tracks);};})()";
const report={participants:5,conference:process.env.ACTIVE_CONFERENCE!=='0',date:new Date().toISOString(),browser:chrome.version,result:'fail',checks:[],samples:[]};
let firefox;
const check=label=>{report.checks.push(label);console.log('PASS',label);};
const sample=t=>t.browser.evaluate(t,`(()=>{const p=ReviewPlaybackNative.read(),panel=document.getElementById('video-panel');const now=performance.now();return {...p,now:performance.timeOrigin+now,target:Number(document.getElementById('video-seek')?.value)+(panel.hasAttribute('data-playing')?Math.max(0,now-Number(panel.dataset.timelineAt))/1000:0),heap:performance.memory?.usedJSHeapSize,controller:panel.dataset.controller==='true',frame:Number(document.querySelector('.slippi-player')?.dataset.frame),paths:document.querySelectorAll('#slippi-scene path[d]').length,conferencePeers:globalThis.__replayPeers?.map(pc=>({state:pc.connectionState,transceivers:pc.getTransceivers().length})),dialogOpen:document.getElementById('replay-dialog')?.open,status:document.getElementById('replay-status')?.textContent};})()`);
const connected=(t,n)=>until(()=>t.browser.evaluate(t,`document.querySelectorAll('#room-participants .participant-chip[data-connected=true]').length===${n}`),'room participants');
async function seek(t,value){
 await until(()=>chrome.evaluate(t,"!document.getElementById('video-seek').disabled"),'seek control enabled');
 await chrome.evaluate(t,`(()=>{const e=document.getElementById('video-seek');e.value=${value};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await delay(50);
 await chrome.evaluate(t,`(()=>{const e=document.getElementById('video-seek');e.value=${value};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
}

async function choose(t,name){
 await chrome.click(t,'upload-replay');
 await until(()=>chrome.evaluate(t,"document.getElementById('replay-dialog').open"),'replay dialog');
 await chrome.evaluate(t,`(()=>{const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){this.id='spike-replay-file';document.getElementById(this.id)?.remove();document.body.append(this);HTMLInputElement.prototype.click=original;}else original.call(this);};})()`);
 await chrome.click(t,'choose-replay');
 const {root}=await chrome.send('DOM.getDocument',{},t.session);
 const {nodeId}=await chrome.send('DOM.querySelector',{nodeId:root.nodeId,selector:'#spike-replay-file'},t.session);
 const path=`/tmp/review-slippi-${name}.slp`;
 await writeFile(path,gunzipSync(await readFile(`test/fixtures/slippi/${name}.slp.gz`)));
 await chrome.send('DOM.setFileInputFiles',{nodeId,files:[path]},t.session);
}
try {
 const existing=(await chrome.send('Target.getTargets')).targetInfos;
 for(const tab of existing.filter(t=>t.type==='page'&&t.url.startsWith(app)))await chrome.send('Target.closeTarget',{targetId:tab.targetId});
 const solo=await chrome.open(app,'ReviewProjectWeb.Hologram.WatchPage',(await chrome.send('Target.createBrowserContext')).browserContextId);
 await choose(solo,'synthetic-rollback-characters');
 await until(async()=>{const s=await sample(solo);return s.ready&&s.paths>0;},'solo local replay',60000);
 assert.equal(await chrome.evaluate(solo,"performance.getEntriesByType('resource').some(r=>/\\/rooms\\/.*replay/.test(r.name))"),false);
 assert.equal((await sample(solo)).position,0);
 await chrome.click(solo,'video-play-pause');
 await until(async()=>(await sample(solo)).state===0,'solo end');
 await chrome.click(solo,'video-play-pause');
 await chrome.send('Target.closeTarget',{targetId:solo.context});check('anonymous solo replay, no replay HTTP traffic, positional marker, end/replay');
 const {browserContextId}=await chrome.send('Target.createBrowserContext');
 const host=await chrome.open(app,'ReviewProjectWeb.Hologram.WatchPage',browserContextId);
 const fixture=JSON.parse(await readFile(process.env.PLAYBACK_FIXTURE||'/tmp/review-replays-fixture.json','utf8'));
 await chrome.send('Page.navigate',{url:app+'/users/log-in/'+fixture.login_token},host.session);
 await until(()=>chrome.evaluate(host,"document.querySelector('#confirmation_form button,#login_form button')&&globalThis.liveSocket?.isConnected()"),'login');
 await chrome.evaluate(host,"document.querySelector('#confirmation_form button,#login_form button').id='spike-login'");
 await chrome.click(host,'spike-login');
 await until(()=>chrome.evaluate(host,"document.getElementById('account-email')&&document.getElementById('room-panel')?.dataset.ready==='true'"),'workspace');
 await chrome.click(host,'open-create-room');await chrome.setInput(host,'room-title','Slippi integration spike');await chrome.setInput(host,'host-name','Replay host');await chrome.click(host,'create-room-submit');
 await until(()=>chrome.evaluate(host,"document.getElementById('invitation-dialog')?.open"),'invitation');
 const invitation=await chrome.evaluate(host,"document.getElementById('invitation-link').value");await chrome.click(host,'close-invitation');
 const roomURL=invitation.split('#')[0];await chrome.evaluate(host,synthetic);
 const {browserContextId:guestContext}=await chrome.send('Target.createBrowserContext');
 const guest=await chrome.open(invitation,'ReviewProjectWeb.Hologram.RoomPage',guestContext);
 await until(()=>chrome.evaluate(guest,"document.getElementById('join-room-dialog')?.open"),'guest form');
 await chrome.evaluate(guest,synthetic);await chrome.setInput(guest,'guest-name','Replay guest');await chrome.click(guest,'join-room-submit');
 const participants=[host,guest];
 for(let i=2;i<5;i++){
  const context=(await chrome.send('Target.createBrowserContext')).browserContextId;
  let tab;
  if(i===3&&process.env.MIXED_FIREFOX==='1'){
    firefox=await SpikeBrowser.connect('firefox');report.firefox=firefox.version;
    tab=await firefox.open(invitation,'ReviewProjectWeb.Hologram.RoomPage');
  }else tab=await chrome.open(invitation,'ReviewProjectWeb.Hologram.RoomPage',context);
  await until(()=>tab.browser.evaluate(tab,"document.getElementById('join-room-dialog')?.open"),'guest form');
  await tab.browser.evaluate(tab,synthetic);await tab.browser.setInput(tab,'guest-name','Replay observer '+i);await tab.browser.click(tab,'join-room-submit');participants.push(tab);
 }
 if(report.conference){
 for(const tab of participants){await connected(tab,5);await tab.browser.click(tab,'conference-microphone');await until(()=>tab.browser.evaluate(tab,"document.getElementById('conference-microphone').getAttribute('aria-pressed')==='true'"),'microphone ready');await tab.browser.click(tab,'conference-camera');await until(()=>tab.browser.evaluate(tab,"document.getElementById('conference-camera').getAttribute('aria-pressed')==='true'"),'camera ready');}
 await until(async()=>(await Promise.all(participants.map(tab=>tab.browser.evaluate(tab,`(async()=>{const pcs=__replayPeers.filter(pc=>pc.connectionState==='connected'&&pc.getTransceivers().length);return pcs.length===4&&(await Promise.all(pcs.map(async pc=>[...(await pc.getStats()).values()].some(x=>x.type==='inbound-rtp'&&x.bytesReceived>0)))).every(Boolean)})()`)))).every(Boolean),'five-way conferencing RTP',60000);
 check('five admitted participants with active camera/microphone RTP');
 }else {for(const tab of participants)await connected(tab,5);check('five admitted participants; conferencing disabled for replay isolation');}
 assert.equal(await chrome.evaluate(guest,"document.getElementById('upload-replay').disabled"),true);
 check('separate replay path and follower authority');
 const preparationStart=performance.now(),selectionGeneration=(await sample(host)).generation;await choose(host,'doubles');
 try {
  await until(async()=>{const s=await sample(host);if(s.error)throw Error(s.error);return s.ready&&s.paths>0&&!s.dialogOpen;},'host rendered replay',60_000);
 } catch(error) {
  if((await sample(host)).generation<=selectionGeneration)throw error;
  // Transport recovery cancels pending selection. Model an explicit user retry;
  // never claim an interrupted upload was published or silently auto-upload it.
  report.explicitSelectionRetries=1;
  await until(()=>chrome.evaluate(host,"!document.getElementById('upload-replay').disabled"),'controller recovered');
  await choose(host,'doubles');
  await until(async()=>{const s=await sample(host);if(s.error)throw Error(s.error);return s.ready&&s.paths>0&&!s.dialogOpen;},'explicit selection retry',60_000);
  check('transport interruption cancels pending upload; explicit reselection succeeds');
 }
 await until(async()=>{const s=await sample(guest);return s.ready&&s.paths>0;},'guest rendered replay',60_000);
 assert.equal(await chrome.evaluate(host,"document.getElementById('video-volume')===null"),true);
 report.preparationMs=performance.now()-preparationStart;const selected=await sample(host);assert.equal(selected.state,2);assert.equal(selected.position,0);
 check('doubles upload, paused publication, SVG character rendering and silent controls');
 assert.equal(await chrome.evaluate(guest,"!!document.getElementById('video-enable')"),false);await chrome.click(host,'video-play-pause');
 await until(async()=>{const values=await Promise.all(participants.map(sample));return values.every(s=>s.state===1&&s.position>1);},'shared play');
 for(let i=0;i<20;i++) {report.samples.push(await Promise.all(participants.map(sample)));await delay(250);}
 const spread=report.samples.map(values=>Math.max(...values.map(s=>s.position))-Math.min(...values.map(s=>s.position))).sort((a,b)=>a-b);
 const drift=report.samples.flatMap(values=>values.map(s=>Math.abs(s.position-s.target))).sort((a,b)=>a-b);report.p95AbsoluteDrift=drift[Math.ceil(drift.length*.95)-1];assert.ok(report.p95AbsoluteDrift<=.5);
 report.p95Spread=spread[Math.ceil(spread.length*.95)-1];assert.ok(report.p95Spread<=.5);
 check('shared playback with p95 absolute drift and spread at most 0.5 seconds');
 const bg=await chrome.send('Target.createTarget',{url:'about:blank',browserContextId:guestContext});await delay(1000);report.backgroundHidden=await chrome.evaluate(guest,'document.hidden');await chrome.activate(guest);
 const visibleAt=performance.now();await until(async()=>{const s=await sample(guest);return Math.abs(s.position-s.target)<.5;},'foreground recovery',5000);report.foregroundRecoveryMs=performance.now()-visibleAt;
 await chrome.send('Target.closeTarget',{targetId:bg.targetId});check(report.backgroundHidden?'background/foreground recovery':'foreground alignment; headless browser did not hide the tab');
 await chrome.click(host,'video-play-pause');await until(async()=>(await Promise.all(participants.map(sample))).every(s=>s.state===2),'shared pause');
 await seek(host,30);await until(async()=>(await Promise.all(participants.map(sample))).every(s=>Math.abs(s.position-30)<.2),'paused seek');
 assert.ok(Math.abs((await sample(guest)).frame-1800)<=1);check('shared pause and paused frame-aligned seek');
 const recoveryStart=performance.now();await chrome.send('Page.addScriptToEvaluateOnNewDocument',{source:"globalThis.__replaySockets=[];const WS=WebSocket;globalThis.WebSocket=class extends WS{constructor(...args){super(...args);__replaySockets.push(this)}};"},guest.session);await chrome.send('Page.reload',{},guest.session);
 await until(()=>chrome.evaluate(guest,"document.getElementById('room-panel')?.dataset.ready==='true'"),'guest reload');
 await until(async()=>{const s=await sample(guest);return s.ready&&s.paths>0;},'reloaded replay');
 const reloadReady=performance.now();assert.equal(await chrome.evaluate(guest,"!!document.getElementById('video-enable')"),false);
 await until(async()=>Math.abs((await sample(guest)).position-30)<.2,'rejoin seek',5000);report.reloadReadyRecoveryMs=performance.now()-reloadReady;report.reloadTotalMs=performance.now()-recoveryStart;check('guest reload fetches replay and recovers paused position');
 const beforeTransport=(await sample(guest)).generation;await chrome.evaluate(guest,"__replaySockets.find(ws=>ws.url.includes('/room-socket'))?.close()");
 await until(async()=>{const s=await sample(guest);return s.ready&&s.generation>beforeTransport&&s.video_id===selected.video_id;},'transport and player readiness',60000);
 const transportReady=performance.now();await until(async()=>Math.abs((await sample(guest)).position-30)<.5,'transport ready-player alignment',5000);
 report.transportReadyRecoveryMs=performance.now()-transportReady;check('signaling recovery retains replay and aligns within five seconds of readiness');
 const replacementGuest=participants.pop();
 await chrome.click(replacementGuest,'leave-room');await connected(host,4);
 const lateContext=(await chrome.send('Target.createBrowserContext')).browserContextId;
 const late=await chrome.open(invitation,'ReviewProjectWeb.Hologram.RoomPage',lateContext);
 await until(()=>chrome.evaluate(late,"document.getElementById('join-room-dialog')?.open"),'late guest admission');
 await chrome.setInput(late,'guest-name','Late replay observer');await chrome.click(late,'join-room-submit');participants.push(late);
 await until(async()=>{const s=await sample(late);return s.ready&&Math.abs(s.position-30)<.5;},'late player ready and aligned',60000);
 assert.equal(await chrome.evaluate(late,"!!document.getElementById('video-enable')"),false);check('late join automatically follows accepted replay');
 await choose(host,'incomplete');await until(()=>chrome.evaluate(host,"document.getElementById('replay-status').textContent.includes('complete')||document.getElementById('replay-status').textContent.includes('Unexpected')"),'invalid replay feedback');
 assert.equal((await sample(host)).video_id,selected.video_id);await chrome.click(host,'close-replay');check('incomplete selection preserves previous replay');
 await choose(host,'FodPlatforms');await until(async()=>{const s=await sample(host);return s.ready&&s.video_id!==selected.video_id&&s.paths>0&&!s.dialogOpen;},'Fountain replacement',60_000);
 await until(async()=>{const s=await sample(guest);return s.ready&&s.video_id!==selected.video_id&&s.paths>0;},'guest Fountain',60_000);
 await seek(host,18);await until(async()=>(await Promise.all(participants.map(sample))).every(s=>Math.abs(s.position-18)<.2),'Fountain seek');check('Fountain platform replay renders on both participants');
 await chrome.send('Target.closeTarget',{targetId:host.context});
 await until(async()=>(await sample(guest)).controller,'guest handoff',20_000);
 await chrome.click(guest,'video-play-pause');await until(async()=>(await sample(guest)).state===1,'guest controls retained server replay');check('replay survives uploader departure and guest handoff');
 await seek(guest,(await sample(guest)).duration-.1);await until(async()=>(await sample(guest)).state===0,'end of replay');
 await until(()=>chrome.evaluate(guest,"!document.getElementById('video-panel').hasAttribute('data-playing')"),'shared end');
 await chrome.click(guest,'video-play-pause');await until(async()=>{const s=await sample(guest);return s.state===1&&s.position<3;},'replay from zero');check('end stops and Replay restarts from zero');
 await chrome.send('Page.captureScreenshot',{format:'png'},guest.session).then(async r=>writeFile('/tmp/replays-release.png',Buffer.from(r.data,'base64')));
 report.errors=[...chrome.errors,...(firefox?.errors||[])];assert.deepEqual(report.errors,[]);report.result='pass';
} catch(error) {report.last=await Promise.all([...chrome.tabs,...(firefox?.tabs||[])].map(async t=>{try{return await sample(t);}catch{return null;}}));report.error=error.stack;report.errors=chrome.errors;throw error;}
finally {await writeFile(process.env.REPLAY_REPORT||'/tmp/replays-browser-report.json',JSON.stringify(report,null,2));await chrome.close();await firefox?.close();}
