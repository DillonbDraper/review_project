import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(process.argv[2]),r=JSON.parse(await readFile(join(root,'youtube-recording.json'),'utf8'));
const validation=JSON.parse(await readFile(join(root,'youtube-recording-validation.json'),'utf8'));
const ownership=JSON.parse(await readFile(join(root,'ownership.json'),'utf8'));
assert.equal(r.result,'captured-awaiting-validation');assert.equal(validation.result,'pass');assert.equal(ownership.result,'pass');
const nodeLog=await readFile(join(root,'node-tests.log'),'utf8'),mixLog=await readFile(join(root,'precommit.log'),'utf8');
assert.match(nodeLog,/tests 108/);assert.match(nodeLog,/fail 0/);assert.match(mixLog,/Result: 523 passed/);
const sourceNames=['youtube-recording-harness.mjs','youtube-recording-runner.mjs','validate-youtube-recording.mjs','workspace-capture.mjs','source-adapters.mjs','recorder.mjs','mediabunny-remux.mjs'];
const hashes=Object.fromEntries(await Promise.all(sourceNames.map(async n=>[n,createHash('sha256').update(await readFile(join('scripts/local_recording_spike',n))).digest('hex')])));
const output={date:new Date().toISOString(),result:'pass',scope:r.scope,actual_youtube_recorded:true,production_ready:false,
  browser:r.browser,participants:r.participants,source:r.attribution,embed:r.embed,capture:r.capture,
  export:{video:r.download.video,sidecar:r.download.manifest,bytes:r.manifest.export.bytes,duration_ms:r.manifest.duration_ms,
    quality:r.manifest.quality,remux:r.manifest.export.remux},
  phases:r.phases.map(p=>({label:p.label,begin_ms:p.begin_ms,end_ms:p.end_ms,paint_fps:p.paint_fps,
    expected_source_audio:p.source_audio_expected,source_begin:p.source_begin,samples:p.samples,live_reference:p.live_reference})),
  validation,bookmarks:r.bookmark_checks,source_timeline:r.manifest.source_timeline,implementation_sha256:hashes,
  new_dependencies:[],additional_library_patches:[],verification:{javascript_tests:108,elixir_tests:523,mix_precommit:'pass',
    capture_services_stopped:ownership.owned_processes_stopped,private_audio_backend_verified:!!ownership.audio_backend,
    private_audio_backend_note:ownership.audio_backend?'Private backend readiness checked.':'Later audit found the private PulseAudio launcher exited on a D-Bus name collision. Native tab-capture audio and the saved-media checks passed; private OS audio routing was not established by this run. Launcher now verifies readiness; no new YouTube capture is claimed.',
    project_postgres:'Started existing development service for test; left running.'},
  earlier_attempts:[{path:'tmp/local-recording-spike/youtube-recording-20261201/run-1',result:'setup-fail',reason:'Existing development PostgreSQL was stopped; no capture started.'},
    {path:'tmp/local-recording-spike/youtube-recording-20261201/run-2',result:'captured-audio-validation-fail',
      reason:'Coarse sinusoid subtraction leaked discussion pilots; natural quiet movie passage after focus also invalidated the audible-source stimulus. Original file, first failed gate and fixed-notch diagnostic retained.'},
    {path:'tmp/local-recording-spike/youtube-recording-20261201/run-3',result:'captured-screenshot-validation-fail',
      reason:'The test mixed viewport DOM bounds with a clipped CDP screenshot after page scrolling. The export shows the complete movie while its reference includes a strip above the player. Fixed by capturing the viewport and independently cropping it with DOM bounds; original failed check retained.'},
    {path:'tmp/local-recording-spike/youtube-recording-20261201/run-4',result:'reference-assertion-fail',
      reason:'Reference driver compared devicePixelRatio exactly to 1; Chrome reports 0.9999999767. Changed only that scale precondition to a 1e-4 floating-point epsilon; media-quality thresholds unchanged.'}],
  fixture_setup_recovery:(await readFile(join(root,'capture.log'),'utf8')).includes('Fixture recovery:')?'Normal idle workspace reload after existing Hologram navigation race; no capture active.':null,
  limits:['Short two-person Chrome/Linux/X11 test on the unrestricted desktop; no weak-machine, five-person, long-session or other-browser qualification.',
    'Native source rectangle is about 600x338 at acquisition, scaled into the 1280x720 composite; not native-resolution YouTube export.',
    'Twenty seconds with another tab focused; no OS sleep, minimized-window or universal background-playback guarantee.',
    'No ads, DRM, buffering/network-fault, real speech or quantitative source A/V pulse qualification.',
    'No source-switch matrix or fresh crash recovery in this particular real-YouTube run.',
    'No YouTube written approval obtained; platform review, commercial/product policy and first-release exclusion remain unchanged.'],
  evidence:{root,report:join(root,'youtube-recording.json'),validation:join(root,'youtube-recording-validation.json'),ownership:join(root,'ownership.json')},
  screenshot:'docs/validation/youtube-recording-2026-12-01.png'};
await writeFile('docs/validation/youtube-recording-2026-12-01.json',JSON.stringify(output,null,2));
console.log(JSON.stringify({result:output.result,duration_ms:output.export.duration_ms,bytes:output.export.bytes,bookmarks:output.bookmarks.length,
  minimum_encoded_fps:Math.min(...validation.phases.map(p=>p.encoded_fps)),background:validation.background},null,2));
