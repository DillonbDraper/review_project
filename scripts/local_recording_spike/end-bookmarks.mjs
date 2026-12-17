// Deterministically put real bookmarks after the last requested canvas frame,
// then exercise normal Stop and recovery of a shorter committed prefix.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,createRoom,devices,start,download,reopen,verifyBookmarks,cleanup,
  clickRoom,evaluate,until,delay,output} from './harness.mjs';
const browser=await connect(),report={date:new Date().toISOString(),browser:browser.version,result:'fail'};
let host;
try{
  ({host}=await createRoom(browser));await devices(host,[]);await start(host,[]);await clickRoom(host,'video-play-pause');
  await delay(700);await evaluate(host,"LocalRecordingLab.recorder.bookmark('probe','Early available frame')");
  await until(()=>evaluate(host,'LocalRecordingLab.recorder.meta.chunks>=3'),'three committed chunks');
  const before=await evaluate(host,`(async()=>{
    const r=LocalRecordingLab.recorder;r.stopClock();await new Promise(resolve=>setTimeout(resolve,60));
    r.bookmark('probe','Last-moment event one');r.bookmark('probe','Last-moment event two');
    const bookmarks=structuredClone(r.meta.bookmarks);await r.stop();return bookmarks;
  })()`);
  const normal=await evaluate(host,'LocalRecordingLab.recorder.meta');assert.equal(normal.status,'complete',normal.error);
  assert.equal(normal.export.remux.library_patch,'review-opus-metadata-v1');
  for(const b of before){const other=normal.bookmarks.find(o=>o.id===b.id);assert(other);assert.equal(other.recording_ms,b.recording_ms);}
  const tails=normal.bookmarks.filter(b=>b.label.startsWith('Last-moment'));assert.equal(tails.length,2);
  assert(tails.every(b=>b.seek_status==='clamped_to_end'&&b.seek_ms!==null&&b.seek_ms<normal.duration_ms));
  report.normal={manifest:normal,download:await download(host)};
  const fresh=await reopen(browser,report.normal.download);report.normal.checks=await verifyBookmarks(fresh);
  for(const mark of tails){const c=report.normal.checks.find(c=>c.id==='local-bookmark-'+mark.id);assert(c);
    assert(Math.abs(c.presented_ms-normal.export.remux.last_video_ms)<2,'Tail bookmark did not present the last frame');}
  report.normal.preview_duration=await evaluate(fresh,"document.getElementById('local-preview').duration");
  assert(report.normal.preview_duration*1000>normal.export.remux.last_video_ms,'Final frame has no display duration');

  const recovered=await evaluate(host,`(async()=>{
    const {LocalStore}=await import('/__local_recording/storage.mjs'),store=LocalRecordingLab.store;
    const original=await store.get(${JSON.stringify(normal.id)}),id=crypto.randomUUID(),count=original.chunks-1;
    if(count<1)throw Error('Insufficient committed chunks');
    const view={get:async()=>({...original,id,chunks:count,status:'recording',export:undefined}),
      chunk:async(_,index)=>index<count?store.chunk(original.id,index):undefined,save:async()=>{}};
    const exported=await LocalStore.prototype.finalize.call(view,id,{interrupted:true});
    LocalRecordingLab.recorder.exported=exported;LocalRecordingLab.recorder.meta=exported.manifest;LocalRecordingLab.recorder.onChange();
    return exported.manifest;
  })()`);
  assert.equal(recovered.bookmarks.length,normal.bookmarks.length);
  for(const mark of tails){const b=recovered.bookmarks.find(b=>b.id===mark.id);assert.equal(b.recording_ms,mark.recording_ms);
    assert.equal(b.seek_status,'unavailable');assert.equal(b.seek_ms,null);assert.equal(b.seek_unavailable_reason,'media_not_recovered');}
  report.recovery={manifest:recovered,download:await download(host)};
  const prefix=await reopen(browser,report.recovery.download);report.recovery.checks=await verifyBookmarks(prefix);
  report.recovery.unavailable=await evaluate(prefix,"[...document.querySelectorAll('#local-bookmarks button:disabled')].map(b=>({id:b.id,time:Number(b.dataset.recordingMs),message:b.parentElement.textContent}))");
  for(const mark of tails){const row=report.recovery.unavailable.find(b=>b.id==='local-bookmark-'+mark.id);assert(row);assert(row.message.includes('Recording position unavailable'));}
  report.result='pass';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(output,'end-bookmarks.json'),JSON.stringify(report,null,2));await cleanup(browser,host,[]);}
console.log('End bookmarks:',report.result);
