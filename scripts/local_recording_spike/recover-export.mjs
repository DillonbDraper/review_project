// Re-export a complete retained normal-profile journal after a failed exporter.
import assert from 'node:assert/strict';
import {readFile,writeFile,copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,page,evaluate,download,reopen,verifyBookmarks,output} from './harness.mjs';
import {command,probe,browserResources} from '../recording_spike/compose.mjs';
assert.equal(process.env.PERSISTENT_HOST,'1');
const path=join(output,'soak.json'),old=JSON.parse(await readFile(path,'utf8'));
await copyFile(path,join(output,'soak-original-finalization-attempt.json'));
const b=await connect();
try{
  // Close only crashed lab targets in this dedicated test profile.
  const {targetInfos}=await b.send('Target.getTargets');
  for(const t of targetInfos.filter(t=>t.type==='page'&&t.url.endsWith('/__local_recording/')))await b.send('Target.closeTarget',{targetId:t.targetId});
  const host=await page(b,{lab:true,persistent:true});
  old.export_recovery={scope:'Complete capture journal re-exported with bounded byte copying after Chrome rejected composed Blob references',original_result:old.result,original_error:old.error};
  old.manifest=await evaluate(host,`(async()=>{
    const store=LocalRecordingLab.store,all=await store.list(),m=all.sort((a,b)=>b.started_at.localeCompare(a.started_at))[0];
    if(m.status!=='complete')throw Error('Expected the complete stopped journal');
    const began=performance.now(),exported=await store.finalize(m.id);
    exported.manifest.reexport_wall_ms=performance.now()-began;
    LocalRecordingLab.recorder.exported=exported;LocalRecordingLab.recorder.meta=exported.manifest;LocalRecordingLab.recorder.onChange();
    return exported.manifest;
  })()`);
  console.log('Re-exported',old.manifest.export.bytes,'bytes in',old.manifest.reexport_wall_ms,'ms');
  old.download=await download(host);old.probe=await probe(old.download.video);old.after=await browserResources(b);
  const fresh=await reopen(b,old.download);old.bookmark_checks=await verifyBookmarks(fresh);
  old.reopened_duration=await evaluate(fresh,"document.getElementById('local-preview').duration");
  assert(old.bookmark_checks.length>=Math.floor(old.requested_seconds/60));
  for(const c of old.bookmark_checks){assert(c.camera_markers_ms.slice(0,old.participants).every(ms=>Math.abs(ms-c.encoded_recording_ms)<1500));
    const mark=old.manifest.bookmarks.find(m=>'local-bookmark-'+m.id===c.id);assert(Math.abs(c.source_seconds-mark.source_seconds)<.5);
    if(old.continuous_source)assert(Math.abs(c.source_seconds-c.encoded_recording_ms/1000)<2);}
  old.decode=(await command('ffmpeg',['-v','error','-i',old.download.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(old.decode.trim(),'');
  old.video_packets=JSON.parse((await command('ffprobe',['-v','error','-select_streams','v:0','-count_packets','-show_entries','stream=nb_read_packets','-of','json',old.download.video])).stdout).streams[0].nb_read_packets;
  old.result='pass-after-export-fix';delete old.error;
}catch(error){old.result='export-recovery-fail';old.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(path,JSON.stringify(old,null,2));await b.close();}
console.log('Long export:',old.result);
