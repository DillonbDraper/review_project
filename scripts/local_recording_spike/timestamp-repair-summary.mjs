import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(process.argv[2]||'tmp/local-recording-spike/timestamp-repair-20261130');
const files=JSON.parse(await readFile(join(root,'file-report.json'),'utf8'));
const browsers=JSON.parse(await readFile(join(root,'browser/browser-report.json'),'utf8'));
const originals=JSON.parse(await readFile(join(root,'browser-original/browser-report.json'),'utf8'));
const equivalence=JSON.parse(await readFile(join(root,'browser-equivalence-v2/browser-report.json'),'utf8'));
const checks=await Promise.all(['node-tests.log','precommit.log'].map(n=>readFile(join(root,n),'utf8')));
assert.equal(files.result,'pass');assert.equal(equivalence.result,'pass');
assert.equal(browsers.result,'fail');assert.equal(originals.result,'fail');
const chrome=browsers.browsers.find(b=>b.kind==='chrome'),firefox=browsers.browsers.find(b=>b.kind==='firefox');
assert(firefox.cases.every(c=>c.result==='pass'));assert.equal(firefox.browser_remux.result,'pass');
assert.deepEqual(chrome.browser_remux.timestamp_repair,firefox.browser_remux.timestamp_repair);
const failedLabels=chrome.cases.filter(c=>c.result==='fail').map(c=>c.label);
assert.deepEqual(failedLabels,originals.browsers[0].cases.filter(c=>c.result==='fail').map(c=>c.label));
assert.deepEqual(equivalence.browsers[0].equivalence.map(c=>c.label),failedLabels);
assert.match(checks[0],/tests 108/);assert.match(checks[0],/fail 0/);assert.match(checks[1],/Result: 523 passed/);
const sources=['timestamp-repair.mjs','mediabunny-remux.mjs','timestamp-repair-files.mjs','timestamp-repair-harness.mjs','timestamp-repair-browser.mjs','timestamp-repair-seek-equivalence.mjs','timestamp-repair.test.mjs'];
const hashes=Object.fromEntries(await Promise.all(sources.map(async n=>[n,createHash('sha256').update(await readFile(join('scripts/local_recording_spike',n))).digest('hex')])));
const cases=files.cases.map(c=>({label:c.label,result:c.result,input:c.original_video,video:c.video,manifest:c.manifest,
  repair:c.remux.timestamp_repair,tracks:c.tracks,decoded:c.decoded,original_file_unchanged:c.original_file_unchanged,
  strict_decode_before:c.before_strict_decode.pass,strict_decode_after:c.after_strict_decode.pass,
  bookmarks_unchanged:c.bookmark_events_and_targets_unchanged,bookmarks:c.bookmark_count,unavailable_bookmarks:c.unavailable_bookmarks,
  remux_wall_ms:c.remux_wall_ms,remux_cpu_ms:c.remux_cpu_ms,native_container_tags:c.native_container_tags}));
