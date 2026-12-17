import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,createRoom,guest,devices,start,stop,chat,download,reopen,verifyBookmarks,cleanup,
  clickRoom,room,evaluate,until,delay,output} from './harness.mjs';
import {probe,command} from '../recording_spike/compose.mjs';
const browser=await connect(),report={date:new Date().toISOString(),browser:browser.version,result:'running',cases:[]};
let host,guests=[];
const save=()=>writeFile(join(output,'cases.json'),JSON.stringify(report,null,2));
async function run(name,fn){
  const entry={name,result:'fail'};report.cases.push(entry);
  try{Object.assign(entry,await fn());entry.result='pass';console.log('PASS',name);}
  catch(error){entry.error=error.stack;console.error(name,error.message);}
  if(host)await evaluate(host,'(()=>{if(globalThis.LocalRecordingLab)delete LocalRecordingLab.store.failAfterBytes;})()');
  await save();
}
try{
  const fixture=await createRoom(browser);host=fixture.host;guests=[await guest(browser,fixture.invitation,1)];await devices(host,guests);
  const formats=await evaluate(host,'LocalRecordingLab.formats');report.formats=formats;
  for(const {mime,supported} of formats){
    if(!supported){report.cases.push({name:'format '+mime,result:'unsupported'});continue;}
    await run('format '+mime,async()=>{
      await start(host,guests,mime);await chat(host,null,'Format checkpoint '+mime);
      if((await room(host,'ReviewPlaybackNative.read()')).state===2)await clickRoom(host,'video-play-pause');
      await delay(3500);const manifest=await stop(host);assert.equal(manifest.status,'complete',manifest.error);
      const saved=await download(host),metadata=await probe(saved.video),fresh=await reopen(browser,saved);
      const packets=Number(JSON.parse((await command('ffprobe',['-v','error','-select_streams','v:0','-count_packets',
        '-show_entries','stream=nb_read_packets','-of','json',saved.video])).stdout).streams[0].nb_read_packets);
      assert(packets/(manifest.duration_ms/1000)>20,'Recording did not sustain 20 encoded fps: '+packets);
      const measured=await verifyBookmarks(fresh),duration=await evaluate(fresh,"document.getElementById('local-preview').duration");
      assert(Number.isFinite(duration));
      return {mime:manifest.mime,manifest,probe:metadata,video_packets:packets,reopened_duration:duration,bookmark_checks:measured};
    });
  }
  await run('slow first metadata write does not move recording zero',async()=>{
    await evaluate(host,`(()=>{const store=LocalRecordingLab.store;store.originalSave=store.save.bind(store);
      store.save=async meta=>{if(meta.status==='preparing')await new Promise(r=>setTimeout(r,900));return store.originalSave(meta);};})()`);
    await start(host,guests);await chat(host,null,'Timestamp after deliberately slow preparation.');await delay(1400);
    const manifest=await stop(host);await evaluate(host,'LocalRecordingLab.store.save=LocalRecordingLab.store.originalSave');
    const saved=await download(host),fresh=await reopen(browser,saved),measured=await verifyBookmarks(fresh);
    assert(measured.every(c=>Math.abs(c.clock_error_ms)<150));return {manifest,bookmark_checks:measured};
  });
  await run('quota failure stops visibly and preserves previously committed chunks',async()=>{
    await start(host,guests);await chat(host,null,'Before a simulated storage failure.');
    await until(()=>evaluate(host,'LocalRecordingLab.recorder.meta.chunks>=2'),'committed recording prefix',30000);
    await evaluate(host,'LocalRecordingLab.store.failAfterBytes=LocalRecordingLab.recorder.meta.bytes');
    await until(()=>evaluate(host,'!!LocalRecordingLab.recorder.error&&!LocalRecordingLab.recorder.active'),'storage failure surfaced');
    await until(()=>evaluate(host,'!!LocalRecordingLab.recorder.exported'),'committed-prefix recovery');
    const manifest=await evaluate(host,'LocalRecordingLab.recorder.meta');
    assert(manifest.error.includes('QuotaExceededError'));assert(manifest.export.interrupted);assert(manifest.chunks>0);
    await evaluate(host,'delete LocalRecordingLab.store.failAfterBytes');
    const saved=await download(host);return {manifest,probe:await probe(saved.video)};
  });
  await run('page reload recovers committed recording data without stopping cleanly',async()=>{
    await start(host,guests);await chat(host,null,'Committed message before recorder reload.');
    await until(()=>evaluate(host,'LocalRecordingLab.recorder.meta.chunks>=2'),'committed prefix before reload',30000);
    const id=await evaluate(host,'LocalRecordingLab.recorder.meta.id');
    await evaluate(host,'window.__beforeRecorderReload=true');
    if(browser.kind==='firefox')await browser.send('browsingContext.reload',{context:host.context,wait:'complete'});
    else await browser.send('Page.reload',{},host.session);
    await until(()=>evaluate(host,"!!globalThis.LocalRecordingLab&&!window.__beforeRecorderReload&&document.readyState==='complete'"),'reloaded recorder');
    const before=await evaluate(host,`LocalRecordingLab.store.get(${JSON.stringify(id)})`);
    assert.equal(before.status,'recording');assert(before.chunks>0);
    await evaluate(host,`document.getElementById('saved-recordings').value=${JSON.stringify(id)}`);
    await browser.click(host,'recover-local');
    await until(()=>evaluate(host,'!!LocalRecordingLab.recorder.exported'),'recovered export');
    const saved=await download(host),fresh=await reopen(browser,saved),measured=await verifyBookmarks(fresh);
    return {checkpoint_ms:before.saved_through_ms,manifest:saved.meta,probe:await probe(saved.video),bookmark_checks:measured};
  });
  report.result=report.cases.some(c=>c.result==='fail')?'partial':'pass';
}catch(error){report.result='fail';report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await save();await cleanup(browser,host,guests);}
console.log('Cases:',report.result);
