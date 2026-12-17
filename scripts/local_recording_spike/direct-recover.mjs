// Gap 3: recover the exact recording interrupted by the runner's SIGKILL of the
// owned Firefox scope. Runs in the restarted browser with the same profile; no
// new capture. Original journal chunks are only read.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {connect,evaluate,until,download,reopen,verifyBookmarks,app} from './harness.mjs';
import {command} from '../recording_spike/compose.mjs';
const path=process.env.SOURCE_REPORT;
assert(path?.includes('/firefox-compat-20261201/'),'Recovery is restricted to owned compat runs');
const crashed=JSON.parse(await readFile(path,'utf8'));
assert.equal(crashed.result,'awaiting-crash');assert(crashed.before?.id);
const b=await connect(),out={date:new Date().toISOString(),result:'fail',recording_id:crashed.before.id,
 scope:'SIGKILL of every process in the owned Firefox scope during a live direct-engine recording; same profile restarted; committed journal recovered.'};
try{
 const contexts=(await b.send('browser.getUserContexts')).userContexts.map(c=>c.userContext);
 out.user_contexts=contexts;
 // WebDriver BiDi user-context IDs do not survive a browser restart; Firefox
 // re-exposes a crashed session's container (and its storage) under a new ID.
 // Search every context; one that cannot be opened is skipped, not fatal.
 out.context_attempts=[];
 for(const userContext of [crashed.user_context,...contexts.filter(c=>c!==crashed.user_context)].filter(Boolean)){
  let context;
  try{({context}=await b.send('browsingContext.create',{type:'tab',userContext}));}
  catch(error){out.context_attempts.push({userContext,error:error.message.slice(0,160)});continue;}
  out.context_attempts.push({userContext,opened:true});
  const t={context,browser:b,browserContextId:userContext};b.tabs.push(t);
  await b.send('browsingContext.navigate',{context,url:app+'/__local_recording/',wait:'complete'});
  await until(()=>evaluate(t,'!!globalThis.LocalRecordingLab'),'recovery journal reader');
  const journal=await evaluate(t,`(async()=>(await LocalRecordingLab.store.list()).find(m=>m.id===${JSON.stringify(crashed.before.id)})??null)()`);
  if(!journal){await b.send('browsingContext.close',{context});continue;}
  // The journal still says "recording": nothing ran after the kill.
  out.journal={status:journal.status,chunks:journal.chunks,bytes:journal.bytes,saved_through_ms:journal.saved_through_ms,bookmarks:journal.bookmarks.length};
  const began=performance.now();
  await evaluate(t,`(async()=>{const r=LocalRecordingLab.recorder;r.exported=await LocalRecordingLab.store.finalize(${JSON.stringify(journal.id)},{interrupted:true});r.meta=r.exported.manifest;r.onChange();})()`);
  out.recovery_ms=performance.now()-began;out.download=await download(t);out.manifest=out.download.meta;
  assert.equal(out.manifest.status,'recovered');
  out.bookmark_checks=await verifyBookmarks(await reopen(b,out.download));
  out.decoder=(await command('ffmpeg',['-v','error','-i',out.download.video,'-map','0:v:0','-vf','setpts=N/(30*TB)','-c:v','rawvideo','-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','rawvideo','-y','/dev/null','-map','0:a:0','-c:a','pcm_f32le','-f','f32le','-y','/dev/null'])).stderr;
  out.result='recovered-awaiting-validation';break;
 }
 assert.equal(out.result,'recovered-awaiting-validation','Exact interrupted journal not found in any user context');
}catch(e){out.error=e.stack;console.error(e.stack);process.exitCode=1;}
// The report is durable before teardown. BiDi session teardown can hang after a
// restart; never let it hold the runner (it owns and stops the browser itself).
finally{await writeFile(path.replace(/\.json$/,'-recovery.json'),JSON.stringify(out,null,2));await Promise.race([b.close().catch(()=>{}),new Promise(y=>setTimeout(y,5000))]);}
console.log(out.result,out.manifest?.duration_ms,out.bookmark_checks?.length);
process.exit(process.exitCode??0);
