// Finish identity/decode checks after the retained strict output-DTS failure.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {command} from '../recording_spike/compose.mjs';
const root='tmp/local-recording-spike/firefox-modest-20261130/firefox-oom-recovery/';
const r=JSON.parse(await readFile(root+'firefox-oom-recovery.json','utf8'));
const out={result:'fail',scope:'Actual OOM committed-prefix recovery: immutable bookmarks, fresh-browser seeks and full decoded content. Original strict output-DTS failure retained.',strict_report:root+'firefox-oom-recovery.json'};
try{
 assert.equal(r.manifest.status,'recovered');assert.equal(r.manifest.bookmarks.length,r.before.bookmarks.length);
 for(const mark of r.manifest.bookmarks){
  const old=r.before.bookmarks.find(b=>b.id===mark.id);assert(old);
  for(const key of ['recording_ms','source_id','source_visit_id','source_seconds','source_frame_index'])assert.equal(mark[key],old[key]);
 }
 const lost=r.manifest.bookmarks.filter(b=>b.seek_status==='unavailable');assert(lost.length>0);
 assert(lost.every(b=>b.seek_ms===null&&b.seek_unavailable_reason==='media_not_recovered'));
 assert.equal(r.bookmark_checks.length,r.manifest.bookmarks.length-lost.length);
 out.duration_ms=r.manifest.duration_ms;out.recovery_ms=r.recovery_ms;out.bookmarks=r.manifest.bookmarks.length;out.playable_bookmarks=r.bookmark_checks.length;out.unavailable_bookmarks=lost.length;out.event_and_source_identity_unchanged=true;
 out.decoder=(await command('ffmpeg',['-v','error','-i',r.download.video,'-map','0:v:0','-vf','setpts=N/(30*TB)','-c:v','rawvideo','-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','rawvideo','-y','/dev/null','-map','0:a:0','-c:a','pcm_f32le','-f','f32le','-y','/dev/null'])).stderr;
 assert.equal(out.decoder.trim(),'');out.decoder_mode='Every original frame/audio decoded; only discarded diagnostic video has a frame-index clock. Original export unchanged.';
 out.result='pass';
}catch(e){out.error=e.stack;process.exitCode=1;}
await writeFile(root+'firefox-oom-recovery-content.json',JSON.stringify(out,null,2));console.log(JSON.stringify(out,null,2));
