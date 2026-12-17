// Evidence index for the RECORDING_GAPS.md follow-up (items 1-4). Reads saved
// reports only; failed attempts are listed alongside passing ones.
// Usage: node scripts/local_recording_spike/summarize-gap-fixes.mjs
import {readFile,writeFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
const read=async file=>{try{return JSON.parse(await readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
const compat=resolve('tmp/local-recording-spike/firefox-compat-20261201'),stereo=resolve('tmp/local-recording-spike/stereo-crossgraph-20261201');
const cases=(process.env.GAP_CASES||'probe-baseline-1,probe-baseline-2,fd60-1,track-1,fd30-1,long-1,layout-1,layout-2,layout-3,prewarm-1,fdlocal-1,final-1,avsync-1,avsync-2,avsync-3,avsync-4,avsync-legacy-1,avsync-5,long-2,avsync-6,avsync-7,avsync-legacy-2,avsync-legacy-3,warm-1,cold-1,warm-2,cold-2,cold-legacy-1').split(',');
const round=x=>x==null?null:Math.round(x*100)/100;
const out={date:new Date().toISOString(),scope:'Research follow-up to RECORDING_GAPS.md items 1-4; no production recording feature',
 hardware:'i7-12700KF; Firefox budget CPUs 0-3 (two P cores/four threads), 400% quota, 3 GiB; helpers CPUs 4-15; stereo bench CPUs 16-19',
 dependencies_added:[],stereo:{},compat_cases:[]};
// Item 4: archived failure plus controlled cross-window reproduction.
const archived=await read(join(stereo,'archived-a3ea3b87-phase.json'));
if(archived)out.stereo.archived_failure={file:archived.file,
 host_pilot_440:archived.rows.map(r=>({at_s:r.at_s,phase_degrees:round(r.pilots[440].phase_difference_degrees),mono_ratio:round(r.pilots[440].mono_ratio)})),
 loopback_voice_660_max_abs_phase:Math.max(...archived.rows.map(r=>Math.abs(r.pilots[660].phase_difference_degrees))),
 note:'Host pilot slips between channels in 13.2-degree (4-sample) steps; loopback-routed voice and source stay at 0 degrees.'};
for(const name of (await readdir(stereo,{withFileTypes:true})).filter(d=>d.isDirectory()).map(d=>d.name)){
 const r=await read(join(stereo,name,'report.json'));if(!r)continue;
 out.stereo[name]={result:r.result,seconds:r.seconds,load:r.load??0,browser:r.browser,findings:r.findings,summary:r.summary,report:join(stereo,name,'report.json')};
}
for(const name of cases){
 const dir=join(compat,name),owned=await read(join(dir,'ownership.json'));if(!owned)continue;
 const r=await read(join(dir,'quality.json')),v=await read(join(dir,'quality-validation.json')),lv=await read(join(dir,'quality-long-validation.json')),rec=await read(join(dir,'quality-recovery.json')),av=await read(join(dir,'quality-av-sync.json'));
 const opts=r?.manifest?{engine:r.manifest.engine_audit?.engine,composition_clock:r.manifest.composition_clock,capture_mode:r.manifest.capture_mode}:{};
 const row={name,runner_result:owned.result,driver_result:r?.result,validation_result:v?.result??lv?.result??null,error:(owned.error||r?.error||'').slice(0,600)||null,budget_pass:r?.budget_audit?.pass??null,...opts,
  capture_settings:r?.capture?.settings??null,source_resolution:r?.source_resolution??null,crop_metrics:r?.native_diagnostics?.metrics??null};
 // Captured source size per embedded phase (median of per-second samples).
 const median=xs=>xs.length?xs.sort((a,b)=>a-b)[Math.floor(xs.length/2)]:null;
 const crops=(r?.phases||[]).filter(p=>p.kind==='embedded').map(p=>({label:p.label,width:median(p.samples.filter(x=>x.crop).map(x=>x.crop.width)),height:median(p.samples.filter(x=>x.crop).map(x=>x.crop.height)),samples:p.samples.filter(x=>x.crop).length}));
 if(crops.some(c=>c.samples))row.embedded_crop=crops;
 if(r?.prewarmed_embed)row.prewarmed_embed=r.prewarmed_embed;
 if(r?.warm_embeds)row.warm_embeds=r.warm_embeds;
 if(v?.cadence?.length){
  row.content_pass=v.content_pass;row.strict_timestamps=v.strict_timestamp_pass;row.nominal_ceiling_pass=v.nominal_ceiling_pass;row.bookmarks=v.bookmarks;
  row.phases=v.cadence.map((p,i)=>({label:p.label,paint_fps:round(p.paint_fps),encoded:[round(p.transient_fps),round(p.steady_fps)],saved_distinct_source:[round(v.source_cadence[i].transient.distinct_source_fps),round(v.source_cadence[i].steady.distinct_source_fps)]}));
  row.weakest_saved_source_transient=Math.min(...v.source_cadence.map(p=>p.transient.distinct_source_fps));row.weakest_saved_source_steady=Math.min(...v.source_cadence.map(p=>p.steady.distinct_source_fps));
  row.voice_interchannel_min_mono_ratio=v.audio?.[0]?.interchannel?Math.min(...v.audio.flatMap(a=>Object.values(a.interchannel).map(x=>x.mono_ratio))):null;
 }
 const stage=x=>({fixture_presented_fps:round(x.source_presented_fps),capture_callbacks_fps:round(x.capture_delivered.callbacks_per_second),
  capture_distinct_fps:round(x.capture_delivered.distinct_per_second),composited_distinct_fps:round(x.composited.distinct_per_second),
  capture_skipped:x.capture_delivered.skipped_source_pictures,composited_skipped:x.composited.skipped_source_pictures});
 if(v?.delivery_cadence)row.stage_split=v.delivery_cadence.map(d=>({label:d.label,transient:stage(d.transient),steady:stage(d.steady)}));
 if(lv)row.long={result:lv.result,failures:lv.failures,gates:lv.gates,measurements:{...lv.measurements,intervals:lv.measurements?.intervals,voice_interchannel:undefined,av_sync:lv.measurements?.av_sync&&{...lv.measurements.av_sync,series:undefined}},recovery:rec&&{result:rec.result,recovery_ms:rec.recovery_ms,journal:rec.journal}};
 // A/V-sync soaks (item 3 clock fix): audio clock, sync and the clock's own drift record.
 if(av)row.av_sync={result:av.result,failures:av.failures,audio_clock:av.measurements.audio_clock,gates:av.gates,sync:av.measurements.av_sync&&{...av.measurements.av_sync,series:undefined},measured_clock_drift:av.measurements.measured_clock_drift,in_composite_bookmarks:av.measurements.in_composite_bookmarks,reopen:av.measurements.reopen};
 const clock=r?.manifest?.media_clock??rec?.manifest?.media_clock;if(clock)row.media_clock={...clock,offset_change_trace:undefined};
 out.compat_cases.push(row);
}
await writeFile('docs/validation/local-recording-gap-fixes-2026-12-01.json',JSON.stringify(out,null,2));
console.log(out.compat_cases.map(c=>[c.name,c.validation_result||c.driver_result||c.runner_result,c.weakest_saved_source_transient,c.weakest_saved_source_steady]));
