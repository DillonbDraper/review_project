// Dated compact evidence, excluding authentication/signaling and bulky media.
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const root='tmp/local-recording-spike/';
const read=async name=>JSON.parse(await readFile(root+name+'.json','utf8'));
const ref=name=>root+name+'.json';
const percentile=(values,p)=>values.toSorted((a,b)=>a-b)[Math.ceil(values.length*p)-1];
function capture(j,source){
  const checks=j.bookmark_checks||[],heaps=j.samples?.map(s=>s.renderer_heap_bytes).filter(Number.isFinite)||[];
  const count=Number(j.video_packets||j.manifest?.export?.remux?.samples?.[j.manifest?.export?.remux?.tracks.find(t=>t.type===1)?.number]);
  return {source:ref(source),result:j.result,browser:j.browser,participants:j.participants,
    persistent_host:j.persistent_host,continuous_source:j.continuous_source,duration_ms:j.manifest?.duration_ms,
    bytes:j.manifest?.export.bytes,video_packets:Number.isFinite(count)?count:undefined,
    effective_encoded_fps:Number.isFinite(count)?count/(j.manifest.duration_ms/1000):undefined,
    stop_to_file_ms:j.manifest?.stop_to_file_ms,reexport_wall_ms:j.manifest?.reexport_wall_ms,
    stats:j.manifest?.stats,remux:j.manifest?.export.remux,
    bookmarks:{count:checks.length,max_recorded_clock_error_ms:Math.max(...checks.map(c=>Math.abs(c.clock_error_ms))),
      max_event_to_recorded_frame_ms:Math.max(...checks.map(c=>Math.abs(c.encoded_recording_ms-c.event_ms))),
      max_event_to_media_time_ms:Math.max(...checks.map(c=>Math.abs(c.presented_ms-c.event_ms))),
      max_target_to_media_time_ms:Math.max(...checks.map(c=>Math.abs(c.presented_ms-c.target_ms))),
      seek_latency_ms:checks.length?{min:Math.min(...checks.map(c=>c.seek_latency_ms)),p95:percentile(checks.map(c=>c.seek_latency_ms),.95),max:Math.max(...checks.map(c=>c.seek_latency_ms))}:undefined},
    heap_bytes:heaps.length?{min:Math.min(...heaps),max:Math.max(...heaps),first:heaps[0],last:heaps.at(-1)}:undefined,
    profile_rss_kib:j.before&&j.after?{before:j.before.summed_rss_kib,after:j.after.summed_rss_kib,
      scope:j.export_recovery?'NOT COMPARABLE: after snapshot is from re-export after guest cleanup.':'Sum of process RSS with five simulated participants; shared pages may be counted repeatedly; no recording-only cost/control.'}:undefined,
    events:j.events,decoder:j.decode,camera_fixture_warnings:j.camera_fixture_warnings,
    implementation_sha256:j.implementation_sha256};
}
const final=await read('final-soak-20261129/soak');assert.equal(final.result,'pass','Final full soak must pass before publishing its evidence');
const independent=await read('final-soak-20261129/independent-validation');assert.equal(independent.result,'pass');
const repaired=await read('final-soak-20261129/long-repair');assert.equal(repaired.result,'pass');
const prior=await read('continuous-20261129/soak'),regression=await read('regression-20261129/soak');
const crash=await read('background-20261129/crash-matrix'),smoke=await read('background-20261129/smoke');
const hidden=await read('continuous-20261129/background'),firefox=await read('firefox-20261129/cases');
const firefoxHidden=await read('firefox-20261129/background-revalidated'),freeze=await read('background-20261129/freeze'),sync=await read('sync-20261129/sync-hidden');
const compactCases=j=>j.cases.map(c=>({name:c.name,result:c.result,error:c.error,duration_ms:c.manifest?.duration_ms,
  capture_mode:c.manifest?.capture_mode,video_packets:c.video_packets,bookmarks:c.bookmark_checks?.length,
  max_recorded_clock_error_ms:c.bookmark_checks?.length?Math.max(...c.bookmark_checks.map(b=>Math.abs(b.clock_error_ms))):undefined}));
