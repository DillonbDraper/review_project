import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,createRoom,guest,devices,start,download,cleanup,clickRoom,evaluate,delay,output} from './harness.mjs';
import {command} from '../recording_spike/compose.mjs';
const browser=await connect(),report={date:new Date().toISOString(),browser:browser.version,result:'fail',
  scope:'Deliberate CDP lifecycle freeze of the dedicated synthetic recorder; suspension is distinct from an ordinary hidden tab'};
let host,guests=[],freeze;
try{
  const fixture=await createRoom(browser);host=fixture.host;guests=[await guest(browser,fixture.invitation,1)];await devices(host,guests);
  await start(host,guests);await clickRoom(host,'video-play-pause');await delay(1500);
  report.before=await evaluate(host,'({elapsed:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames})');
  // Resume from the independent automation process even if freeze delays its ACK.
  freeze=browser.send('Page.setWebLifecycleState',{state:'frozen'},host.session);freeze.catch(()=>{});
  await delay(5000);
  const active=browser.send('Page.setWebLifecycleState',{state:'active'},host.session);
  await Promise.all([freeze,active]);await delay(1200);
  report.after=await evaluate(host,'({elapsed:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames})');
  // A forced lifecycle transition can leave visual rAF callbacks suspended even
  // after protocol resume. Do not use rAF-dependent pointer positioning here.
  report.manifest=await evaluate(host,"LocalRecordingLab.recorder.stop('forced-suspension-test')");
  const saved=await download(host,{direct:true});
  const packets=JSON.parse((await command('ffprobe',['-v','error','-select_streams','v:0','-show_packets','-show_entries','packet=pts_time','-of','json',saved.video])).stdout).packets.map(p=>Number(p.pts_time));
  report.largest_encoded_video_gap_ms=Math.max(...packets.slice(1).map((v,i)=>(v-packets[i])*1000));
  report.decoder=(await command('ffmpeg',['-v','error','-i',saved.video,'-f','null','-'])).stderr;
  assert.equal(report.decoder.trim(),'');report.result=report.largest_encoded_video_gap_ms>1000?'observed-suspension-gap':'capture-continued';
  report.meaning='A worker clock is not a guarantee against browser/OS suspension. A decodable container can still contain a real capture gap.';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{
  if(host)try{await browser.send('Page.setWebLifecycleState',{state:'active'},host.session);}catch{}
  await writeFile(join(output,'freeze.json'),JSON.stringify(report,null,2));await browser.close();
}
console.log('Forced freeze:',report.result);
