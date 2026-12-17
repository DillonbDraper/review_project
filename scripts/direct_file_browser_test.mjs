// Local-only full room harness. Generate PLAYBACK_FIXTURE with scripts/playback_fixture.exs.
// CHROME_DEBUG_URL=http://127.0.0.1:9322 APP_URL=http://localhost:4100
// MEDIA_FILE=sample-30s-720p.mp4 PARTICIPANTS=5 node scripts/direct_file_browser_test.mjs
import assert from 'node:assert/strict';
import {readFile, writeFile, stat} from 'node:fs/promises';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {SpikeBrowser, until} from './lib/spike_browser.mjs';
const app=process.env.APP_URL || 'http://localhost:4100';
assert.ok(['localhost','127.0.0.1'].includes(new URL(app).hostname),'Local app only');
const count=Number(process.env.PARTICIPANTS || 2), contexts=[];
assert.ok(count>=2 && count<=5);
const report={date:new Date().toISOString(),participants:count,checks:[],result:'fail'};
const browser=await SpikeBrowser.connect('chrome');
let firefox;
const sample=tab=>tab.browser.evaluate(tab,`(() => {const v=document.querySelector('#video-player-host video'),p=document.getElementById('video-panel'),s=ReviewPlaybackNative.read(),now=performance.now();return {now:performance.timeOrigin+now,position:v?.currentTime,rate:v?.playbackRate,ready:s?.ready,state:s?.state,frames:v?.getVideoPlaybackQuality().totalVideoFrames,src:v?.currentSrc,error:s?.error||v?.error?.code,target:Number(document.getElementById('video-seek')?.value)+(p?.hasAttribute('data-playing')?Math.max(0,now-Number(p.dataset.timelineAt))/1000:0),...ReviewFileShare.diagnostics}})()`);
const synthetic=`(() => {
 if(globalThis.__fileSockets)return;
 const Peer=RTCPeerConnection;globalThis.__filePeers=[];
 globalThis.RTCPeerConnection=class extends Peer {constructor(...args){if(${process.env.FORCE_RELAY === '1'})args[0]={...args[0],iceTransportPolicy:'relay'};super(...args);__filePeers.push(this)}};
 globalThis.__fileSockets=[];const Socket=WebSocket;
 globalThis.WebSocket=class extends Socket{constructor(...args){super(...args);__fileSockets.push(this)}};
 navigator.mediaDevices.getUserMedia=async request=>{
  const tracks=[];
  if(request.audio){const ctx=new AudioContext(),osc=ctx.createOscillator(),out=ctx.createMediaStreamDestination();osc.connect(out);osc.start();await ctx.resume();tracks.push(...out.stream.getAudioTracks());}
  if(request.video){const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;const ctx=canvas.getContext('2d');let i=0;setInterval(()=>{ctx.fillStyle=i++%2?'#428':'#284';ctx.fillRect(0,0,320,180)},100);tracks.push(...canvas.captureStream(10).getVideoTracks());}
  return new MediaStream(tracks);
 };
})()`;
const open=async url=>{
 const context=(await browser.send('Target.createBrowserContext')).browserContextId;contexts.push(context);
 const tab=await browser.open(url,'ReviewProjectWeb.Hologram.WatchPage',context);return tab;
};
async function choose(tab,file){
 await tab.browser.send('Page.setInterceptFileChooserDialog',{enabled:true},tab.session);
 let listener,timer;
 const opened=new Promise((resolve,reject)=>{listener=({data})=>{const e=JSON.parse(data);if(e.sessionId===tab.session&&e.method==='Page.fileChooserOpened')resolve(e.params.backendNodeId)};tab.browser.socket.addEventListener('message',listener);timer=setTimeout(()=>reject(Error('File chooser timeout')),10000)});
 try{const [,backendNodeId]=await Promise.all([tab.browser.click(tab,'choose-share'),opened]);await tab.browser.send('DOM.setFileInputFiles',{backendNodeId,files:[file]},tab.session);}
 finally{clearTimeout(timer);tab.browser.socket.removeEventListener('message',listener);await tab.browser.send('Page.setInterceptFileChooserDialog',{enabled:false},tab.session);}
}
try{
 report.browser=browser.version;
 const host=await open(app);
 await browser.send('Page.addScriptToEvaluateOnNewDocument', {source: synthetic}, host.session);
 const fixture=JSON.parse(await readFile(process.env.PLAYBACK_FIXTURE || '/tmp/review-direct-file-fixture.json','utf8'));
 await browser.send('Page.navigate',{url:app+'/users/log-in/'+fixture.login_token},host.session);
 await until(()=>browser.evaluate(host,"!!document.querySelector('#confirmation_form button,#login_form button') && liveSocket.isConnected()"),'login');
 await browser.evaluate(host,"document.querySelector('#confirmation_form button,#login_form button').id='file-test-login'");await browser.click(host,'file-test-login');
 await until(()=>browser.evaluate(host,"!!document.getElementById('open-create-room')"),'workspace');
 await browser.click(host,'share-video');await until(()=>browser.evaluate(host,"document.getElementById('share-video-dialog')?.open"),'workspace share guidance');
 assert.ok(await browser.evaluate(host,"!!document.getElementById('share-room-required') && !document.getElementById('choose-share')"));
 await browser.click(host,'close-share');
 await browser.evaluate(host,synthetic);
 await browser.click(host,'open-create-room');await browser.setInput(host,'room-title','Direct file verification');await browser.setInput(host,'host-name','File host');await browser.click(host,'create-room-submit');
 await until(()=>browser.evaluate(host,"document.getElementById('invitation-dialog')?.open"),'room invitation');
 const invite=await browser.evaluate(host,"document.getElementById('invitation-link').value");await browser.click(host,'close-invitation');
 // Track independent PCs and optional synthetic devices before guests are admitted.
 await browser.evaluate(host,synthetic);
 const tabs=[host];
 for(let i=1;i<count;i++){
  let tab;
  if(i===1 && process.env.MIXED_FIREFOX==='1'){
   firefox=await SpikeBrowser.connect('firefox');report.firefox=firefox.version;
   tab=await firefox.open(invite,'ReviewProjectWeb.Hologram.RoomPage');
  }else{
   const context=(await browser.send('Target.createBrowserContext')).browserContextId;contexts.push(context);
   tab=await browser.open(invite,'ReviewProjectWeb.Hologram.RoomPage',context);
  }
  await tab.browser.evaluate(tab,synthetic);
  await until(()=>tab.browser.evaluate(tab,"document.getElementById('join-room-dialog')?.open"),'guest admission');
  await tab.browser.setInput(tab,'guest-name',`Observer ${i}`);await tab.browser.click(tab,'join-room-submit');tabs.push(tab);
 }
 if(process.env.ACTIVE_CONFERENCE==='1'){
  for(const tab of tabs){await tab.browser.click(tab,'conference-microphone');await tab.browser.click(tab,'conference-camera');}
  await until(async()=> (await Promise.all(tabs.map(tab=>tab.browser.evaluate(tab,`(async()=>{const pcs=__filePeers.filter(pc=>pc.getTransceivers().length);return pcs.length===${count-1}&&(await Promise.all(pcs.map(async pc=>[...(await pc.getStats()).values()].some(x=>x.type==='inbound-rtp'&&x.bytesReceived>0)))).every(Boolean)})()`)))).every(Boolean),'active conference RTP');
  report.checks.push('five-way conference RTP active');
 }
 const file=resolve(process.env.MEDIA_FILE || 'sample-30s-720p.mp4'), info=await stat(file);
 report.file={bytes:info.size};
 await browser.click(host,'share-video');await until(()=>browser.evaluate(host,"document.getElementById('share-video-dialog')?.open"),'share dialog');
 const started=performance.now();await choose(host,file);
 await until(()=>browser.evaluate(host,"!document.getElementById('share-video-dialog')?.open && !!document.querySelector('#video-player-host video')"),'accepted file selection',20000);
 report.preparationMs=performance.now()-started;
 assert.ok(await browser.evaluate(host,"!!document.querySelector('#current-video-source + #open-switch-video + #share-video')"));
 await until(async()=> (await Promise.all(tabs.map(sample))).every(s=>s.ready&&s.src&&!s.error),'native player metadata',30000);
 for(const tab of tabs.slice(1))if(await tab.browser.evaluate(tab,"!!document.getElementById('video-enable')"))await tab.browser.click(tab,'video-enable');
 const playAt=performance.now();await browser.click(host,'video-play-pause');
 await until(async()=> (await Promise.all(tabs.map(sample))).every(s=>s.state===1&&s.frames>0),'decoded playback',15000);
 report.firstFrameMs=performance.now()-started;report.playToFrameMs=performance.now()-playAt;
 report.firstFrame=await Promise.all(tabs.map(sample));
 assert.ok(report.firstFrame.slice(1).every(s=>s.receivedBytes<info.size),'decoded playback begins before full-file transfer');
 if(process.env.FORCE_RELAY==='1'){
  report.relayPaths=await Promise.all(tabs.map(tab=>tab.browser.evaluate(tab,`(async()=>Promise.all(__filePeers.filter(pc=>pc.connectionState==='connected'&&!pc.getTransceivers().length).map(async pc=>{const stats=await pc.getStats(),transport=[...stats.values()].find(s=>s.type==='transport'),pair=stats.get(transport?.selectedCandidatePairId);return {local:stats.get(pair?.localCandidateId)?.candidateType,remote:stats.get(pair?.remoteCandidateId)?.candidateType}})))()`)));
  assert.ok(report.relayPaths.every(paths=>paths.length&&paths.every(path=>path.local==='relay'&&path.remote==='relay')),'file connections use TURN relay candidates');
  report.checks.push('selected file candidate pairs use TURN on both endpoints');
 }
 const guest=tabs[1],src=(await sample(guest)).src;
 assert.ok(src.includes('/__local_media/'));
 const ranges=await guest.browser.evaluate(guest,`(async()=>{const result=[];for(const range of ['bytes=0-1','bytes=7-31','bytes=-33','bytes=${info.size}-','bytes=1-2,4-5']){const r=await fetch(${JSON.stringify(src)},{headers:{Range:range}});result.push({range,status:r.status,length:r.headers.get('content-length'),contentRange:r.headers.get('content-range'),bytes:(await r.arrayBuffer()).byteLength})}const head=await fetch(${JSON.stringify(src)},{method:'HEAD',headers:{Range:'bytes=0-1'}});return {result,head:{status:head.status,length:head.headers.get('content-length'),bytes:(await head.arrayBuffer()).byteLength}}})()`);
 assert.deepEqual(ranges.result.map(x=>x.status),[206,206,206,416,416]);assert.equal(ranges.head.bytes,0);assert.equal(ranges.head.length,'2');report.ranges=ranges;
 report.checks.push('native decode, private worker GET/HEAD, initial small, suffix and invalid ranges');
 const background=await browser.send('Target.createTarget',{url:'about:blank',browserContextId:contexts[0]});
 report.sourceBackgrounded=await browser.evaluate(host,'document.hidden');
 const rows=[];
 for(let i=0;i<20;i++){const row=await Promise.all(tabs.map(sample));assert.ok(row.every(s=>s.ready&&s.state===1&&!s.error),'ready settled players');rows.push(row);await delay(200);}
 const drift=rows.flatMap(row=>row.map(s=>Math.abs(s.position-s.target))).sort((a,b)=>a-b);
 report.sync={p95AbsDrift:drift[Math.ceil(drift.length*.95)-1],maxSpread:Math.max(...rows.map(row=>Math.max(...row.map(x=>x.position))-Math.min(...row.map(x=>x.position))))};
 assert.ok(report.sync.p95AbsDrift<=.5&&report.sync.maxSpread<=.5,JSON.stringify(report.sync));
 await browser.activate(host);
 await browser.send('Target.closeTarget',{targetId:background.targetId});
 if(report.sourceBackgrounded)report.checks.push('source keeps supplying while its tab is backgrounded');
 const duration=await browser.evaluate(host,"document.querySelector('#video-player-host video').duration");
 const seekTo=duration>100?duration*.75:duration*.6, seekAt=performance.now();
 await browser.evaluate(host,`(()=>{const v=document.querySelector('#video-player-host video');v.focus();v.currentTime=${seekTo}})()`);
 await until(async()=> (await Promise.all(tabs.map(sample))).every(s=>s.state===1&&Math.abs(s.position-(seekTo+(performance.now()-seekAt)/1000))<.75),'seek recovery',5000);
 report.seekRecoveryMs=performance.now()-seekAt;
 report.afterSeek=await Promise.all(tabs.map(sample));assert.ok(report.afterSeek.every(s=>s.cacheBytes<=16*1024*1024));
 report.checks.push('uncached seek and bounded cache; settled drift/spread <=0.5s');
 if(process.env.FILE_PEER_RECOVERY==='1'){
  const recovering=tabs[1],start=performance.now();
  await recovering.browser.evaluate(recovering,"__filePeers.find(pc=>pc.connectionState==='connected'&&!pc.getTransceivers().length).close()");
  await until(async()=>{const s=await sample(recovering);return s.ready&&s.state===1&&Math.abs(s.position-s.target)<=.5&&await recovering.browser.evaluate(recovering,"__filePeers.some(pc=>pc.connectionState==='connected'&&!pc.getTransceivers().length)")},'one file peer automatically recovers',12000);
  report.filePeerRecoveryMs=performance.now()-start;
  assert.ok(await browser.evaluate(host,"document.getElementById('video-panel').hasAttribute('data-playing')"),'receiver failure does not pause the room');
  report.checks.push('one file-peer failure automatically recovers without pausing the room');
 }
 // A worker restart is tested by terminating it through CDP, then fetching the same URL.
 if(guest.browser.kind==='chrome'){
  const versions=await browser.send('ServiceWorker.enable',{},guest.session).then(async()=>{
   const info=await browser.send('Target.getTargetInfo',{targetId:guest.context});
   const targets=await browser.send('Target.getTargets');return targets.targetInfos.filter(t=>t.type==='service_worker'&&t.url.startsWith(app)&&t.browserContextId===info.targetInfo.browserContextId);
  });
  for(const worker of versions)await browser.send('Target.closeTarget',{targetId:worker.targetId});
  const restart=await guest.browser.evaluate(guest,`(async()=>{const r=await fetch(${JSON.stringify(src)},{headers:{Range:'bytes=0-1'}});return {status:r.status,bytes:(await r.arrayBuffer()).byteLength}})()`);
  assert.equal(restart.status,206);assert.equal(restart.bytes,2);report.checks.push('worker restart reconstructs capability from initiating tab');
 }
 // Brief signaling interruption preserves the native File but pauses the authority.
 await browser.evaluate(host,"__fileSockets.find(ws=>ws.url.includes('/room-socket/')&&ws.readyState===1).close()");
 await until(()=>guest.browser.evaluate(guest,"document.getElementById('share-transfer-status')?.textContent.includes('unavailable') || !document.getElementById('video-panel').hasAttribute('data-playing')"),'source departure pauses');
 await until(async()=> (await Promise.all(tabs.map(async tab => ({...await sample(tab), paused:await tab.browser.evaluate(tab,"!document.getElementById('video-panel').hasAttribute('data-playing')")})))).every(s=>s.ready&&s.available&&s.paused),'same page source restoration',30000);
 assert.ok(await guest.browser.evaluate(guest,"!document.getElementById('video-panel').hasAttribute('data-playing')"));
 report.checks.push('source reconnect retains File, restores delivery and stays paused');
 await browser.click(host,'video-play-pause');await until(async()=> (await Promise.all(tabs.map(sample))).every(s=>s.state===1),'explicit controller resume');
 if(process.env.LATE_JOIN==='1'){
  await browser.setInput(host,'video-seek','1');
  await until(async()=> (await Promise.all(tabs.map(sample))).every(s=>s.state===1&&s.position<5),'reset before late join');
  const leaving=tabs.at(-1);await leaving.browser.click(leaving,'leave-room');
  await until(()=>leaving.browser.evaluate(leaving,"location.pathname==='/'"),'leave releases a seat');
  const context=(await browser.send('Target.createBrowserContext')).browserContextId;contexts.push(context);
  const late=await browser.open(invite,'ReviewProjectWeb.Hologram.RoomPage',context);
  await late.browser.evaluate(late,synthetic);
  await until(()=>late.browser.evaluate(late,"document.getElementById('join-room-dialog')?.open"),'late guest admission');
  await late.browser.setInput(late,'guest-name','Late observer');await late.browser.click(late,'join-room-submit');
  tabs[tabs.length-1]=late;
  await until(async()=> (await sample(late)).ready,'late file receiver ready');
  if(await late.browser.evaluate(late,"!!document.getElementById('video-enable')"))await late.browser.click(late,'video-enable');
  await until(async()=>{const s=await sample(late);return s.state===1&&Math.abs(s.position-s.target)<=.5},'late guest catches the current timeline',5000);
  report.checks.push('late guest receives file with devices off and catches the current timeline');
 }
 const oldSource=(await sample(host)).sourceId;
 await browser.click(host,'share-video');await until(()=>browser.evaluate(host,"document.getElementById('share-video-dialog')?.open"),'replacement dialog');
 await choose(host,file);
 await until(async()=>{const rows=await Promise.all(tabs.map(sample));return rows.every(s=>s.sourceId!==oldSource&&s.ready&&s.available&&s.state===2&&s.position<.5)},'replacement starts paused at zero',20000);
 report.checks.push('replacement releases old source and starts paused at zero');
 await browser.send('Page.reload',{},host.session);
 await until(()=>browser.evaluate(host,"document.getElementById('video-panel')?.dataset.connected==='true' && globalThis.ReviewFileShare?.diagnostics.available===false"),'reloaded supplier cannot restore File',20000);
 assert.equal(await browser.evaluate(host,'ReviewFileShare.diagnostics.hasFile'),false);
 report.checks.push('supplier reload loses File handle and leaves shared playback paused');
 assert.ok(!browser.errors.length,JSON.stringify(browser.errors));
 assert.ok(!firefox?.errors.length,JSON.stringify(firefox?.errors));
 report.result='pass';
} catch(error){report.error=error.stack;report.browserErrors=browser.errors;report.pages=await Promise.all(browser.tabs.map(tab=>browser.evaluate(tab,"({page:globalThis.Hologram?.mountedPage,body:document.body.innerText.slice(-1000),file:globalThis.ReviewFileShare?.diagnostics})").catch(()=>null)));throw error;}
finally{
 await writeFile(process.env.FILE_SHARE_REPORT || '/tmp/direct-file-browser-report.json',JSON.stringify(report,null,2));
 await firefox?.close();for(const context of contexts)try{await browser.send('Target.disposeBrowserContext',{browserContextId:context})}catch{}
 await browser.close();
 console.log(JSON.stringify(report,null,2));
}
