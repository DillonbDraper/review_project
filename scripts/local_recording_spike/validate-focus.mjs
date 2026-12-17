import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {command} from '../recording_spike/compose.mjs';
const root=process.env.LOCAL_RECORDING_OUTPUT;if(!root)throw Error('Set LOCAL_RECORDING_OUTPUT');
const original=JSON.parse(await readFile(join(root,'focus.json'),'utf8'));
const recheck=JSON.parse(await readFile(join(root,'bookmark-recheck-fresh-seeks.json'),'utf8'));
const integrity=JSON.parse(await readFile(join(root,'journal-integrity.json'),'utf8'));
const report={date:new Date().toISOString(),result:'fail',original_result:original.result,original_error:original.error,
  scope:'Independent acceptance of the preserved headed capture after correcting the duplicate-target presentation verifier; no video bytes changed'};
try{
  assert.equal(recheck.result,'pass');assert.equal(integrity.result,'pass');
  assert(original.phases.length===5&&original.phases.every(p=>p.result==='pass'));
  assert(original.phases.find(p=>p.name.includes('silent hidden')).samples.at(-1).at-
    original.phases.find(p=>p.name.includes('silent hidden')).samples[0].at>=360000);
  assert.equal(recheck.checks.length,original.manifest.bookmarks.length);
  const last=original.manifest.export.remux.last_video_ms;
  assert(original.manifest.bookmarks.every(b=>b.recording_ms<=last),'Retained bookmark lies past the video boundary');
  report.phases=original.phases.map(p=>({name:p.name,paint_fps:p.paint_fps,
    measured_visibility:[...new Set(p.samples.map(s=>s.visibility))],measured_focus:[...new Set(p.samples.map(s=>s.focused))]}));
  report.bookmarks={retained:recheck.checks.length,max_event_to_recorded_frame_ms:Math.max(...recheck.checks.map(c=>Math.abs(c.event_ms-c.encoded_recording_ms))),
    max_source_clock_error_ms:Math.max(...recheck.checks.map(c=>Math.abs(c.clock_error_ms)))};
  report.stop_boundary='Final direct probe was after the last retained video PTS and was filtered by the existing manifest policy. Nine of ten phase probes remain; production should define end-of-recording bookmark clamping.';
  const data=JSON.parse((await command('ffprobe',['-v','error','-show_streams','-show_packets',
    '-show_entries','stream=index,codec_type:packet=stream_index,dts_time','-of','json',original.download.video])).stdout);
  report.streams=[];
  for(const stream of data.streams){
    const p=data.packets.filter(p=>p.stream_index===stream.index),times=p.map(p=>Number(p.dts_time)),gaps=times.slice(1).map((t,i)=>(t-times[i])*1000);
    assert(gaps.every(g=>g>0));
    const entry={type:stream.codec_type,packets:p.length,max_gap_ms:Math.max(...gaps)};report.streams.push(entry);
    if(stream.codec_type==='video'){
      entry.average_fps=p.length/(original.manifest.duration_ms/1000);assert(entry.average_fps>25);assert(entry.max_gap_ms<1000);
    }
  }
  report.decoder=(await command('ffmpeg',['-v','error','-i',original.download.video,'-fps_mode:v','passthrough',
    '-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(report.decoder.trim(),'');
  report.native_packet_integrity=integrity.tracks;report.result='pass-after-verifier-correction';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(root,'focus-validation.json'),JSON.stringify(report,null,2));}
console.log('Independent headed validation:',report.result);
