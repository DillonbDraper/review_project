import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,createRoom,guest,devices,start,stop,download,reopen,verifyBookmarks,cleanup,
  clickRoom,room,evaluate,delay,output} from './harness.mjs';
import {command} from '../recording_spike/compose.mjs';

const browser=await connect(),report={date:new Date().toISOString(),browser:browser.version,result:'fail',cases:[]};
let host,guests=[];
try{
  const fixture=await createRoom(browser);host=fixture.host;guests=[await guest(browser,fixture.invitation,1)];await devices(host,guests);
  assert((await room(host,'ReviewPlaybackNative.read()')).duration>90,'Use the long original fixture so the hidden test does not reach its natural end');
  for(const silent of [false,true]){
    if(silent){
      await clickRoom(host,'conference-microphone');await browser.click(guests[0],'conference-microphone');
      await room(host,"document.querySelector('#video-player-host video').muted=true");
    }
    await start(host,guests);
    if((await room(host,'ReviewPlaybackNative.read()')).state===2)await clickRoom(host,'video-play-pause');
    await delay(1200);
    const before=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames})');
    const blocker=browser.kind==='firefox'?(await browser.send('browsingContext.create',{type:'tab'})).context:
      (await browser.send('Target.createTarget',{url:'about:blank'})).targetId;
    if(browser.kind==='firefox')await browser.send('browsingContext.activate',{context:blocker});
    else await browser.send('Target.activateTarget',{targetId:blocker});
    // Long enough to outlast the 30-second recent-audio grace period.
    const hiddenSeconds=silent?42:12;
    const checkpoint=async label=>evaluate(host,`LocalRecordingLab.recorder.bookmark('probe',${JSON.stringify(label)})`);
    await delay(3000);await checkpoint(silent?'Silent hidden early':'Audible hidden early');
    await delay((hiddenSeconds-6)*1000);
    await checkpoint(silent?'Silent hidden late':'Audible hidden late');await delay(3000);
    const during=await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames,visibility:document.visibilityState})');
    assert.equal(during.visibility,'hidden');
    await browser.activate(host);
    if(browser.kind==='firefox')await browser.send('browsingContext.close',{context:blocker});
    else await browser.send('Target.closeTarget',{targetId:blocker});
    await delay(800);const manifest=await stop(host),saved=await download(host),fresh=await reopen(browser,saved);
    const checks=await verifyBookmarks(fresh);
    const entry={name:silent?'hidden with source muted and microphones off':'hidden with mixed audio',result:'pending',
      before,during,manifest,bookmark_checks:checks,video:saved.video,
      hidden_paint_fps:(during.frames-before.frames)/((during.at-before.at)/1000)};
    report.cases.push(entry);
    const probes=checks.filter(c=>manifest.bookmarks.some(b=>b.id===''+c.id.replace('local-bookmark-','')&&b.kind==='probe'));
    assert.equal(probes.length,2);
    for(const c of probes){
      assert(Math.abs(c.clock_error_ms)<150,JSON.stringify(c));
      assert(c.camera_markers_ms.slice(0,2).every(ms=>Math.abs(ms-c.encoded_recording_ms)<1000),'Frozen camera: '+JSON.stringify(c));
      const mark=manifest.bookmarks.find(b=>'local-bookmark-'+b.id===c.id);
      assert(Math.abs(c.source_seconds-mark.source_seconds)<.5,'Stale source: '+JSON.stringify(c));
    }
    assert(probes[1].encoded_recording_ms-probes[0].encoded_recording_ms>(hiddenSeconds-8)*1000);
    assert(probes[0].source_seconds!==probes[1].source_seconds,'Source froze while hidden');
    assert((during.frames-before.frames)/((during.at-before.at)/1000)>25,'Hidden compositor fell below 25 fps');
    const decoded=await command('ffmpeg',['-v','error','-i',saved.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-']);assert.equal(decoded.stderr.trim(),'');
    entry.result='pass';entry.decode=decoded.stderr;
    console.log('Background case passed:',silent?'silent':'audible');
  }
  report.result='pass';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(output,'background.json'),JSON.stringify(report,null,2));await cleanup(browser,host,guests);}
console.log('Background:',report.result);
