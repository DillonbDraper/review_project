import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,createRoom,guest,devices,start,stop,chat,download,reopen,verifyBookmarks,cleanup,
  clickRoom,room,evaluate,until,delay,output} from './harness.mjs';
import {command} from '../recording_spike/compose.mjs';
const browser=await connect(),report={date:new Date().toISOString(),browser:browser.version,result:'running',checks:[]};
let host,guests=[];
const save=()=>writeFile(join(output,'behavior.json'),JSON.stringify(report,null,2));
async function tones(file,ms){
  const {stdout}=await command('ffmpeg',['-v','error','-ss',String(ms/1000+.25),'-i',file,'-t','0.6','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true});
  const samples=new Float32Array(stdout.buffer.slice(stdout.byteOffset,stdout.byteOffset+stdout.byteLength));
  const amplitudes={};for(const frequency of [220,440,660]){
    let real=0,imaginary=0;for(let i=0;i<samples.length;i++){const angle=2*Math.PI*frequency*i/48000;real+=samples[i]*Math.cos(angle);imaginary+=samples[i]*Math.sin(angle);}
    amplitudes[frequency]=2*Math.hypot(real,imaginary)/samples.length;
  }return amplitudes;
}
try{
  const fixture=await createRoom(browser);host=fixture.host;guests=[await guest(browser,fixture.invitation,1)];await devices(host,guests);
  await start(host,guests);await clickRoom(host,'video-play-pause');await chat(host,null,'Playing with mixed audio.');await delay(1800);
  await clickRoom(host,'video-play-pause');await chat(host,null,'Paused with participant audio.');await delay(1800);
  const manifest=await stop(host),saved=await download(host);
  const playing=manifest.bookmarks.find(b=>b.label.startsWith('Playing')),paused=manifest.bookmarks.find(b=>b.label.startsWith('Paused'));
  report.audio={playing:await tones(saved.video,playing.recording_ms),paused:await tones(saved.video,paused.recording_ms)};
  assert(report.audio.playing[220]>.003);assert(report.audio.paused[220]<.001);
  assert([report.audio.playing,report.audio.paused].every(a=>a[440]>.003&&a[660]>.003));
  report.checks.push('decoded native recording contains source plus both voices; source silence during pause');
  const fresh=await reopen(browser,saved);
  await browser.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0},fresh.session);
  report.offline_bookmarks=await verifyBookmarks(fresh);report.checks.push('downloaded recording and bookmarks reopen and seek after network is disabled');

  await start(host,guests);await clickRoom(host,'video-play-pause');await delay(1800);
  const before=await evaluate(host,'({frames:LocalRecordingLab.recorder.meta.stats.frames,time:LocalRecordingLab.recorder.elapsed()})');
  const {targetId}=await browser.send('Target.createTarget',{url:'about:blank',browserContextId:host.browserContextId});
  await browser.send('Target.activateTarget',{targetId});await delay(6500);
  const hidden=await evaluate(host,'document.visibilityState');
  const during=await evaluate(host,'({frames:LocalRecordingLab.recorder.meta.stats.frames,time:LocalRecordingLab.recorder.elapsed()})');
  await browser.send('Target.activateTarget',{targetId:host.context});await browser.send('Target.closeTarget',{targetId});await delay(1200);
  const background=await stop(host);
  report.background={visibility:hidden,frames_while_backgrounded:during.frames-before.frames,
    measured_interval_ms:during.time-before.time,manifest:background};
  if(hidden!=='hidden')report.background.limit='Headless tab switching did not hide the recorder; ordinary background behavior remains unverified';

  if(process.env.TEST_PAGE_FREEZE==='1'){
    await start(host,guests);await delay(1500);
    await browser.send('Page.setWebLifecycleState',{state:'frozen'},host.session);await delay(4500);
    await browser.send('Page.setWebLifecycleState',{state:'active'},host.session);await delay(1200);
    report.forced_freeze={manifest:await stop(host),scope:'CDP lifecycle freeze; not an ordinary tab-switch claim'};
  }
  report.result='pass';
}catch(error){report.result='fail';report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await save();await cleanup(browser,host,guests);}
console.log('Behavior:',report.result);
