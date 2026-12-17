// Recover the actual cgroup-OOM test's committed journal, never a personal
// browser profile. Original chunks are retained; only export status is updated.
import assert from'node:assert/strict';import{readFile,writeFile,mkdir}from'node:fs/promises';import{join}from'node:path';
import{connect,evaluate,until,download,reopen,verifyBookmarks,output,app}from'./harness.mjs';
import{command}from'../recording_spike/compose.mjs';
assert.equal(process.env.FIREFOX_DEBUG_URL,'ws://127.0.0.1:9283/session');
const failed=JSON.parse(await readFile('tmp/local-recording-spike/firefox-modest-20261130/firefox-window-fixed/firefox-window.json'));
const b=await connect(),r={date:new Date().toISOString(),result:'fail',scope:'Recovery of the actual Firefox 2-GiB cgroup OOM test; original committed chunks retained',candidates:[]};await mkdir(output,{recursive:true});
try{
 for(const{userContext}of(await b.send('browser.getUserContexts')).userContexts){
  const{context}=await b.send('browsingContext.create',{type:'tab',userContext}),t={context,browser:b,browserContextId:userContext};b.tabs.push(t);
  await b.send('browsingContext.navigate',{context,url:app+'/__local_recording/',wait:'complete'});await until(()=>evaluate(t,'!!globalThis.LocalRecordingLab'),'journal reader');
  const all=await evaluate(t,'LocalRecordingLab.store.list()');
  const m=all.find(m=>m.status==='recording'&&m.chunks>0&&m.source_kind==='controlled_display'&&Date.parse(m.started_at)>=Date.parse(failed.date)&&Date.parse(m.started_at)<Date.parse(failed.date)+15*60000);
  if(!m){await b.send('browsingContext.close',{context});continue;}
  r.candidates.push({user_context:userContext,id:m.id,chunks:m.chunks,started_at:m.started_at});r.before={...m,source_samples:undefined};
  const began=performance.now();await evaluate(t,`(async()=>{const r=LocalRecordingLab.recorder;r.exported=await LocalRecordingLab.store.finalize(${JSON.stringify(m.id)},{interrupted:true});r.meta=r.exported.manifest;r.onChange();})()`);r.recovery_ms=performance.now()-began;
  r.download=await download(t);r.manifest={...r.download.meta,source_samples:undefined};r.bookmark_checks=await verifyBookmarks(await reopen(b,r.download));
  r.decoder=(await command('ffmpeg',['-v','error','-i',r.download.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(r.decoder.trim(),'');assert.equal(r.manifest.status,'recovered');
  assert.equal(r.manifest.bookmarks.length,m.bookmarks.length);for(const mark of r.manifest.bookmarks){const old=m.bookmarks.find(b=>b.id===mark.id);assert.equal(mark.recording_ms,old.recording_ms);assert.equal(mark.source_id,old.source_id);assert.equal(mark.source_visit_id,old.source_visit_id);}
  r.result='pass';break;
 }
 assert.equal(r.result,'pass','The OOM journal was not found in the dedicated profile');
}catch(e){r.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{await writeFile(join(output,'firefox-oom-recovery.json'),JSON.stringify(r,null,2));await b.close();}console.log(r.result);
