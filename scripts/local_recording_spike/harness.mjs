// Automation only. The recorder/exporter itself needs none of CDP, Node or FFmpeg.
import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,rename,access} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {SpikeBrowser,until} from '../lib/spike_browser.mjs';
import {installRecordingFixture} from '../recording_spike/browser_fixture.mjs';
import {installBackgroundDevices} from './background-fixture.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
export {until,delay};
export const app=process.env.LOCAL_RECORDING_APP||'http://localhost:4494';
export const output=resolve(process.env.LOCAL_RECORDING_OUTPUT||'tmp/local-recording-spike/run-20261128');
export async function connect(){
  process.env.CHROME_DEBUG_URL||='http://127.0.0.1:9254';
  process.env.FIREFOX_DEBUG_URL||='ws://127.0.0.1:9255/session';
  const browser=await SpikeBrowser.connect(process.env.RECORDING_BROWSER||'chrome');
  if(browser.kind==='firefox')await browser.send('session.unsubscribe',{events:['log.entryAdded']});
  if(browser.kind==='firefox'&&process.env.FIREFOX_NATIVE_FOCUS==='1'){
    const activate=browser.activate.bind(browser);
    browser.activate=async tab=>{
      await promisify(execFile)('/nix/store/0zsblbgpf76s35jqrd41ncs8k7vs0cdy-python3-3.14.8-env/bin/python3',
        ['scripts/local_recording_spike/x11-input.py',':103','focus-firefox']);
      // On the minimal private desktop Gecko can wait indefinitely for a
      // redundant activate. Native focus plus an already selected visible tab
      // is sufficient; actual tab changes still use the browser protocol.
      if(!await browser.evaluate(tab,'document.hidden'))return;
      await activate(tab);
    };
  }
  if(process.env.GUEST_CHROME_DEBUG_URL){
    const previous=process.env.CHROME_DEBUG_URL;process.env.CHROME_DEBUG_URL=process.env.GUEST_CHROME_DEBUG_URL;
    try{browser.guestBrowser=await SpikeBrowser.connect('chrome');}finally{process.env.CHROME_DEBUG_URL=previous;}
  }
  return browser;
}
export const evaluate=(tab,code)=>tab.browser.evaluate(tab,code);
export const room=(tab,code)=>evaluate(tab,`document.getElementById('workspace').contentWindow.eval(${JSON.stringify(code)})`);
export async function clickRoom(tab,id){
  await tab.browser.activate(tab);
  await until(()=>room(tab,`(()=>{const e=document.getElementById(${JSON.stringify(id)});return e&&!e.disabled;})()`),'room control '+id);
  const box=await evaluate(tab,`(async()=>{
    const f=document.getElementById('workspace'),e=f.contentDocument.getElementById(${JSON.stringify(id)});
    e.scrollIntoView({block:'center',behavior:'instant'});f.scrollIntoView({block:'start',behavior:'instant'});
    const a=f.getBoundingClientRect(),b=e.getBoundingClientRect();window.scrollBy(0,a.top+b.top+b.height/2-innerHeight/2);
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const fr=f.getBoundingClientRect(),r=e.getBoundingClientRect();return {x:Math.round(fr.x+r.x+r.width/2),y:Math.round(fr.y+r.y+r.height/2)};
  })()`);
  if(tab.browser.kind==='firefox')await tab.browser.send('input.performActions',{context:tab.context,actions:[{type:'pointer',id:'mouse',parameters:{pointerType:'mouse'},actions:[
    {type:'pointerMove',...box,duration:0},{type:'pointerDown',button:0},{type:'pointerUp',button:0}]}]});
  else{
    await tab.browser.send('Input.dispatchMouseEvent',{type:'mouseMoved',...box},tab.session);
    await tab.browser.send('Input.dispatchMouseEvent',{type:'mousePressed',...box,button:'left',clickCount:1},tab.session);
    await tab.browser.send('Input.dispatchMouseEvent',{type:'mouseReleased',...box,button:'left',clickCount:1},tab.session);
  }
}
export const fillRoom=(tab,id,value)=>room(tab,`(()=>{const el=document.getElementById(${JSON.stringify(id)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
export async function page(browser,{lab=false,context,url,persistent=false}={}){
  const preload=`globalThis.__labNativeGUM=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);(${installRecordingFixture.toString()})();(${installBackgroundDevices.toString()})();globalThis.__labErrors=[];addEventListener('error',e=>__labErrors.push(String(e.message)));addEventListener('unhandledrejection',e=>__labErrors.push(String(e.reason)));`;
  if(browser.kind==='firefox'){
    const {userContext}=await browser.send('browser.createUserContext');
    const {context:contextId}=await browser.send('browsingContext.create',{type:'tab',userContext});
    const tab={context:contextId,browser,browserContextId:userContext};browser.tabs.push(tab);
    await browser.activate(tab);
    if(process.env.FIREFOX_NATIVE_WINDOW!=='1')await browser.send('browsingContext.setViewport',{context:contextId,viewport:{width:1500,height:1100}});
    await browser.send('script.addPreloadScript',{functionDeclaration:`()=>{${preload}}`,contexts:[contextId]});
    await browser.send('browsingContext.navigate',{context:contextId,url:url||app+(lab?'/__local_recording/':'/'),wait:'complete'});
    await until(()=>evaluate(tab,lab?'!!globalThis.LocalRecordingLab':"document.getElementById('room-panel')?.dataset.ready==='true'"),'Firefox lab / workspace ready');
    return tab;
  }
  if(!persistent)context||=(await browser.send('Target.createBrowserContext',{disposeOnDetach:true})).browserContextId;
  const {targetId}=await browser.send('Target.createTarget',{url:'about:blank',...(context?{browserContextId:context}:{})});
  const {sessionId}=await browser.send('Target.attachToTarget',{targetId,flatten:true});
  const tab={context:targetId,session:sessionId,browser,browserContextId:context};browser.tabs.push(tab);
  await browser.send('Page.enable',{},sessionId);await browser.send('Network.enable',{},sessionId);
  await browser.send('Emulation.setDeviceMetricsOverride',{width:1500,height:1100,deviceScaleFactor:1,mobile:false},sessionId);
  await browser.send('Page.addScriptToEvaluateOnNewDocument',{source:preload},sessionId);
  await browser.send('Page.navigate',{url:url||app+(lab?'/__local_recording/':'/')},sessionId);
  await until(()=>evaluate(tab,lab?'!!globalThis.LocalRecordingLab':"document.getElementById('room-panel')?.dataset.ready==='true'"),'lab / workspace ready');
  return tab;
}
export async function setFiles(tab,id,files,insideRoom=false){
  files=files.map(file=>resolve(file));
  await Promise.all(files.map(file=>access(file)));
  const browser=tab.browser;
  if(browser.kind==='firefox'){
    const context=insideRoom?(await browser.send('browsingContext.getTree',{root:tab.context,maxDepth:1})).contexts[0].children.find(c=>c.url.startsWith(app+'/')).context:tab.context;
    const {result}=await browser.send('script.evaluate',{expression:`document.getElementById(${JSON.stringify(id)})`,target:{context},awaitPromise:false});
    await browser.send('input.setFiles',{context,element:{sharedId:result.sharedId},files});return;
  }
  const expression=(insideRoom?"document.getElementById('workspace').contentDocument":'document')+`.getElementById(${JSON.stringify(id)})`;
  const {result}=await browser.send('Runtime.evaluate',{expression,returnByValue:false},tab.session);
  await browser.send('DOM.setFileInputFiles',{objectId:result.objectId,files},tab.session);
}
export async function createRoom(browser){
  const host=await page(browser,{lab:true,persistent:process.env.PERSISTENT_HOST==='1'});
  await until(()=>room(host,"document.getElementById('room-panel')?.dataset.ready==='true'"),'embedded workspace ready');
  console.log('Workspace ready');
  if(!await room(host,"!!document.getElementById('account-email')")){
    const fixture=await fetch(app+'/__local_recording/fixture.json').then(r=>r.json());
    await evaluate(host,`document.getElementById('workspace').src=${JSON.stringify(app+'/users/log-in/'+fixture.login_token)}`);
    await until(()=>room(host,"document.querySelector('#confirmation_form button,#login_form button')&&globalThis.liveSocket?.isConnected()"),'fixture login');
    await room(host,"document.querySelector('#confirmation_form button,#login_form button').click()");
  }
  await until(()=>room(host,"document.getElementById('account-email')&&document.getElementById('room-panel')?.dataset.ready==='true'"),'authenticated workspace');
  console.log('Host authenticated');
  await clickRoom(host,'open-create-room');await until(()=>room(host,"document.getElementById('create-room-dialog')?.open"),'create room modal');
  await fillRoom(host,'room-title','Local recording research');await fillRoom(host,'host-name','Host');
  await clickRoom(host,'create-room-submit');
  try{await until(()=>room(host,"!!document.getElementById('invitation-link')?.value&&document.getElementById('chat-panel')?.dataset.connected==='true'"),'created room invitation');}
  catch(error){const detail=await room(host,"({error:document.getElementById('create-room-error')?.textContent,room_error:document.getElementById('room-error')?.textContent,creating:document.getElementById('create-room-submit')?.disabled,dialog_open:document.getElementById('create-room-dialog')?.open,room_id:document.getElementById('room-panel')?.dataset.roomId,query_length:location.search.length,errors:__labErrors})");
    if(detail.room_id&&detail.errors.some(e=>e.includes('invalid action target'))){
      console.log('Fixture recovery: normal workspace reload after known Hologram navigation race');
      await evaluate(host,'LocalRecordingLab.testSetupRecovery="normal idle workspace reload after known Hologram navigation race"');await room(host,'location.reload()');
      await until(()=>room(host,"!!document.getElementById('invitation-link')?.value&&document.getElementById('chat-panel')?.dataset.connected==='true'"),'room restored after setup reload');
    }else throw Error(error.message+' '+JSON.stringify(detail));
  }
  const invitation=await room(host,"document.getElementById('invitation-link').value");
  if(await room(host,"document.getElementById('invitation-dialog')?.open"))await clickRoom(host,'close-invitation');
  console.log('Room created');
  await clickRoom(host,'share-video');
  await until(()=>room(host,"document.getElementById('share-video-dialog').open"),'file dialog');
  await room(host,"(()=>{const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){this.id='local-fixture-file';document.body.append(this);HTMLInputElement.prototype.click=original;}else original.call(this);};})()");
  await clickRoom(host,'choose-share');await until(()=>room(host,"!!document.getElementById('local-fixture-file')"),'file chooser');
  await setFiles(host,'local-fixture-file',[join(output,'fixture.mp4')],true);
  await until(()=>room(host,"ReviewPlaybackNative.read().ready&&ReviewPlaybackNative.read().video_id.startsWith('local_file:')"),'local source ready',60000);
  if(await room(host,"!!document.getElementById('video-enable')"))await clickRoom(host,'video-enable');
  console.log('Original source ready');
  return {host,invitation};
}
export async function guest(browser,invitation,index){
  browser=browser.guestBrowser||browser;
  const tab=await page(browser,{url:invitation});
  await until(()=>evaluate(tab,"document.getElementById('join-room-dialog')?.open"),'guest admission');
  await browser.setInput(tab,'guest-name','Guest '+index);await browser.click(tab,'join-room-submit');
  await until(()=>evaluate(tab,"document.getElementById('chat-panel')?.dataset.connected==='true'"),'guest connected');
  // The recorder consumes the host's source. Firefox guest delivery is reported
  // separately from its camera/audio recording capabilities in this experiment.
  if(browser.kind==='firefox'||process.env.RECORDING_SKIP_GUEST_SOURCE_READY==='1')return tab;
  await until(()=>evaluate(tab,"ReviewPlaybackNative.read().ready"),'guest source ready',60000);
  await until(()=>evaluate(tab,"!document.getElementById('video-enable')||!document.getElementById('video-enable').disabled"),'guest enable control ready');
  if(await evaluate(tab,"!!document.getElementById('video-enable')"))await browser.click(tab,'video-enable');
  return tab;
}
export async function devices(host,guests,{guestFrequencies=[],cameras=true}={}){
  await room(host,"__recordingFixture.frequency=440");
  if(cameras){
    await clickRoom(host,'conference-camera');
    await until(()=>room(host,"document.querySelector('.conference-tile[data-local=\"true\"]')?.dataset.video==='true'"),'host camera ready');
  }
  await clickRoom(host,'conference-microphone');
  for(const [i,g] of guests.entries()){
    await evaluate(g,`__recordingFixture.frequency=${guestFrequencies[i]??660+i*110}`);
    if(cameras){
      await g.browser.click(g,'conference-camera');
      await until(()=>evaluate(g,"document.querySelector('.conference-tile[data-local=\"true\"]')?.dataset.video==='true'"),'guest camera ready');
    }
    await g.browser.click(g,'conference-microphone');
  }
  await until(()=>room(host,`(async()=>{
    const peers=__recordingFixture.peers.filter(p=>p.connectionState==='connected');
    const stats=(await Promise.all(peers.map(p=>p.getStats()))).flatMap(s=>[...s.values()]);
    return stats.filter(s=>s.type==='inbound-rtp'&&s.kind==='video'&&s.framesDecoded>15).length===${cameras?guests.length:0}&&
      stats.filter(s=>s.type==='inbound-rtp'&&s.kind==='audio'&&s.bytesReceived>1000).length===${guests.length};
  })()`),'advancing participant RTP',60000);
  if(!cameras){
    assert.equal(await room(host,"document.querySelectorAll('.conference-tile[data-video=true]').length"),0);
    await evaluate(host,'LocalRecordingLab.testDeviceSetup={warmup_retries:0,cameras:false}');return;
  }
  let retries=0;
  while(true){
    await host.browser.activate(host);
    try{await until(()=>room(host,`document.querySelectorAll('.conference-tile[data-video="true"]').length===${guests.length+1}`),'all camera tiles display video',20000);break;}
    catch(error){
      const tiles=await room(host,"[...document.querySelectorAll('.conference-tile')].map(t=>({local:t.dataset.local,video:t.dataset.video,ready:t.querySelector('video')?.readyState}))");
      if(retries>=2)throw Error(error.message+' '+JSON.stringify(tiles));
      retries++;console.log('Camera setup retry',retries,JSON.stringify(tiles));
      // Normal camera controls recover occasional conference readiness races.
      // The recorder still requires every displayed tile before it may start.
      await clickRoom(host,'conference-camera');await clickRoom(host,'conference-camera');
      for(const g of guests){await g.browser.click(g,'conference-camera');await g.browser.click(g,'conference-camera');}
    }
  }
  await evaluate(host,`LocalRecordingLab.testDeviceSetup={warmup_retries:${retries}}`);
}
export async function start(host,guests,mime){
  await evaluate(host,`document.getElementById('recording-format').value=${mime?JSON.stringify(mime):'LocalRecordingLab.formats.find(f=>f.supported).mime'}`);
  await evaluate(host,"document.getElementById('record-error').textContent=''");
  await host.browser.click(host,'record-local');
  await until(()=>evaluate(host,"LocalRecordingLab.recorder.active||document.getElementById('record-error').textContent"),'recording starts');
  assert(await evaluate(host,'LocalRecordingLab.recorder.active'),await evaluate(host,"document.getElementById('record-error').textContent"));
  const absolute=await evaluate(host,'LocalRecordingLab.recorder.meta.origin_absolute_ms');
  await evaluate(host,'LocalRecordingLab.recorder.meta.test_device_setup=LocalRecordingLab.testDeviceSetup');
  await room(host,`__recordingFixture.offset=performance.timeOrigin;__recordingFixture.origin=${absolute}`);
  for(const g of guests)await evaluate(g,`(()=>{__recordingFixture.offset=performance.timeOrigin;__recordingFixture.origin=${absolute};})()`);
}
export async function stop(host){
  await host.browser.click(host,'stop-local');
  await until(()=>evaluate(host,'!!LocalRecordingLab.recorder.exported||!!LocalRecordingLab.recorder.error'),'local file finalized',60000);
  return evaluate(host,'LocalRecordingLab.recorder.meta');
}
export async function chat(host,guest,body){
  if(guest){await guest.browser.setInput(guest,'chat-draft',body);await guest.browser.click(guest,'send-message');}
  else{await fillRoom(host,'chat-draft',body);await clickRoom(host,'send-message');}
  await until(()=>evaluate(host,`LocalRecordingLab.recorder.meta.bookmarks.some(b=>b.label===${JSON.stringify(body)})`),'received message bookmark');
}
export async function download(host,{direct=false}={}){
  const folder=host.browser.kind==='firefox'&&process.env.FIREFOX_DOWNLOAD_DIR?resolve(process.env.FIREFOX_DOWNLOAD_DIR):join(output,'downloads');await mkdir(folder,{recursive:true});
  if(host.browser.kind!=='firefox')await host.browser.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:folder,browserContextId:host.browserContextId});
  const meta=await evaluate(host,'LocalRecordingLab.recorder.exported.manifest');
  const names=[meta.export.name,`review-${meta.id}.json`];
  for(const name of names)try{await rename(join(folder,name),join(folder,name+'.previous-'+Date.now()));}catch(error){if(error.code!=='ENOENT')throw error;}
  if(direct)await evaluate(host,"(()=>{document.getElementById('save-local').click();document.getElementById('save-bookmarks').click();})()");
  else{await host.browser.click(host,'save-local');await host.browser.click(host,'save-bookmarks');}
  await until(async()=>{const files=await readdir(folder);return names.every(name=>files.includes(name));},'native browser downloads',60000);
  return {meta,video:join(folder,names[0]),manifest:join(folder,names[1])};
}
export async function reopen(browser,saved){
  const tab=await page(browser,{lab:true});
  await setFiles(tab,'open-recording',[saved.video,saved.manifest]);
  await until(()=>evaluate(tab,"document.getElementById('local-preview').readyState>=2"),'fresh-context reopen');
  return tab;
}
export async function verifyBookmarks(tab){
  const ids=await evaluate(tab,"[...document.querySelectorAll('#local-bookmarks button:not(:disabled)')].map(b=>b.id)"),checks=[];
  assert(ids.length>0,'The exported recording lost every expected bookmark');
  for(const id of ids){
    await evaluate(tab,`(async()=>{const v=document.getElementById('local-preview'),target=Number(document.getElementById(${JSON.stringify(id)}).dataset.targetMs)/1000;
      if(Math.abs(v.currentTime-target)<.15)await new Promise(resolve=>{v.addEventListener('seeked',resolve,{once:true});v.currentTime=target>.5?target-.5:target+.5;});})()`);
    await evaluate(tab,`(()=>{const video=document.getElementById('local-preview'),button=document.getElementById(${JSON.stringify(id)}),target=Number(button.dataset.targetMs)/1000;
      window.__seekDone=false;let seeked=false,presented=false;
      const done=()=>{__seekDone=seeked&&presented;if(__seekDone)__seekCompleted=performance.now();};
      video.addEventListener('seeked',()=>{seeked=true;done();},{once:true});
      const frame=(_,meta)=>{if(Math.abs(meta.mediaTime-target)<.15){window.__seekMeta=meta;presented=true;done();}else video.requestVideoFrameCallback(frame);};video.requestVideoFrameCallback(frame);
    })()`);
    await tab.browser.click(tab,id);await until(()=>evaluate(tab,'window.__seekDone'),'presented local bookmark',45000);
    const item=await evaluate(tab,`(()=>{
      const video=document.getElementById('local-preview'),canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720;
      const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=false;ctx.drawImage(video,0,0,1280,720);const d=ctx.getImageData(0,0,1280,720).data;
      const decode=(x,y,cell)=>{let n=0;for(let bit=0;bit<20;bit++){const k=(y*1280+x+bit*cell)*4;if(d[k]+d[k+1]+d[k+2]>384)n+=2**bit;}return n;};
      const b=document.getElementById(${JSON.stringify(id)});return {id:b.id,event_ms:Number(b.dataset.recordingMs),target_ms:Number(b.dataset.targetMs),
        presented_ms:__seekMeta.mediaTime*1000,encoded_recording_ms:decode(5,710,10)*10,source_seconds:decode(12,12,24)/30,
        seek_latency_ms:__seekCompleted-LocalRecordingLab.lastSeekStarted,camera_markers_ms:[0,1,2,3,4].map(i=>decode(996,i*144+6,8)*10)};
    })()`);
    item.clock_error_ms=item.encoded_recording_ms-item.presented_ms;checks.push(item);
    assert(Math.abs(item.presented_ms-item.target_ms)<=150,JSON.stringify(item));
    assert(Math.abs(item.clock_error_ms)<=500,JSON.stringify(item));
  }
  return checks;
}
export async function cleanup(browser,host,guests){
  for(const g of guests)try{await g.browser.click(g,'leave-room');}catch{}
  if(host)try{if(await room(host,"!!document.getElementById('leave-room')"))await clickRoom(host,'leave-room');}catch{}
  await browser.close();
  await browser.guestBrowser?.close();
}