const evidence={
  local_date:'2026-11-29',timezone:'America/Chicago',status:'Isolated research; final full-duration pipeline and bounded WebM repair validated on this machine',
  production_changes:false,release_contract_changed:false,new_dependencies:false,recording_media_uploaded:false,
  environment:{cpu:'Intel i7-12700KF, 20 logical CPUs',ram:'approximately 47 GiB',os:'Linux',
    chrome:final.browser,firefox:firefox.browser,mode:'Headless; launched with --disable-gpu; no background-throttling exemptions',
    devices:'Synthetic cameras with independently advancing clocks and distinct test tones; actual browser WebRTC, MediaRecorder, IndexedDB and OPFS',
    meaning:'High-end development desktop; five clients are simulated locally. Not ordinary-laptop, physical-device, WAN/TURN, Edge, Safari or cross-platform acceptance.'},
  timestamp_semantics:'Monotonic local receipt/visibility mapped to each recording, preserving message IDs/server UTC separately; not exact server acceptance time.',
  clock_measurement:'Embedded frame clock has 10 ms resolution. Reported errors are sampled measurements, not bounds for every possible event. Frame-clock alignment, event-to-frame offset, and seek target/presented-media-time offset are distinct.',
  final_full_run:capture(final,'final-soak-20261129/soak'),
  independent_validation:{source:ref('final-soak-20261129/independent-validation'),...independent},
  long_tail_repair:{source:ref('final-soak-20261129/long-repair'),result:repaired.result,scope:repaired.scope,
    repair:{wall_ms:repaired.repair.wall_ms,removed_input_bytes:repaired.repair.removed_input_bytes,
      original_raw_chunks:repaired.repair.original_raw_chunks,retained_raw_chunks:repaired.repair.retained_raw_chunks,
      duration_ms:repaired.repair.manifest.duration_ms,bytes:repaired.repair.manifest.export.bytes,
      remux:repaired.repair.manifest.export.remux},payload_integrity:repaired.payload_integrity,decoder:repaired.decoder,
    reopened_bookmarks:repaired.bookmark_checks?.length,
    max_recorded_clock_error_ms:Math.max(...repaired.bookmark_checks.map(c=>Math.abs(c.clock_error_ms)))},
  real_browser_process_crashes:{source:ref('background-20261129/crash-matrix'),result:crash.result,scope:crash.scope,
    cases:crash.cases.map(c=>({result:c.result,chunks_before:c.before.chunks,chunks_after:c.after.chunks,
      recovered_ms:c.manifest.duration_ms,bytes:c.manifest.export.bytes,remux:c.manifest.export.remux,decoder:c.decode,
      bookmark_checks:c.bookmark_checks}))},
  short_hidden_checks:{source:ref('continuous-20261129/background'),result:hidden.result,
    cases:hidden.cases.map(c=>({name:c.name,result:c.result,hidden_paint_fps:c.hidden_paint_fps,
      hidden_ms:c.during.at-c.before.at,visibility:c.during.visibility,bookmarks:c.bookmark_checks,decoder:c.decode}))},
  firefox:{source:ref('firefox-20261129/cases'),result:firefox.result,formats:firefox.formats,cases:compactCases(firefox),
    hidden:{source:ref('firefox-20261129/background-revalidated'),result:firefoxHidden.result,scope:firefoxHidden.scope,
      cases:firefoxHidden.cases.map(c=>({name:c.name,result:c.result,hidden_paint_fps:c.hidden_paint_fps,
        video_packets:c.video_packets,nonincreasing_input_dts:c.nonincreasing_input_dts,decoder:c.decode}))},
    limitation:'Short host-source recording checks only. Guest original-file delivery and long Firefox capture are not accepted here.'},
  suspension:{source:ref('background-20261129/freeze'),result:freeze.result,
    largest_encoded_gap_ms:freeze.largest_encoded_video_gap_ms,decoder:freeze.decoder,scope:freeze.scope,meaning:freeze.meaning},
  short_source_av_sync:{source:ref('sync-20261129/sync-hidden'),result:sync.result,participants:sync.participants,
    visibility:sync.visibility,offsets_ms:sync.offsets_ms,analysis:sync.analysis,
    limitation:'Six short flash/beep pairs; filter and 20 ms RMS-window delay included. Not a long-run lip-sync drift bound.'},
  final_drawing_and_chat:{...capture(smoke,'background-20261129/smoke'),scope:'Two-person final pipeline: drawing/save/automated drawing message, pause, source backward seek, native download/reopen'},
  short_five_person_regression:capture(regression,'regression-20261129/soak'),
  earlier_continuous_capture:{...capture(prior,'continuous-20261129/soak'),
    scope:'Capture completed; original exporter killed renderer via native Blob-reference error. Complete journal re-exported with bounded byte copy. One initial replacement-fixture clock was uncalibrated; 750 ms follow-up fresh. Final full run exercises the fixture/export fixes together.'},
  preserved_failures:[
    {source:ref('soak-20261129/soak-original-finalization-attempt'),reason:'Pilot 30-second input reached natural end while hidden driver seeks failed; also exposed Blob-composition renderer crash at finalization. Not continuous-source acceptance.'},
    {source:ref('continuous-20261129/soak-original-finalization-attempt'),reason:'Native Chrome BlobRegistry bad-reference termination during composed-Blob export; complete journal retained and later exported.'},
    {source:ref('firefox-20261129/cases-request-frame-failure'),reason:'Missing requestFrame method caused compositor exceptions. Earlier format-only result was not capture acceptance; capability fallback/error handling added.'},
    {source:ref('firefox-20261129/background-default-null-timebase'),reason:'Default null-output decoder rounded valid VFR timestamps to a coarse output timebase. Independent monotonic-DTS and demux-timebase revalidation is retained separately.'},
    {source:ref('sync-20261129/sync-hidden-cfr-analysis-failure'),reason:'Raw RGB extraction duplicated VFR frames at a guessed CFR, misaligning pixels with probed timestamps. Fixed with passthrough timebase and exact frame-count assertion.'},
    {source:ref('final-soak-20261129/soak-form-submit-failure'),reason:'Direct form submission did not complete room setup. Trusted pointer submission restored; no recording occurred in that attempt.'}
  ],
  limits:['Browser/OS suspension can cause real gaps; worker scheduling is not an OS background service.',
    'Main-document composition can stall; requested 30 fps is not a guaranteed sustained rate.',
    'WebM repair is scoped to supported native VP8/VP9 + optional Opus layouts. No lacing/encryption/general Matroska repair.',
    'Native MP4 remains unchanged; interrupted MP4 recovery is explicitly unsupported. H264/AAC output is unresolved.',
    'Working copies use browser-origin storage and can be evicted/cleared. Journal, export and downloads consume separate storage.',
    'Video and JSON remain separate files, matched by size in this lab. No permanent archive/retention/deletion UI.',
    'JS working buffers are bounded, but total native/browser memory is not established by JS heap measurements.'],
  checks:{node_focused_tests:9,elixir_precommit_tests:523,result:'pass'},
  screenshot:'docs/validation/local-recording-background-2026-11-29.png'
};
await writeFile('docs/validation/local-recording-background-2026-11-29.json',JSON.stringify(evidence,null,2)+'\n');
console.log('Saved compact local-recording evidence');
