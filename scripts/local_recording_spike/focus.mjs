// Headed Chrome on an isolated display. Capture actual visibility/focus rather
// than assuming a protocol activation had the intended window-system effect.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,createRoom,guest,devices,start,stop,download,reopen,verifyBookmarks,cleanup,
  clickRoom,room,evaluate,delay,output} from './harness.mjs';
import {command} from '../recording_spike/compose.mjs';

const browser=await connect(),report={date:new Date().toISOString(),browser:browser.version,
  scope:'Headed Chrome on private Xvfb; default background policies; synthetic media; tab switches and focus loss',result:'fail',phases:[]};
let host,guests=[];
const count=Number(process.env.FOCUS_PARTICIPANTS||2),silentSeconds=Number(process.env.FOCUS_SILENT_SECONDS||44);
assert([1,2].includes(count)&&silentSeconds>=44);report.participants=count;
async function state(){return evaluate(host,`({visibility:document.visibilityState,focused:document.hasFocus(),
  at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames})`);}
async function phase(name,seconds,prepare,check){
  await prepare();const entry={name,samples:[await state()]};report.phases.push(entry);
  await evaluate(host,`LocalRecordingLab.recorder.bookmark('probe',${JSON.stringify(name+' begins')})`);
  for(let i=0;i<seconds/2;i++){await delay(2000);entry.samples.push(await state());}
  await evaluate(host,`LocalRecordingLab.recorder.bookmark('probe',${JSON.stringify(name+' ends')})`);
  const first=entry.samples[0],last=entry.samples.at(-1);
  entry.paint_fps=(last.frames-first.frames)/((last.at-first.at)/1000);
  assert(entry.paint_fps>25,'Compositor fell below 25 fps: '+name);
  assert(entry.samples.every(check),'Visibility/focus did not match the test: '+JSON.stringify(entry));
  entry.result='pass';console.log('PASS',name,entry.paint_fps.toFixed(2),'fps');
}
try{
  const fixture=await createRoom(browser);host=fixture.host;if(count===2)guests=[await guest(browser,fixture.invitation,1)];
  await devices(host,guests);await start(host,guests);await clickRoom(host,'video-play-pause');
  await phase('foreground',8,()=>browser.activate(host),s=>s.visibility==='visible'&&s.focused);
  const hostWindow=await browser.send('Browser.getWindowForTarget',{targetId:host.context});
  report.host_window=hostWindow;
  const tab=(await browser.send('Target.createTarget',{url:'about:blank'})).targetId;
  const tabWindow=await browser.send('Browser.getWindowForTarget',{targetId:tab});
  assert.equal(tabWindow.windowId,hostWindow.windowId,'Tab switch must use the same browser window');
  await phase('another tab selected',14,()=>browser.send('Target.activateTarget',{targetId:tab}),s=>s.visibility==='hidden'&&!s.focused);
  await browser.send('Target.closeTarget',{targetId:tab});await browser.activate(host);
  const other=(await browser.send('Target.createTarget',{url:'about:blank',newWindow:true})).targetId;
  const otherWindow=await browser.send('Browser.getWindowForTarget',{targetId:other});
  assert.notEqual(otherWindow.windowId,hostWindow.windowId,'Focus test must use a different window');
  report.other_window=otherWindow;
  await phase('another window focused',14,()=>browser.send('Target.activateTarget',{targetId:other}),s=>!s.focused);
  await browser.send('Target.closeTarget',{targetId:other});await browser.activate(host);
  await clickRoom(host,'conference-microphone');for(const g of guests)await browser.click(g,'conference-microphone');
  await room(host,"(()=>{const s=ReviewPlaybackNative.read();ReviewPlaybackNative.command(s.generation,'mute',true);})()");
  const silentTab=(await browser.send('Target.createTarget',{url:'about:blank'})).targetId;
  await phase('silent hidden beyond recent-audio grace period',silentSeconds,
    ()=>browser.send('Target.activateTarget',{targetId:silentTab}),s=>s.visibility==='hidden'&&!s.focused);
  await browser.send('Target.closeTarget',{targetId:silentTab});await browser.activate(host);
  await phase('foreground restored',8,()=>browser.activate(host),s=>s.visibility==='visible'&&s.focused);
  report.manifest=await stop(host);assert.equal(report.manifest.export.remux.library,'mediabunny@1.66.5');
  report.download=await download(host);report.bookmark_checks=await verifyBookmarks(await reopen(browser,report.download));
  const probes=report.bookmark_checks.filter(c=>report.manifest.bookmarks.some(b=>'local-bookmark-'+b.id===c.id&&b.kind==='probe'));
  assert.equal(probes.length,report.phases.length*2);
  for(const c of probes){
    assert(Math.abs(c.encoded_recording_ms-c.event_ms)<150,'Bookmark frame missed its event');
    assert(c.camera_markers_ms.slice(0,count).every(ms=>Math.abs(ms-c.encoded_recording_ms)<1000),'Stale recorded camera');
    const bookmark=report.manifest.bookmarks.find(b=>'local-bookmark-'+b.id===c.id);
    assert(Math.abs(c.source_seconds-bookmark.source_seconds)<.5,'Stale recorded source');
  }
  report.decoder=(await command('ffmpeg',['-v','error','-i',report.download.video,'-fps_mode:v','passthrough',
    '-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(report.decoder.trim(),'');
  report.result='pass';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(output,'focus.json'),JSON.stringify(report,null,2));await cleanup(browser,host,guests);}
console.log('Headed focus:',report.result);
