import {readdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
const root=resolve(process.env.QUALITY_REPORT_ROOT||'tmp/local-recording-spike/quality-20261130');
const read=async p=>JSON.parse(await readFile(p,'utf8'));
const optional=async p=>{try{return await read(p);}catch(e){if(e.code==='ENOENT')return;throw e;}};
const affinitySummary=a=>a?{date:a.date,pass:a.pass??a.all_threads_pinned,thread_count:a.threads.length,
 masks:[...new Set(a.threads.map(t=>JSON.stringify(t.cpus)))].map(JSON.parse),cpu_max:a['cpu.max'],memory_max:a['memory.max'],memory_current_bytes:a.memory_current_bytes,memory_peak_bytes:a.memory_peak_bytes,memory_events:a['memory.events']}:undefined;
const usec=s=>Number(s?.split('\n').find(x=>x.startsWith('usage_usec '))?.split(' ')[1]);
const cases=[];
for(const entry of await readdir(root,{withFileTypes:true})){
 if(!entry.isDirectory())continue;
 let r;try{r=await read(join(root,entry.name,'quality.json'));}catch(e){if(e.code==='ENOENT')continue;throw e;}
 let v;try{v=await read(join(root,entry.name,'quality-validation.json'));}catch(e){if(e.code!=='ENOENT')throw e;}
 const begin=await optional(join(root,entry.name,'affinity-begin.json'))||await optional(join(root,entry.name,'affinity.json'));
 const end=await optional(join(root,entry.name,'affinity-end.json'));
 const affinityVerified=!!((begin?.pass||begin?.all_threads_pinned)&&end?.pass);
 const recovered=await optional(join(root,entry.name,'quality-recovery.json'));
 const stats=r.manifest?.stats,bytesPerRead=r.quality.readback==='tiny'?1152:r.quality.sourceWidth*r.quality.sourceHeight*4;
 const count=stats?stats.reference_read_bytes/bytesPerRead:0;
 const seconds=r.phases.reduce((n,p)=>n+(p.end_ms-p.begin_ms)/1000,0);
 const cpu=r.phases.reduce((n,p)=>n+(usec(p.resource_end?.cpu)-usec(p.resource_begin?.cpu))/1e6,0);
 cases.push({name:entry.name,browser:r.browser,cameras:r.cameras!==false,camera_audit_begin:r.camera_audit_begin,camera_audit_end:r.camera_audit_end,direct:r.direct,profile:r.quality.profile,readback:r.quality.readback,
  result:v?.result||r.result,content_pass:v?.content_pass,raw_report:join(root,entry.name,'quality.json'),validation_report:v?join(root,entry.name,'quality-validation.json'):undefined,error:r.error||v?.error,
  quality:r.quality,fixture_round:affinityVerified?'Actual thread affinity, quota and memory verified':entry.name.startsWith('ff2-')?'Quota-only; AllowedCPUs not enforced; camera freshness preflight':'exploratory or affinity unqualified',affinity_verified:affinityVerified,affinity_begin:affinitySummary(begin),affinity_end:affinitySummary(end),fixture_affinity_verified:!!(r.fixture_affinity_begin?.pass&&r.fixture_affinity_end?.pass),fixture_thread_counts:{begin:r.fixture_affinity_begin?.threads.length,end:r.fixture_affinity_end?.threads.length},
  interruption:r.interruption,recovery:recovered?{result:recovered.result,scope:recovered.scope,duration_ms:recovered.manifest?.duration_ms,recovery_ms:recovered.recovery_ms,bookmarks:recovered.bookmark_checks?.length,unavailable_bookmarks:recovered.manifest?.bookmarks.filter(b=>b.seek_status==='unavailable').length,full_decode_clean:recovered.decoder==='',error:recovered.error}:undefined,
  camera_warmup:r.camera_warmup,camera_recovery:r.camera_recovery,content_failures:v?.content_failures,implementation_unchanged:r.implementation_unchanged,implementation_sha256:r.implementation_sha256,
  duration_ms:r.manifest?.duration_ms,bytes:r.manifest?.export?.bytes,encoded_fps:v?.encoded_fps,cadence:v?.cadence,
  minimum_steady_fps:v?.cadence.length?Math.min(...v.cadence.map(p=>p.steady_fps)):undefined,
  minimum_transient_fps:v?.cadence.length?Math.min(...v.cadence.map(p=>p.transient_fps)):undefined,
  measured_cpu_seconds_per_wall_second:seconds?cpu/seconds:undefined,
  maximum_sampled_browser_memory_bytes:Math.max(0,...r.phases.flatMap(p=>[p.resource_begin?.memory||0,p.resource_end?.memory||0])),
  reference_samples:count,reference_cpu_ms:stats?.reference_cpu_ms,reference_ms_per_sample:count?stats.reference_cpu_ms/count:undefined,reference_javascript_read_bytes:stats?.reference_read_bytes,
  paint_ms_per_frame:stats?stats.paint_cpu_ms/stats.frames:undefined,reference_equivalence:r.reference_equivalence,raster_proof:r.raster_proof,
  bookmarks:v?.bookmarks,geometry:v?.geometry,source_checks:v?.source_checks,audio:v?.audio,timing:v?.timing,strict_timestamp_pass:v?.strict_timestamp_pass,mono_fold_below_floor:v?.mono_fold_below_floor,soak:v?.soak,
  guest_source_playback_qualified:r.guest_source_playback_qualified});
}
const result={date:new Date().toISOString(),status:'Measured results; failed setup cases and independent gates retained',scope:'Recording lab only; no production recording or release-scope change. Owned local/cross-origin media, real Slippi singles, five actual RTP participants.',
 hardware:{host:'Intel i7-12700KF, approximately 47 GiB physical RAM; not a physical low-end device',firefox:'ff/ff2: 400% CPU quota and 3 GiB, requested affinity not enforced. ff3: explicit taskset CPUs 0–3 (two P cores/four threads), 400% quota and 3 GiB; actual thread masks verified.',chrome:'ch2: explicit taskset CPUs 16–17 (two E cores), CPU quota 200%, browser memory max 2 GiB; actual thread masks verified.',guests:'ff2/ff3/ch2: separate browser, server, PulseAudio and Xvfb pinned to CPUs 4–15. Only ff3/ch2 recording hosts have verified separate CPU affinity.',scheduling:'One host performance recording at a time; offline file validation runs between recordings; no forced GC',affinity_correction:'User systemd scopes enforce CPUQuota/MemoryMax but lack cpuset delegation. AllowedCPUs configuration did not constrain threads. Historical physical-core claims are retracted; quota-only evidence retained.'},
 methodology:{dwell_seconds:12,transient_seconds:3,steady_seconds:9,preset_gates:'30 fps profiles retain the >24 encoded fps floor; new 24 fps profiles require >22 encoded fps. Both transient and steady gates are reported.',reference_sampling:'Same 24×12 RGB locations. Tiny mode copies exact pixel coordinates into a scratch canvas; JavaScript readback bytes do not measure hidden GPU/driver transfers.',accuracy:'Actual encoded pictures, source/camera counters, reference geometry, all voice/source pilots, fresh-file bookmarks, native-SVG raster comparison. Event timestamps never rescaled.'},
 dependencies:{new_npm_or_hex:[],external_infrastructure:'Already installed PulseAudio/Xvfb/systemd/Python; test drivers and independent decoders use Node/FFmpeg.'},checks:await optional(join(root,'validation-checks.json')),cases,
 limitations:['These budgets do not establish whole-system RAM minima or qualify physical older CPUs/GPUs/storage/WAN.','Firefox guest source delivery remains separately unqualified; incoming conference RTP is required.','Native equal timestamps and stereo-to-mono compatibility are reported separately; this spike does not rewrite packet timestamps or fix Opus encoding.','Actual YouTube audiovisual export and required permissions remain unqualified.','No camera-quality reduction, encoder migration, hardware-encoder guarantee or Slippi renderer rewrite is part of this spike.']};
await writeFile(process.env.QUALITY_REPORT_PATH||'docs/validation/local-recording-quality-2026-11-30.json',JSON.stringify(result,null,2)+'\n');
console.log(cases.map(c=>({name:c.name,result:c.result,steady:c.minimum_steady_fps,transient:c.minimum_transient_fps,reference_ms:c.reference_ms_per_sample,cpu:c.measured_cpu_seconds_per_wall_second})));
