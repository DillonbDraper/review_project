import assert from 'node:assert/strict';
import {writeFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {connect,createRoom,guest,devices,start,stop,chat,download,reopen,verifyBookmarks,cleanup,
  clickRoom,fillRoom,room,evaluate,until,delay,output} from './harness.mjs';
import {probe,browserResources,command} from '../recording_spike/compose.mjs';
const seconds=Number(process.env.SOAK_SECONDS||1800),count=Number(process.env.SOAK_PARTICIPANTS||5);
assert(seconds>=10&&seconds<=3600&&count>=2&&count<=5);
const browser=await connect(),report={date:new Date().toISOString(),browser:browser.version,
  requested_seconds:seconds,participants:count,persistent_host:process.env.PERSISTENT_HOST==='1',
  background_exercise:process.env.SOAK_BACKGROUND==='1',implementation:'worker clock + manual canvas frames + Mediabunny encoded-packet WebM remux',result:'running',samples:[],events:[]};
report.continuous_source=process.env.SOAK_CONTINUOUS_SOURCE==='1';
const implementationFiles=['recorder.mjs','storage.mjs','mediabunny-remux.mjs','journal-source.mjs','frame-clock.mjs','background-fixture.mjs','harness.mjs','soak.mjs','package-lock.json','node_modules/mediabunny/dist/bundles/mediabunny.mjs'];
report.implementation_sha256=Object.fromEntries(await Promise.all(implementationFiles.map(async name=>[name,createHash('sha256').update(await readFile(new URL(name,import.meta.url))).digest('hex')])));
let host,guests=[],hiddenTarget=null,hidden=false,silent=false;
const save=()=>writeFile(join(output,'soak.json'),JSON.stringify(report,null,2));
async function focusRecorder(){
  if(hidden){
    hiddenTarget||=(await browser.send('Target.createTarget',{url:'about:blank'})).targetId;
    await browser.send('Target.activateTarget',{targetId:hiddenTarget});
  }else await browser.activate(host);
}
async function silence(value){
  const mic='conference-microphone';
  if((await room(host,`document.getElementById('${mic}').getAttribute('aria-pressed')`))===(value?'true':'false'))await clickRoom(host,mic);
  for(const g of guests)if((await evaluate(g,`document.getElementById('${mic}').getAttribute('aria-pressed')`))===(value?'true':'false'))await browser.click(g,mic);
  await room(host,`(()=>{const s=ReviewPlaybackNative.read();ReviewPlaybackNative.command(s.generation,'mute',${value});})()`);
  silent=value;
}
async function checkpoint(body){
  if(!hidden)return chat(host,null,body);
  await fillRoom(host,'chat-draft',body);await room(host,"document.getElementById('send-message').click()");
  await until(()=>evaluate(host,`LocalRecordingLab.recorder.meta.bookmarks.some(b=>b.label===${JSON.stringify(body)})`),'hidden chat bookmark');
}
try{
  const fixture=await createRoom(browser);host=fixture.host;
  for(let i=1;i<count;i++)guests.push(await guest(browser,fixture.invitation,i));
  await devices(host,guests);
  if(report.continuous_source)assert((await room(host,'ReviewPlaybackNative.read()')).duration>seconds+15,'Use a source longer than the recording');
  if(browser.kind!=='firefox')await browser.send('Performance.enable',{},host.session);
  report.before=browser.kind==='firefox'?null:await browserResources(browser);await start(host,guests);await clickRoom(host,'video-play-pause');
  await chat(host,null,'Soak recording begins.');const began=performance.now();let nextSample=0,nextChat=60,deviceToggled=false,replaced=false;
  console.log(`Recording ${count} participants for ${seconds} real seconds`);
  while((performance.now()-began)/1000<seconds){
    const elapsed=(performance.now()-began)/1000;
    if(report.background_exercise){
      const phase=elapsed/seconds,nextHidden=(phase>=.1&&phase<.4)||(phase>=.5&&phase<.8),nextSilent=phase>=.5&&phase<.8;
      if(nextSilent!==silent){await silence(nextSilent);report.events.push({at_seconds:elapsed,action:nextSilent?'all microphones off and source muted':'microphones and source audio restored'});}
      if(nextHidden!==hidden){hidden=nextHidden;report.events.push({at_seconds:elapsed,action:hidden?'recording tab hidden':'recording tab visible'});}
      await focusRecorder();
    }
    assert(await evaluate(host,'LocalRecordingLab.recorder.active'),await evaluate(host,"document.getElementById('record-error').textContent"));
    const sample=await room(host,'ReviewPlaybackNative.read()');
    if(!report.continuous_source&&sample.position>25)await room(host,"(()=>{const e=document.getElementById('video-seek');e.value=0;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()");
    if(sample.state===2){if(hidden)await room(host,"document.getElementById('video-play-pause').click()");else await clickRoom(host,'video-play-pause');}
    if(!deviceToggled&&elapsed>seconds/3){
      await guests[0].browser.click(guests[0],'conference-camera');await guests[0].browser.click(guests[0],'conference-microphone');
      await delay(1200);await guests[0].browser.click(guests[0],'conference-camera');await guests[0].browser.click(guests[0],'conference-microphone');
      report.events.push({at_seconds:elapsed,action:'guest camera/microphone off and on'});deviceToggled=true;await focusRecorder();
    }
    if(!replaced&&elapsed>seconds*2/3){
      const old=guests[0];await old.browser.click(old,'leave-room');
      if(browser.kind==='firefox')await browser.send('browsingContext.close',{context:old.context});
      else{await browser.send('Target.closeTarget',{targetId:old.context});await browser.send('Target.disposeBrowserContext',{browserContextId:old.browserContextId});}
      browser.tabs=browser.tabs.filter(t=>t!==old);
      guests[0]=await guest(browser,fixture.invitation,99);
      await evaluate(guests[0],'__recordingFixture.frequency=660');
      const absolute=await evaluate(host,'LocalRecordingLab.recorder.meta.origin_absolute_ms');
      await evaluate(guests[0],`(()=>{__recordingFixture.offset=performance.timeOrigin;__recordingFixture.origin=${absolute};})()`);
      await guests[0].browser.click(guests[0],'conference-camera');if(!silent)await guests[0].browser.click(guests[0],'conference-microphone');
      await until(()=>room(host,`document.querySelectorAll('.conference-tile[data-video="true"]').length===${count}`),'replacement camera displayed',20000);
      report.events.push({at_seconds:elapsed,action:'guest explicitly leaves and a fresh guest joins'});replaced=true;await focusRecorder();
      await checkpoint('Replacement camera ready.');
    }
    if(elapsed>=nextChat){await checkpoint(`Soak checkpoint ${Math.round(elapsed)} seconds.`);nextChat+=60;}
    if(elapsed>=nextSample){
      const {metrics}=browser.kind==='firefox'?{metrics:[]}:await browser.send('Performance.getMetrics',{},host.session);
      const metricsMap=Object.fromEntries(metrics.map(m=>[m.name,m.value]));
      report.samples.push({at_seconds:elapsed,renderer_task_seconds:metricsMap.TaskDuration,renderer_heap_bytes:metricsMap.JSHeapUsedSize,
        visibility:await evaluate(host,'document.visibilityState'),source_muted:await room(host,"document.querySelector('#video-player-host video').muted"),
        camera_tiles:await room(host,"[...document.querySelectorAll('.conference-tile')].map(t=>({video:t.dataset.video,ready:t.querySelector('video')?.readyState}))"),
        recorder:await evaluate(host,'({bytes:LocalRecordingLab.recorder.meta.bytes,pending:LocalRecordingLab.recorder.pending,stats:LocalRecordingLab.recorder.meta.stats})'),
        source:await room(host,"(()=>{const v=document.querySelector('#video-player-host video'),q=v?.getVideoPlaybackQuality?.();return q&&{totalVideoFrames:q.totalVideoFrames,droppedVideoFrames:q.droppedVideoFrames,currentTime:v.currentTime}})()"),
        rtc:await room(host,`(async()=>{const stats=(await Promise.all(__recordingFixture.peers.filter(p=>p.connectionState==='connected').map(p=>p.getStats()))).flatMap(s=>[...s.values()]);return stats.filter(s=>s.type==='inbound-rtp'&&s.kind==='video').map(s=>({framesDecoded:s.framesDecoded,framesDropped:s.framesDropped,bytesReceived:s.bytesReceived}));})()`)});
      await save();console.log(`Checkpoint ${Math.round(elapsed)} s · ${(report.samples.at(-1).recorder.bytes/1e6).toFixed(1)} MB`);nextSample+=15;
    }
    await delay(1500);
  }
  hidden=false;await focusRecorder();if(silent)await silence(false);
  await chat(host,null,'Soak recording ends.');report.manifest=await stop(host);assert.equal(report.manifest.status,'complete');
  report.after=browser.kind==='firefox'?null:await browserResources(browser);const saved=await download(host);report.download=saved;
  report.probe=await probe(saved.video);const fresh=await reopen(browser,saved);report.bookmark_checks=await verifyBookmarks(fresh);
  assert(report.bookmark_checks.length>=Math.floor(seconds/60),'Missing minute checkpoints');
  report.reopened_duration=await evaluate(fresh,"document.getElementById('local-preview').duration");
  for(const c of report.bookmark_checks)assert(c.camera_markers_ms.slice(0,count).every(ms=>Math.abs(ms-c.encoded_recording_ms)<1500),'Stale camera in exported bookmark: '+JSON.stringify(c));
  for(const c of report.bookmark_checks){const mark=report.manifest.bookmarks.find(b=>'local-bookmark-'+b.id===c.id);
    assert(Math.abs(c.source_seconds-mark.source_seconds)<.5,'Stale source in exported bookmark: '+JSON.stringify(c));}
  if(report.continuous_source)for(const c of report.bookmark_checks)assert(Math.abs(c.source_seconds-c.encoded_recording_ms/1000)<2,'Continuous source stopped progressing: '+JSON.stringify(c));
  for(const c of report.bookmark_checks)assert(Math.abs(c.encoded_recording_ms-c.event_ms)<150,'Bookmark missed its recorded event frame: '+JSON.stringify(c));
  if(report.background_exercise){
    for(const [start,end,muted] of [[.12,.38,false],[.52,.78,true]]){
      const samples=report.samples.filter(s=>s.at_seconds/seconds>=start&&s.at_seconds/seconds<=end);
      assert(samples.length>0&&samples.every(s=>s.visibility==='hidden'&&s.source_muted===muted),'Background phase did not remain hidden with the required audio state');
    }
  }
  report.decode=(await command('ffmpeg',['-v','error','-i',saved.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(report.decode.trim(),'');
  report.video_packets=JSON.parse((await command('ffprobe',['-v','error','-select_streams','v:0','-count_packets','-show_entries','stream=nb_read_packets','-of','json',saved.video])).stdout).streams[0].nb_read_packets;
  assert(report.reopened_duration>=seconds);
  report.implementation_unchanged=(await Promise.all(implementationFiles.map(async name=>createHash('sha256').update(await readFile(new URL(name,import.meta.url))).digest('hex')===report.implementation_sha256[name]))).every(Boolean);
  assert(report.implementation_unchanged,'Implementation changed during the recording');
  assert.equal(report.manifest.export.remux.library,'mediabunny@1.66.5');report.result='pass';
}catch(error){report.result='fail';report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await save();await cleanup(browser,host,guests);}
console.log('Soak:',report.result);