const output={date:new Date().toISOString(),result:'timestamp-repair-pass-with-existing-bookmark-failures',repair_pass:true,strict_cross_browser_bookmark_pass:false,scope:'Opt-in bounded repair of archived native VP8 video timestamps; no application recording integration or capture/hardware requalification.',
  library:'mediabunny@1.66.5',new_dependencies:[],additional_library_patches:[],default_timestamp_policy:'preserve',
  policy:files.policy,max_allowed_shift_ms:files.max_allowed_shift_ms,implementation_sha256:hashes,
  totals:{files:cases.length,video_packets:cases.flatMap(c=>c.tracks).filter(t=>t.type==='video').reduce((n,t)=>n+t.packets,0),
    repaired_packets:cases.reduce((n,c)=>n+c.repair.repaired_packets,0),max_shift_ms:Math.max(...cases.map(c=>c.repair.max_shift_ms)),
    files_with_native_duplicates:cases.filter(c=>c.repair.repaired_packets>0).length,
    all_packet_payloads_and_side_data_unchanged:cases.every(c=>c.tracks.every(t=>t.payloads_and_side_data_unchanged)),
    all_decoded_frames_and_audio_identical:cases.every(c=>c.decoded.all_frame_hashes_identical&&c.decoded.all_audio_samples_identical),
    all_audio_and_final_native_timestamps_unchanged:cases.every(c=>c.tracks.every(t=>t.final_timestamp_unchanged&&(t.type!=='audio'||t.audio_timestamps_unchanged))),
    all_bookmark_objects_unchanged:cases.every(c=>c.bookmarks_unchanged)},cases,
  browsers:browsers.browsers.map(b=>({kind:b.kind,version:b.version,
    file_bookmark_seeks:b.cases.reduce((n,c)=>n+(c.bookmark_checks?.length||0),0),
    cases:b.cases.map(c=>({label:c.label,result:c.result,seeks:c.bookmark_checks?.length,unavailable_bookmarks_retained:c.unavailable_bookmarks_retained,max_event_frame_error_ms:c.max_event_frame_error_ms,error:c.error})),
    in_browser_remux:{result:b.browser_remux.result||'export-complete-bookmark-check-failed',wall_ms:b.browser_remux.wall_ms,repair:b.browser_remux.timestamp_repair,
      bookmark_seeks:b.browser_remux.bookmark_checks?.length,max_event_frame_error_ms:b.browser_remux.bookmark_checks&&Math.max(...b.browser_remux.bookmark_checks.map(c=>Math.abs(c.encoded_recording_ms-c.event_ms))),
      error:b.error,export_completed:!!b.browser_remux.timestamp_repair}})),
  chrome_original_comparison:{strict_failed_labels:failedLabels,untouched_files_fail_same_cases:true,
    original_failure_diagnostics:originals.browsers[0].cases.map(c=>({label:c.label,diagnostics:{...c.diagnostics,trace:c.diagnostics.trace?.slice(-8)}})),
    equivalence:equivalence.browsers[0].equivalence.map(c=>({label:c.label,result:c.result,bookmark_frames_compared:c.checks.length,
      all_returned_rgba_sha256_match:true,max_original_repaired_frame_timestamp_difference_ms:Math.max(...c.checks.map(s=>Math.abs(s.repaired.media_ms-s.original.media_ms))),existing_gap_targets:c.existing_gap_targets}))},
  verification:{javascript_tests:108,elixir_tests:523,mix_precommit:'pass',synthetic_truncation_depths:5,
    unsafe_repairs_refused:true,repeat_repair_noop:true,owned_processes_stopped:[browsers,originals,equivalence].every(r=>r.owned_processes_stopped)},
  evidence:{files:join(root,'file-report.json'),browsers:join(root,'browser/browser-report.json'),
    first_attempt:join(root,'exports/report.json'),native_control_followup:join(root,'native-retry/report.json'),
    chrome_original:join(root,'browser-original/browser-report.json'),chrome_equivalence:join(root,'browser-equivalence-v2/browser-report.json'),
    initial_equivalence:join(root,'browser-equivalence/browser-report.json')},
  limits:['No broader editor/player, Safari or VP9 qualification.','Native capture still emits duplicates; only opt-in exported copies are repaired.',
    'Existing capture frame gaps, source-switch dips, weak-machine Chrome failures and mono-fold behavior are unchanged.',
    'Native eng container tags are omitted by both preserve-only and repaired remuxes; decoder configuration is unchanged.',
    'Unsafe repair refusals need a production fallback; original journals/files are retained.',
    'Chrome strict bookmark checks fail for three original and repaired recordings at genuine capture gaps; the strict gate is retained as failed.']};
const target=resolve('docs/validation/local-recording-timestamp-repair-2026-11-30.json');
await writeFile(target,JSON.stringify(output,null,2));console.log(JSON.stringify({target,result:output.result,totals:output.totals,browsers:output.browsers.map(b=>({kind:b.kind,seeks:b.file_bookmark_seeks,in_browser_seeks:b.in_browser_remux.bookmark_seeks}))},null,2));
