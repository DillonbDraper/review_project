// Simulated damaged tail of a retained long journal, separate from the real
// short process-crash matrix. The original journal/export are left intact.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,page,evaluate,download,reopen,verifyBookmarks,output} from './harness.mjs';
import {command,probe} from '../recording_spike/compose.mjs';
assert.equal(process.env.PERSISTENT_HOST,'1');
const input=process.env.REPAIR_INPUT_REPORT;if(!input)throw Error('Set REPAIR_INPUT_REPORT to the completed soak report');
const original=JSON.parse(await readFile(input,'utf8'));assert(original.download&&original.manifest);
const browser=await connect(),report={date:new Date().toISOString(),browser:browser.version,result:'fail',
  scope:'Simulated incomplete last saved block in the retained long WebM journal; original journal/export preserved. Actual process crashes are a separate test.',input_report:input};
try{
  const host=await page(browser,{lab:true,persistent:true});
  report.repair=await evaluate(host,`(async()=>{
    const {LocalStore}=await import('/__local_recording/storage.mjs'),store=LocalRecordingLab.store;
    const original=await store.get(${JSON.stringify(original.manifest.id)});if(!original)throw Error('The normal-profile journal is unavailable');
    let count=original.chunks,last=await store.chunk(original.id,count-1),removed=0;
    while(last.size<4096&&count>1){removed+=last.size;count--;last=await store.chunk(original.id,count-1);}
    const cut=Math.min(137,Math.floor(last.size/2));removed+=cut;
    const id=crypto.randomUUID(),view={
      get:async()=>({...original,id,chunks:count,bytes:original.bytes-removed,status:'recording',export:undefined,stop_to_file_ms:undefined}),
      chunk:async(_,index)=>{const blob=await store.chunk(original.id,index);return index===count-1?blob.slice(0,blob.size-cut):blob;},
      save:async()=>{}
    };
    const began=performance.now(),exported=await LocalStore.prototype.finalize.call(view,id,{interrupted:true});
    LocalRecordingLab.recorder.exported=exported;LocalRecordingLab.recorder.meta=exported.manifest;LocalRecordingLab.recorder.onChange();
    return {original_raw_chunks:original.chunks,retained_raw_chunks:count,removed_input_bytes:removed,wall_ms:performance.now()-began,manifest:exported.manifest};
  })()`);
  const saved=await download(host);report.download=saved;report.probe=await probe(saved.video);
  const fresh=await reopen(browser,saved);report.bookmark_checks=await verifyBookmarks(fresh);
  report.decoder=(await command('ffmpeg',['-v','error','-i',saved.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(report.decoder.trim(),'');
  const hashes=async file=>JSON.parse((await command('ffprobe',['-v','error','-show_packets','-show_data_hash','sha256',
    '-show_entries','packet=stream_index,pts_time,dts_time,data_hash','-of','json',file])).stdout).packets.map(p=>[p.stream_index,p.pts_time,p.dts_time,p.data_hash]);
  const before=await hashes(original.download.video),after=await hashes(saved.video);
  assert(after.length<=before.length);
  for(const index of new Set(before.map(p=>p[0]))){
    const a=after.filter(p=>p[0]===index),b=before.filter(p=>p[0]===index);
    assert(a.length<=b.length);assert.deepEqual(a,b.slice(0,a.length),'Per-track hashes and timestamps must preserve the original prefix');
  }
  report.payload_integrity={original_packets:before.length,retained_packets:after.length,
    all_retained_packet_hashes_match_original_prefix:true,all_retained_timestamps_match_original_prefix:true};
  report.result='pass';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(output,'long-repair.json'),JSON.stringify(report,null,2));await browser.close();}
console.log('Long journal repair:',report.result);
