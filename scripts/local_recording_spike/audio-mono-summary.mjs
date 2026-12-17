import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(process.argv[2]||'tmp/local-recording-spike/mono-compat-20261201');
const get=async p=>JSON.parse(await readFile(join(root,p),'utf8'));
const original=await get('original-decoder-phase.json'),short=await get('short-1/report-validation-v6.json'),long=await get('long-1/report-validation.json'),solo=await get('solo-3/report-validation.json');
const calls=await Promise.all(['app-5','app-6'].map(async name=>({name,report:await get(name+'/audio-mono-app.json'),ownership:await get(name+'/ownership.json')})));
assert.equal(short.result,'pass');assert.equal(long.result,'pass');assert.equal(solo.result,'pass');
for(const c of calls){assert.equal(c.report.result,'pass');assert.equal(c.ownership.result,'pass');assert(c.ownership.audio_backend);}
const nodeLog=await readFile(join(root,'node-tests.log'),'utf8'),mixLog=await readFile(join(root,'precommit.log'),'utf8');
assert.match(nodeLog,/tests 108/);assert.match(nodeLog,/fail 0/);assert.match(mixLog,/Result: 523 passed/);
const sources=['recording-audio.mjs','recorder.mjs','audio-mono-bench.mjs','audio-phase-worklet.mjs','audio-mono-runner.mjs','audio-mono-validate.mjs','audio-mono-app-harness.mjs','audio-mono-app-runner.mjs'];
const hashes=Object.fromEntries(await Promise.all(sources.map(async n=>[n,createHash('sha256').update(await readFile(join('scripts/local_recording_spike',n))).digest('hex')])));
const compact=study=>study.browsers.map(b=>({kind:b.kind,version:b.version,cases:b.cases.map(c=>({label:c.label,channels:c.channels,bitrate:c.bitrate,
 duration_ms:c.remux.duration_ms,last_audio_timestamp_s:c.last_audio_timestamp_s,sampled_windows:c.checks.length,last_checked_s:c.checks.at(-1).at_s,
 mono_host_min:c.mono_host_min,mono_guest_min:c.mono_guest_min,mono_fold_pass:c.mono_fold_pass,source_present:c.source_present,stereo_separation_pass:c.stereo_separation_pass,
 native_packets_timestamps_decoder_config_and_trimming_preserved:c.packet_payloads_timestamps_config_and_side_data_preserved,decoded_audio_pcm_unchanged:c.native_pcm_hash===c.remux_pcm_hash,
 mono_upmixed_stereo:c.mono_upmixed_stereo}))}));
const output={date:new Date().toISOString(),result:'mono-candidate-pass-stereo-policy-open',mono_candidate_pass:true,stereo_fix_proven:false,production_ready:false,
  solution:'Set the recording destination to one explicit speaker-interpreted channel before native encoding. Opt-in researchOptions.audioChannels=1; default remains stereo.',
  tradeoff:'Shared stereo sources are folded to mono; spatial information and genuinely antiphase source components can be lost during that fold.',
  original_archive_decoder_control:original,short_controls:compact(short),eleven_minute_controls:compact(long),mono_only_verified_backend:compact(solo),
  encoder_control_limit:'The controlled stereo-128 and stereo-256 cases also pass; they do not reproduce the archived source/mix failure and do not establish a higher-bitrate stereo fix.',
  long_backend_limit:'The long generated-PCM encoder comparison did not establish OS routing: its unused private PulseAudio launcher exited on a D-Bus collision. Pre-encoder PCM and decoded encoded files were independently checked. Later standalone and full-application cases use a verified private backend.',
  application:calls.map(c=>({name:c.name,browser:c.report.browser,participants:c.report.participants,cameras:false,result:c.report.result,
    scope:c.report.scope,duration_ms:c.report.manifest.duration_ms,audio_channels:c.report.manifest.audio_channels,audio_sample_rate:c.report.manifest.audio_sample_rate,
    voice_checks:c.report.audio,bookmark_count:c.report.bookmarks.length,max_event_frame_error_ms:Math.max(...c.report.bookmarks.map(b=>Math.abs(b.encoded_recording_ms-b.event_ms))),
    file:c.report.download.video,sidecar:c.report.download.manifest,verified_private_audio_backend:true,capture_processes_stopped:c.ownership.owned_processes_stopped})),
  final_source_sha256:hashes,new_dependencies:[],additional_library_patches:[],
  verification:{javascript_tests:108,elixir_tests:523,mix_precommit:'pass'},
  failed_attempts:[{path:'app-1',reason:'All-Firefox RTP fixture did not become ready; no capture.'},
    {path:'app-2',reason:'Unverified private audio process had exited; pitch/timeline mismatch and bookmark failure retained.'},
    {path:'app-3',reason:'Unverified private audio process had exited; recording-start timeout retained.'},
    {path:'app-4',reason:'Native-rate diagnostic with unavailable private audio backend; recording-start timeout retained, candidate removed.'},
    {path:'solo-2',reason:'Driver ended with code 143 before exporting/finishing its report. Only its verified owned processes were cleaned up; not counted as a pass.'},
    {path:'short-1/validation*.log',reason:'Validator setup fixes: container language tags, decimal duration syntax, per-track interleaving, and actual first/last audio bounds. Earlier failures retained; v6 is the completed file validation.'}],
  limits:['No real microphone/speech intelligibility, physical mono speaker/headphones, platform/hardware or long full-call qualification.',
    'No exact rerun of the historical window/OS-loopback mix; the original stereo cancellation mechanism remains unconfirmed.',
    'Mono prevents output-channel cancellation; it cannot recover audio already cancelled upstream or preserve stereo source information.',
    'The five-person application case excludes webcams and does not qualify guest source-file delivery.',
    'Original failed files remain unchanged; this is a new-recording option, not a lossless repair of archived stereo files.'],
  evidence:{root,original:join(root,'original-decoder-phase.json'),short:short.input,long:long.input,solo:solo.input}};
await writeFile('docs/validation/local-recording-mono-audio-2026-12-01.json',JSON.stringify(output,null,2));
console.log(JSON.stringify({result:output.result,long:output.eleven_minute_controls,calls:output.application.map(c=>({participants:c.participants,result:c.result,bookmarks:c.bookmark_count,channels:c.audio_channels}))},null,2));
