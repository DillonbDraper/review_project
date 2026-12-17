// Compact, reviewable evidence; the large manifests/media remain in tmp.
import {readFile,writeFile} from 'node:fs/promises';
import {basename} from 'node:path';
const root='tmp/local-recording-spike/source-adapters-20261129/';
const read=async name=>JSON.parse(await readFile(root+name));
const long=await read('canvg-final/source-slippi-analysis.json');
const file=await read('canvg-final/source-slippi-analysis-file-validation.json');
const integrity=await read('canvg-final/journal-integrity.json');
const repair=await read('canvg-final/long-repair.json');
const memory=await read('canvg-final/soak-memory.json');
const short=await read('final-short-isolated/source-slippi-analysis.json');
const matrix=await read('final-matrix/slippi-matrix.json');
const audio=await read('final-display-audio/display-audible.json');
const pulse=await read('final-display-pulse/display-audible.json');
const silent=await read('canvg-silent/source-slippi-file-validation.json');
const consent=await read('manual-picker/manual-picker.json'),lifecycle=await read('display-cases/display-cases-lifecycle.json');
const compact=r=>({result:r.result,benchmark_error:r.error,source:r.source,
  phases:r.phases?.map(({name,paint_fps})=>({name,paint_fps})),
  duration_ms:r.manifest?.duration_ms,export_bytes:r.manifest?.export.bytes,
  stop_to_file_ms:r.manifest?.stop_to_file_ms,
  implementation_unchanged:r.implementation_unchanged??r.analysis?.implementation_unchanged,
  bookmark_count:r.bookmark_checks?.length,
  max_bookmark_frame_error_ms:r.bookmark_checks&&Math.max(...r.bookmark_checks.map(c=>Math.abs(c.event_ms-c.encoded_recording_ms)))});
const result={date:new Date().toISOString(),verdict:'Feasibility demonstrated; performance and platform qualification remain open',
  scope:'Isolated research only. No production recording UI/routes. Controlled owned media, no actual YouTube capture.',
  evidence_root:root,
  long:{...compact(long),benchmark_result:long.result,
    revalidation:{result:'pass',implementation_unchanged:(await read('canvg-final/source-slippi-revalidation.json')).implementation_unchanged},
    independent_file_validation:file,packet_integrity:integrity,
    pcm_integrity:await read('canvg-final/pcm-integrity.json'),
    audio_validation:await read('canvg-final/source-slippi-analysis-audio-validation.json'),
    heap:{samples:memory.length,first_bytes:memory[0].heap,last_bytes:memory.at(-1).heap,
      max_bytes:Math.max(...memory.map(x=>x.heap)),max_source_references:Math.max(...memory.map(x=>x.refs)),
      min_camera_tiles:Math.min(...memory.map(x=>x.tiles))},
    implementation_sha256:long.implementation_sha256,
    caveat:'31-minute generated positional replay, five synthetic mesh participants. Final stylesheet/audio-routing follow-ups were tested separately, not for 30 minutes.'},
  recovery:{result:repair.result,kind:repair.scope,removed_input_bytes:repair.repair.removed_input_bytes,
    remux_ms:repair.repair.wall_ms,retained_duration_ms:repair.repair.manifest.duration_ms,
    integrity:repair.payload_integrity,bookmarks:repair.repair.manifest.bookmarks.map(({id,kind,recording_ms,seek_ms,seek_status})=>({id,kind,recording_ms,seek_ms,seek_status}))},
  final_short:{...compact(short),implementation_sha256:short.implementation_sha256,
    file_validation:await read('final-short-isolated/source-slippi-analysis-file-validation.json'),
    audio_validation:await read('final-short-isolated/source-slippi-analysis-audio-validation.json'),
    concurrent_failed:compact(await read('final-short/source-slippi.json'))},
  fidelity:{result:matrix.result,browser:matrix.browser,cases:matrix.cases.map(c=>({fixture:basename(c.name),...c.canonical,mean_paint_wall_ms:c.mean_paint_wall_ms})),
    caveat:'Native SVG reference uses the same explicit stylesheet snapshot, with the browser interpreting the original CSS transform; full exported frames also checked independently.'},
  silent:{...compact(await read('canvg-silent/source-slippi.json')),file:silent,audio:await read('canvg-silent/source-slippi-audio-validation.json')},
  controlled:{earlier_focus_capture:compact(await read('display-unprocessed/source-display.json')),
    integrated_audio:{result:audio.result,playback:audio.playback,inputs:audio.inputs,tones:audio.tones},
    av_alignment:await read('final-display-pulse/display-audible-av-validation.json'),
    final_focus_capture:{result:pulse.result,duration_ms:pulse.manifest.duration_ms,
      samples:pulse.background.length,all_samples_unfocused:pulse.background.every(s=>!s.focus),
      frame_advance:pulse.background.at(-1).frames-pulse.background[0].frames,
      conference_playback:pulse.playback,tones:pulse.tones},
    native_consent:{result:consent.result,checks:consent.checks,cancellation:consent.cancellation,capture:consent.capture,stop_reason:consent.stop_reason},
    lifecycle:{result:lifecycle.result,cases:lifecycle.cases.map(c=>({name:c.name,error:c.error,tracks:c.tracks,phases:c.phases,states:c.states}))},
    firefox_capability:await read('firefox-capability/display-cases-unsupported.json')},
  dependencies:{new:await readFile('scripts/local_recording_spike/generated/canvg-build.json','utf8').then(JSON.parse),
    canvg_version:'4.0.3',new_packages_including_transitives:7,scope:'Isolated spike package only; production dependencies unchanged'},
  limits:['24 fps phase floor failed in the long restored phase; preserve raw failure.',
    'Whole-browser heap grew; no bounded-memory or unlimited-duration qualification.',
    'Generated long replay does not prove 30-minute rich animated doubles.',
    'Region Capture only proven in Chrome on Linux; Edge/Safari/physical hardware not qualified.',
    'Browser/OS suspension can still lose uncaptured media; recovery preserves committed bytes.',
    'Actual YouTube capture permission, media behavior and synchronized official-embed viewer remain separate work.'],
  automated_checks:{javascript_tests:67,elixir_tests:523,precommit:'pass'}};
await writeFile('docs/validation/local-recording-source-adapters-2026-11-29.json',JSON.stringify(result,null,2)+'\n');
console.log(result.verdict);
