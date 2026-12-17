// Compact, reviewable evidence; full native/video artifacts stay under tmp/.
import {readFile,writeFile} from 'node:fs/promises';
import {join,relative} from 'node:path';
const root=process.env.MEDIABUNNY_EVIDENCE_ROOT||'tmp/local-recording-spike/mediabunny-20261129';
const read=async name=>JSON.parse(await readFile(join(root,name),'utf8'));
const [soak,quality,repair,native,crashes,chrome,firefox,firefoxCases,firefoxNative,opus,focus,compat,bundle]=await Promise.all([
  'final-long/soak.json','final-long/independent-validation.json','final-long/long-repair.json','final-long/journal-integrity.json',
  'crash-final/crash-matrix.json','chrome-cases/cases.json','firefox-final/background.json','firefox-final/cases.json',
  'firefox-final/journal-integrity.json','firefox-final/opus-priming.json','headed-focus-final/focus-validation.json',
  'compatibility/compatibility.json','bundle-size.json'].map(read));
const quantile=(values,f)=>values.toSorted((a,b)=>a-b)[Math.ceil(values.length*f)-1];
const max=values=>Math.max(...values),checks=soak.bookmark_checks,heaps=soak.samples.map(s=>s.renderer_heap_bytes).filter(Number.isFinite);
const gates={five_person_30_minute_capture:soak.result,full_decode_audio_and_packet_timing:quality.result,
  damaged_long_tail_repair:repair.result,native_chrome_packet_and_metadata_integrity:native.result,
  process_crashes_after_1_2_7_commits:crashes.result,chrome_formats_quota_reload:chrome.result,
  firefox_hidden_audible_and_silent:firefox.result,firefox_formats_quota_reload:firefoxCases.result,
  headed_tab_and_window_focus:focus.result,exact_native_firefox_audio_metadata:firefoxNative.result};
const captureAcceptance=Object.entries(gates).filter(([name])=>name!=='exact_native_firefox_audio_metadata')
  .every(([,value])=>['pass','pass-after-verifier-correction'].includes(value));
const report={date:new Date().toISOString(),library:'mediabunny@1.66.5',result:captureAcceptance?'capture-and-recovery-gates-pass-with-open-readiness-items':'capture-or-recovery-gate-failed',
  production_ready:false,gates,scope:{machine:'Linux i7-12700KF, approximately 47 GiB RAM; synthetic devices; concurrent lab browsers',
    chrome:soak.browser,firefox:firefox.browser,suspension:'Browser freezes and OS sleep excluded by owner; no workaround implemented',
    unverified:['Edge','Safari','physical devices','representative laptop power/resource behavior','WAN/TURN'],
    contract:'Recording research only; no first-release recording feature'},
  long:{requested_seconds:soak.requested_seconds,duration_ms:soak.manifest.duration_ms,participants:soak.participants,
    bytes:soak.manifest.export.bytes,stop_to_file_ms:soak.manifest.stop_to_file_ms,
    implementation_unchanged:soak.implementation_unchanged,implementation_sha256:soak.implementation_sha256,
    events:soak.events,remux:soak.manifest.export.remux,streams:quality.streams,audio:quality.audio,
    bookmarks:{count:checks.length,max_event_to_recorded_frame_ms:max(checks.map(c=>Math.abs(c.event_ms-c.encoded_recording_ms))),
      max_event_to_presented_media_ms:max(checks.map(c=>Math.abs(c.event_ms-c.presented_ms))),
      max_clock_vs_media_pts_ms:max(checks.map(c=>Math.abs(c.clock_error_ms))),
      max_target_to_presented_ms:max(checks.map(c=>Math.abs(c.target_ms-c.presented_ms))),
      seek_latency_p95_ms:quantile(checks.map(c=>c.seek_latency_ms),.95),seek_latency_max_ms:max(checks.map(c=>c.seek_latency_ms)),checks},
    capture_stats:soak.manifest.stats,renderer_heap_bytes:{min:Math.min(...heaps),max:max(heaps),first:heaps[0],last:heaps.at(-1)},
    summed_profile_rss_kib:{before:soak.before.summed_rss_kib,after:soak.after.summed_rss_kib,
      caveat:'Includes every simulated client, shared pages can be counted repeatedly; not recording-only cost or a total-memory bound'},
    native_packet_integrity:native.tracks},
  long_repair:{result:repair.result,removed_input_bytes:repair.repair.removed_input_bytes,wall_ms:repair.repair.wall_ms,
    remux:repair.repair.manifest.export.remux,payload_integrity:repair.payload_integrity,bookmarks:repair.bookmark_checks.length},
  crashes:crashes.cases.map(c=>({result:c.result,chunks_before:c.before.chunks,chunks_after:c.after.chunks,
    recovered_duration_ms:c.manifest.duration_ms,packet_timing:c.packet_timing,decoder_clean:!c.decode?.trim()})),
  chrome_cases:chrome.cases.map(c=>({name:c.name,result:c.result})),
  firefox_cases:firefoxCases.cases.map(c=>({name:c.name,result:c.result})),
  firefox_background:firefox.cases.map(c=>({name:c.name,result:c.result,hidden_paint_fps:c.hidden_paint_fps,
    hidden_seconds:(c.during.at-c.before.at)/1000,bookmark_checks:c.bookmark_checks})),
  headed_focus:focus,
  audio_metadata_issue:{native_firefox_gate:firefoxNative.result,tracks:firefoxNative.tracks,
    extra_native_firefox_samples:opus.extra_decoded_samples,extra_native_firefox_ms:opus.extra_decoded_ms,
    generated_complete_opus_cases:compat.cases.filter(c=>!c.cut_bytes&&c.decoded_audio_samples)
      .map(c=>({name:c.name,samples:c.decoded_audio_samples,side_data_differences:c.streams})),
    remediation:'Preserve original Opus decoder delay/end padding through the container layer; do not infer preskip only from first packet PTS'},
  generated_matrix:{result:compat.result,variants:compat.cases.length},bundle,
  checks:{node_tests:12,elixir_precommit_tests:523},
  stop_boundary:'A final headed phase probe after the last video PTS was filtered; production needs an explicit bookmark clamping policy',
  evidence_root:relative(process.cwd(),root)};
const path=process.env.MEDIABUNNY_SUMMARY_PATH||'docs/validation/local-recording-mediabunny-2026-11-29.json';
await writeFile(path,JSON.stringify(report,null,2)+'\n');console.log(report.result+' → '+path);
