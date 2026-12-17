// Compact evidence index; detailed reports and failed attempts stay untouched.
import {readFile,writeFile,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const root=resolve(process.argv[2]||'tmp/local-recording-spike/firefox-compat-20261201');
const read=async file=>{try{return JSON.parse(await readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
const out={date:new Date().toISOString(),scope:'Firefox recording compatibility research; no production recording feature',root,
 hardware:{host:'Intel i7-12700KF; simulated browser budget, not a measured low-end laptop',browser_cpus:[0,1,2,3],physical_cores:2,hardware_threads:4,cpu_quota_percent:400,memory_limit_gib:3,fixture_cpus:'4-15'},
 audio_scope:'Private Firefox browser-instance playback sink and monitor; separate Chrome guest playback sink. Per-tab audio isolation is not established.',
 dependencies_added:[],cases:[]};
for(const entry of await readdir(root,{withFileTypes:true})){
 if(!entry.isDirectory())continue;const dir=join(root,entry.name),owned=await read(join(dir,'ownership.json'));if(!owned)continue;
 const r=await read(join(dir,owned.mode==='youtube'?'youtube-recording.json':'quality.json'));
 const v=await read(join(dir,owned.mode==='youtube'?'youtube-recording-validation.json':'quality-validation.json'));
 const driverResult=r?.result==='running'&&owned.result!=='running'?'interrupted-before-final-driver-report':r?.result;
 const row={name:entry.name,mode:owned.mode,runner_result:owned.result,driver_result:driverResult,validation_result:v?.result,
  report:r?join(dir,owned.mode==='youtube'?'youtube-recording.json':'quality.json'):null,
  validation:v?join(dir,owned.mode==='youtube'?'youtube-recording-validation.json':'quality-validation.json'):null,
  error:r?.error||owned.error,budget_pass:r?.budget_audit?.pass,owned_processes_stopped:owned.owned_processes_stopped||false};
 if(r?.manifest){row.duration_ms=r.manifest.duration_ms;row.capture_mode=r.manifest.capture_mode;row.engine=r.manifest.engine_audit;
  row.timestamp_repair=r.manifest.export?.remux?.timestamp_repair;row.bookmarks=v?.bookmarks;row.audio_channels=r.manifest.audio_channels;}
 if(v?.cadence?.length){row.encoded_transient_min_fps=Math.min(...v.cadence.map(p=>p.transient_fps));row.encoded_steady_min_fps=Math.min(...v.cadence.map(p=>p.steady_fps));
  row.directed_source_type_edges=[...new Set(r.transitions.map(t=>t.from+'->'+t.to))];row.content_pass=v.content_pass;row.strict_timestamps=v.strict_timestamp_pass;}
 if(v?.source_cadence?.length){row.source_transient_min_fps=Math.min(...v.source_cadence.map(p=>p.transient.distinct_source_fps));row.source_steady_min_fps=Math.min(...v.source_cadence.map(p=>p.steady.distinct_source_fps));}
 if(v?.audio?.length&&v.audio[0].host_mono)row.minimum_host_mono_amplitude=Math.min(...v.audio.map(a=>a.host_mono.amplitude));
 if(owned.mode==='youtube'&&r){row.video_id=r.video_id;row.same_window_tab=r.same_window_tab;row.background=v?.background;row.saved_phase_min_fps=v?.phases?.length?Math.min(...v.phases.map(p=>p.encoded_fps)):null;row.attribution=r.attribution;}
 const affinity=await read(join(dir,'affinity-capture-end.json'));if(affinity){row.peak_memory_gib=affinity.memory_peak_bytes/1024**3;row.memory_events=affinity['memory.events'];}
 out.cases.push(row);
}
const repaired=await read(join(root,'youtube-4/repaired/youtube-recording-validation.json'));
if(repaired)out.earlier_repaired_youtube={result:repaired.result,report:join(root,'youtube-4/repaired/youtube-recording-validation.json'),note:'Functionality proof only; original capture had an escaped thread. Later youtube-9 qualifies the hardware budget.',bookmarks:repaired.bookmarks};
await writeFile('docs/validation/local-recording-firefox-compatibility-2026-12-01.json',JSON.stringify(out,null,2));
console.log(out.cases.map(c=>[c.name,c.validation_result||c.driver_result||c.runner_result,c.budget_pass]));
