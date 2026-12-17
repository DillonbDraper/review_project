// Simulated damaged prefixes around a real adapter handoff. Original journal
// is untouched; actual process termination is a separately labelled test.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,page,evaluate,download,reopen,verifyBookmarks,output} from './harness.mjs';
import {command} from '../recording_spike/compose.mjs';
const input=process.env.SOURCE_REPORT,r=JSON.parse(await readFile(input,'utf8')),b=await connect();
const out={date:new Date().toISOString(),result:'fail',scope:'Simulated truncation before/after an exported source handoff; original journal retained, not an actual process crash',cases:[]};
try{
 const host=await page(b,{lab:true,persistent:true});
 // Each strict chunk commit atomically stores the contemporaneous manifest.
 // Scan real chunk bytes into growing remuxable prefixes, then report measured
 // playable durations instead of treating chunk delivery counts as media time.
 for(const count of [Math.max(2,Math.floor(r.manifest.chunks*.35)),Math.max(3,Math.floor(r.manifest.chunks*.65))]){
  const item=await evaluate(host,`(async()=>{
   const {LocalStore}=await import('/__local_recording/storage.mjs'),store=LocalRecordingLab.store,original=await store.get(${JSON.stringify(r.manifest.id)}),count=${count};
   const id=crypto.randomUUID(),view={get:async()=>({...original,id,chunks:count,status:'recording',export:undefined}),
    chunk:async(_,i)=>{const blob=await store.chunk(original.id,i);return i===count-1?blob.slice(0,Math.max(1,blob.size-137)):blob;},save:async()=>{}};
   const exported=await LocalStore.prototype.finalize.call(view,id,{interrupted:true});LocalRecordingLab.recorder.exported=exported;LocalRecordingLab.recorder.meta=exported.manifest;LocalRecordingLab.recorder.onChange();return {chunks:count,manifest:exported.manifest};
  })()`);
  item.download=await download(host);item.bookmark_checks=await verifyBookmarks(await reopen(b,item.download));
  item.decoder=(await command('ffmpeg',['-v','error','-i',item.download.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(item.decoder.trim(),'');
  const available=item.manifest.bookmarks.filter(m=>m.seek_status!=='unavailable'),lost=item.manifest.bookmarks.filter(m=>m.seek_status==='unavailable');assert(available.length&&lost.length);
  assert(lost.every(m=>m.seek_unavailable_reason==='media_not_recovered'));
  for(const mark of item.manifest.bookmarks){const before=r.manifest.bookmarks.find(m=>m.id===mark.id);assert.equal(mark.source_visit_id,before.source_visit_id);assert.equal(mark.recording_ms,before.recording_ms);assert.equal(mark.source_id,before.source_id);}
  item.available_bookmarks=available.length;item.unavailable_bookmarks=lost.length;out.cases.push(item);
 }
 out.result='pass';
}catch(e){out.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{await writeFile(join(output,'switching-prefix-recovery.json'),JSON.stringify(out,null,2));await b.close();}
console.log(out.result);
