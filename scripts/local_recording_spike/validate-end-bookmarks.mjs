// Verify the browser displayed the actual final encoded frame, independently
// of requestVideoFrameCallback's reported mediaTime during a paused seek.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {command} from '../recording_spike/compose.mjs';
const root=process.env.LOCAL_RECORDING_OUTPUT;if(!root)throw Error('Set LOCAL_RECORDING_OUTPUT');
const original=JSON.parse(await readFile(join(root,'end-bookmarks.json'),'utf8'));
const report={date:new Date().toISOString(),result:'fail',scope:'Decoded final-frame barcode versus browser tail-bookmark pixels; original event/ID preservation and unavailable recovered targets'};
try{
  assert.equal(original.result,'pass');
  const normal=original.normal,tail=normal.manifest.bookmarks.filter(b=>b.seek_status==='clamped_to_end');assert(tail.length>=2);
  const {stdout:rgb}=await command('ffmpeg',['-v','error','-ss',String(normal.manifest.export.remux.last_video_ms/1000),
    '-i',normal.download.video,'-frames:v','1','-an','-fps_mode:v','passthrough','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{binary:true});
  assert.equal(rgb.length,1280*720*3);
  let clock=0;for(let bit=0;bit<20;bit++){const index=(710*1280+5+bit*10)*3;if(rgb[index]+rgb[index+1]+rgb[index+2]>384)clock+=2**bit;}
  report.final_encoded_frame_clock_ms=clock*10;report.events=[];
  const sidecar=JSON.parse(await readFile(normal.download.manifest,'utf8'));
  const recovered=JSON.parse(await readFile(original.recovery.download.manifest,'utf8'));
  for(const b of tail){
    const c=normal.checks.find(c=>c.id==='local-bookmark-'+b.id);assert(c);assert.equal(c.encoded_recording_ms,clock*10,'Browser displayed a different frame');
    assert.equal(sidecar.bookmarks.find(o=>o.id===b.id).recording_ms,b.recording_ms);
    const lost=recovered.bookmarks.find(o=>o.id===b.id);assert.equal(lost.recording_ms,b.recording_ms);assert.equal(lost.seek_ms,null);assert.equal(lost.seek_status,'unavailable');
    report.events.push({id:b.id,original_time_ms:b.recording_ms,normal_target_ms:b.seek_ms,presented_frame_clock_ms:c.encoded_recording_ms,recovered_target:null});
  }
  for(const saved of [normal.download,original.recovery.download]){
    const decoded=await command('ffmpeg',['-v','error','-i',saved.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-']);assert.equal(decoded.stderr,'');
  }
  report.result='pass';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(root,'end-bookmarks-validation.json'),JSON.stringify(report,null,2));}
console.log('Final-frame bookmark validation:',report.result);
