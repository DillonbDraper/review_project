import {readFile,writeFile} from 'node:fs/promises';
const root='tmp/local-recording-spike/singles-20261129/';
const read=async path=>JSON.parse(await readFile(root+path));
const percentile=(hist,q)=>{const count=hist.reduce((a,b)=>a+b,0);let n=0;for(let i=0;i<hist.length;i++)if((n+=hist[i])>=count*q)return i;return null;};
const compact=r=>({result:r.result,quality_failures:r.quality_failures,implementation_unchanged:r.implementation_unchanged,
 duration_ms:r.manifest.duration_ms,bytes:r.manifest.export.bytes,bookmarks:r.bookmark_checks.length,
 max_bookmark_frame_error_ms:Math.max(...r.bookmark_checks.map(c=>Math.abs(c.event_ms-c.encoded_recording_ms))),
 forced_gc_between_phases:r.forced_gc_between_phases,
 phases:r.phases.map(p=>({name:p.name,seconds:p.seconds,hidden:p.hidden,fps:p.paint_fps,
  callbacks:p.timing.callbacks,frames:p.timing.frames,rejected_callbacks:p.timing.callbacks-p.timing.frames,
  duplicate_source_frames:p.timing.duplicates,
  fresh_source_fps:(p.timing.frames-p.timing.duplicates)*1000/(r.manifest.bookmarks.find(b=>b.label===p.name+' ends').recording_ms-r.manifest.bookmarks.find(b=>b.label===p.name+' begins').recording_ms),
  p95_gap_ms:percentile(p.timing.gaps,.95),max_gap_ms:p.timing.max_gap_ms,p95_paint_ms:percentile(p.timing.paint,.95)})),
 heap:r.heap.map(h=>({phase:h.label,before_bytes:h.before.usedSize,after_bytes:h.after.usedSize,gc_ms:h.gc_ms,dom:h.dom})),
 implementation_sha256:r.implementation_sha256});
const baseline=await read('baseline/singles.json'),scheduler=await read('scheduler/singles.json'),combined=await read('combined-verified/singles.json'),final=await read('final/singles.json');
const finalFile=await read('final/singles-file-validation.json'),finalAudio=await read('final/singles-audio-validation.json');
const evidence={date:new Date().toISOString(),scope:'Animated singles recording research; five synthetic mesh participants on one Linux desktop; no deployed recording feature.',
 hardware:'i7-12700KF, 20 logical CPUs, about 47 GiB RAM. Headless Chrome; not minimum-device qualification.',
 fixture:'Actual 176.4-second FodPlatforms singles replay; final capture repeats source seconds 5–155.',
 baseline:{...compact(baseline),file_validation:await read('baseline/singles-file-validation.json')},
 scheduler_only:{...compact(scheduler),file_validation:await read('scheduler/singles-file-validation.json')},
 scheduler_and_immutable_state:{...compact(combined),file_validation:await read('combined-verified/singles-file-validation.json')},final_continuous:compact(final),
 final_file:finalFile,final_audio:finalAudio,journal_integrity:await read('final/journal-integrity.json'),
 fidelity:await read('matrix/slippi-matrix.json'),solo_regression:await read('solo-regression.json'),
 automated_checks:{javascript_tests:73,elixir_tests:523,precommit:'pass',pinned_vendor_bundle:'pass'},
 limits:['Diagnostic forced GC occurs between benchmark phases; final capture has no forced GC.',
 'Retained heap measures the recorder renderer, not total five-participant browser RSS.',
 'One real singles fixture, repeated interval; no claim about all characters/stages or minimum hardware.',
 'The final file has an 832 ms maximum video packet gap; the 24 fps phase floor does not establish stutter-free capture.',
 'Browser/OS suspension can still lose uncaptured media; tab changes are exercised separately.',
 'Doubles support in normal playback remains; doubles recording performance is not qualified.'],
 evidence_root:root};
await writeFile('docs/validation/local-recording-singles-2026-11-29.json',JSON.stringify(evidence,null,2)+'\n');
console.log({baseline:evidence.baseline.result,scheduler:evidence.scheduler_only.result,combined:evidence.scheduler_and_immutable_state.result,final:evidence.final_continuous.result});
