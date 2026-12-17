// Recover only the exact interrupted recording in this spike's dedicated profile.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {connect,evaluate,until,download,reopen,verifyBookmarks,app} from './harness.mjs';
import {command} from '../recording_spike/compose.mjs';
const path=process.env.SOURCE_REPORT;
assert(path?.includes('/quality-20261130/'));
assert.equal(process.env.FIREFOX_DEBUG_URL,'ws://127.0.0.1:9283/session');
const failed=JSON.parse(await readFile(path,'utf8'));
assert.equal(failed.result,'interrupted-oom');
const b=await connect(),out={date:new Date().toISOString(),result:'fail',recording_id:failed.recording_id,
 scope:'Actual 3-GiB OOM recovery, restarted dedicated browser outside recording memory cap; no new capture. Original chunks retained.'};
try{
 for(const {userContext}of (await b.send('browser.getUserContexts')).userContexts.reverse()){
  const {context}=await b.send('browsingContext.create',{type:'tab',userContext});
  const t={context,browser:b,browserContextId:userContext};b.tabs.push(t);
  await b.send('browsingContext.navigate',{context,url:app+'/__local_recording/',wait:'complete'});
  await until(()=>evaluate(t,'!!globalThis.LocalRecordingLab'),'recovery journal reader');
  const before=await evaluate(t,`(async()=> (await LocalRecordingLab.store.list()).find(m=>m.id===${JSON.stringify(failed.recording_id)}))()`);
  if(!before){await b.send('browsingContext.close',{context});continue;}
  out.before=before;
  const began=performance.now();
  await evaluate(t,`(async()=>{const r=LocalRecordingLab.recorder;r.exported=await LocalRecordingLab.store.finalize(${JSON.stringify(before.id)},{interrupted:true});r.meta=r.exported.manifest;r.onChange();})()`);
  out.recovery_ms=performance.now()-began;out.download=await download(t);out.manifest=out.download.meta;
  assert.equal(out.manifest.status,'recovered');assert.equal(out.manifest.bookmarks.length,before.bookmarks.length);
  for(const mark of out.manifest.bookmarks){const old=before.bookmarks.find(b=>b.id===mark.id);
   for(const key of ['recording_ms','source_id','source_visit_id','source_seconds','source_frame_index'])assert.equal(mark[key],old[key]);
  }
  out.bookmark_checks=await verifyBookmarks(await reopen(b,out.download));
  assert.equal(out.bookmark_checks.length,out.manifest.bookmarks.filter(m=>m.seek_status!=='unavailable').length);
  out.decoder=(await command('ffmpeg',['-v','error','-i',out.download.video,'-map','0:v:0','-vf','setpts=N/(30*TB)','-c:v','rawvideo','-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','rawvideo','-y','/dev/null','-map','0:a:0','-c:a','pcm_f32le','-f','f32le','-y','/dev/null'])).stderr;
  assert.equal(out.decoder.trim(),'');out.result='pass';break;
 }
 assert.equal(out.result,'pass','Exact interrupted journal not found');
}catch(e){out.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{await writeFile(path.replace(/\.json$/,'-recovery.json'),JSON.stringify(out,null,2));await b.close();}
console.log(out.result,out.manifest?.duration_ms,out.bookmark_checks?.length);
