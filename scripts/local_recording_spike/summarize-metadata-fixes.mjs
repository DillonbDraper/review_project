import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const root=process.env.RECORDING_FIX_EVIDENCE_ROOT||'tmp/local-recording-spike/metadata-fixes-20261129';
const read=async name=>JSON.parse(await readFile(join(root,name),'utf8'));
const [native,compat,chrome,firefox,chromeFrames,firefoxFrames,freshFirefox,long,build]=await Promise.all([
  read('native-final/native-metadata.json'),read('compatibility-final/compatibility.json'),read('chrome-verified/end-bookmarks.json'),
  read('firefox/end-bookmarks.json'),read('chrome-verified/end-bookmarks-validation.json'),read('firefox/end-bookmarks-validation.json'),
  read('firefox/journal-integrity.json'),read('native-final/bookmark-recheck-absolute-paths.json'),
  readFile('scripts/local_recording_spike/generated/build.json','utf8').then(JSON.parse)]);
for(const r of [native,compat,chrome,firefox,chromeFrames,firefoxFrames,freshFirefox,long])assert.equal(r.result,'pass');
const bookmarkSummary=(capture,frames)=>({browser:capture.browser,normal_events:capture.normal.manifest.bookmarks.length,
  late_events:frames.events,actual_final_frame_clock_ms:frames.final_encoded_frame_clock_ms,
  recovered_events:capture.recovery.manifest.bookmarks.length,unavailable_controls:capture.recovery.unavailable.length,
  normal_capture_end_ms:capture.normal.manifest.capture_duration_ms,normal_media_end_ms:capture.normal.manifest.duration_ms});
const report={date:new Date().toISOString(),result:'both-issues-addressed-in-spike',
  user_decision:'Keep saved bookmarks whose crash-lost media is unavailable; disable their seek target and preserve original timestamps.',
  library:{version:'1.66.5',local_patch:build.patch,bundle_sha256:build.bundle_sha256,esbuild_version:build.esbuild_version,changes:build.changes,
    installed_package_unchanged:true,upstream_status:'Local research patch; no upstream issue or PR was submitted.'},
  audio:{native_cases:native.cases.map(c=>({name:c.name,packets:c.tracks,original_pcm:c.original_pcm,remuxed_pcm:c.remuxed_pcm,
    full_decode_clean:c.decoder==='',remux_ms:c.remux_ms})),generated_variants:compat.cases.length,
    generated_complete_audio:compat.cases.filter(c=>c.decoded_audio_samples).map(c=>({name:c.name,samples:c.decoded_audio_samples,decoded_pcm_identical:c.decoded_pcm_identical})),
    fresh_firefox_packet_and_trim_metadata:freshFirefox.tracks},
  bookmarks:{chrome:bookmarkSummary(chrome,chromeFrames),firefox:bookmarkSummary(firefox,firefoxFrames),
    preserved_long_recording:{checks:long.checks.length,max_event_to_frame_ms:Math.max(...long.checks.map(c=>Math.abs(c.event_ms-c.encoded_recording_ms)))}},
  validation:{node_tests:15,mix_precommit_elixir_tests:523,
    capture_scope:'Preserved 30-minute and headed captures remuxed and fully decoded; fresh short browser captures for bookmark semantics. No additional 30-minute capture rerun.',
    limitations:['Patch is pinned and locally maintained until an upstream equivalent is adopted.','Padded laced blocks are refused.','No new Edge/Safari, physical-device or representative hardware acceptance.','No browser/OS suspension workaround.','No MP4 crash repair.']},
  evidence_root:root};
const path='docs/validation/local-recording-metadata-fixes-2026-11-29.json';await writeFile(path,JSON.stringify(report,null,2)+'\n');console.log(report.result+' → '+path);
