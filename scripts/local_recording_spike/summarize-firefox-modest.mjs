// Keep small, committed verdicts linked to the retained raw research evidence.
import {readFile,writeFile} from 'node:fs/promises';
const root='tmp/local-recording-spike/firefox-modest-20261130/';
const read=async path=>JSON.parse(await readFile(path,'utf8'));
async function capture(folder,name,{scope,profile}={}){
 const path=root+folder+'/'+name+'.json',r=await read(path),m=r.manifest||r.download?.meta;
 const checks={};
 let encoded;
 try{encoded=await read(root+folder+'/encoded-phase-rates.json');}catch(e){if(e.code!=='ENOENT')throw e;}
 for(const [label,file] of Object.entries({file:name+'-file-validation.json',audio:name+'-audio-validation.json',native_packets:'journal-integrity.json',damaged_tail:'long-repair.json',focus_soak:name+'-soak-validation.json',content:name+'-content-validation.json'})){
  try{const c=await read(root+folder+'/'+file);checks[label]={result:c.result,raw_report:root+folder+'/'+file,error:c.error,encoded_fps:c.encoded_fps,phase_rates:c.phase_rates,packet_timing:c.packet_timing||c.timing,strictly_increasing_timestamps:c.strictly_increasing_timestamps,mono_fold_below_floor:c.mono_fold_below_floor,tracks:c.tracks,video:c.video?.encoded_fps?c.video:undefined};}catch(e){if(e.code!=='ENOENT')throw e;}
 }
 const encodedFailure=['fail','quality-fail'].includes(encoded?.result)||checks.content?.phase_rates?.some(p=>p.encoded_fps<=24);
 return {raw_report:path,result:encodedFailure?'quality-fail':Object.values(checks).some(c=>c.result==='fail')?'qualification-incomplete':r.result,live_capture_result:r.result,encoded_phase_rates:encoded,scope:scope||r.scope,hardware_profile:profile||r.hardware_profile||r.hardware?.profile,
  browser:r.browser,participants:r.participants,quality_failures:r.quality_failures,error:r.error,
  implementation_unchanged:r.implementation_unchanged,duration_ms:m?.duration_ms,bytes:m?.export?.bytes,
  phases:r.phases?.map(p=>({name:p.label||p.name,fps:p.paint_fps??p.fps,hidden:p.hidden})),
  source_transitions:r.transitions?.map(t=>t.from+'->'+t.to),
  bookmarks:r.bookmark_checks?.length,max_bookmark_event_frame_error_ms:r.bookmark_checks?.length?Math.max(...r.bookmark_checks.map(b=>Math.abs(b.encoded_recording_ms-b.event_ms))):undefined,
  guest_source_playback_qualified:r.guest_source_playback_qualified,
  focus_trial:r.focus_trial,soak:r.soak?{seconds:r.soak.seconds,fps:r.soak.fps,samples:r.soak.samples.length,
   unfocused_samples:r.soak.samples.filter(s=>s.focus===false).length}:undefined,
  policy:r.policy,source_counter_checks:r.source_checks,other_tab:r.other_tab,missing_region:r.missing_region,restored:r.restored,checks};
}
const report={date:new Date().toISOString(),scope:'Isolated research. Owned local/cross-origin media, real Slippi singles and synthetic conference devices over actual RTP; no YouTube audiovisual export.',
 verdict:'Firefox capture is technically feasible with direct adapters or explicit window/OS-loopback capture. Constrained performance is conditional; retain all quality and memory failures.',
 host:'Intel i7-12700KF, approximately 47 GiB RAM; CPU/memory budgets simulate a constrained browser, not a complete older device.',
 resource_profiles:{chrome_strict:'CPUs 16–17: two efficiency cores; CPUQuota 200%; MemoryMax 2 GiB.',firefox_broader:'CPUs 0–3: two performance cores/four logical threads; CPUQuota 400%; MemoryMax 3 GiB.'},
 dependencies:{new_npm_or_hex:[],helper:'Existing PulseAudio 17.0 private null sink + remapped monitor; only owned test Firefox routed to it. No system audio defaults changed.',windows_macos:'Native helper designs researched against official APIs, not executed.'},
 cases:{
  chrome_five_minute:await capture('chrome-two-core-final','singles'),
  chrome_thirty_minute:await capture('chrome-two-core-long-retry','singles'),
  chrome_nine_switches:await capture('chrome-switches','switching',{profile:'two efficiency cores / 2 GiB'}),
  chrome_4x_main_thread:await capture('chrome-4x','singles',{scope:'Main-thread-only throttle, not a whole-device slowdown.'}),
  chrome_rejected_dom_candidate:await capture('chrome-4x-dom','singles',{scope:'Reverted direct-DOM Canvg experiment; not used by final implementation.'}),
  firefox_two_gib_oom:await capture('firefox-window-fixed','firefox-window',{profile:'two efficiency cores / 2 GiB; actual cgroup OOM, see oom-scope.txt'}),
  firefox_two_gib_clean:await capture('firefox-window-clean','firefox-window',{profile:'fresh two efficiency cores / 2 GiB'}),
  firefox_four_threads_two_gib:await capture('firefox-window-four-thread','firefox-window',{profile:'two P cores/four logical threads / 2 GiB'}),
  firefox_normal_focus_diagnostic:await capture('firefox-window-ewmh','firefox-window',{scope:'Real focus loss observed, but redundant BiDi restore timed out. Retained diagnostic, superseded by corrected native-activation run.'}),
  firefox_window_focus_soak:await capture('firefox-window-soak-qualified','firefox-window'),
  firefox_window_five_people:await capture('firefox-window-five-person','firefox-window'),
  firefox_suspend_unused_candidate:await capture('firefox-window-suspend-unused','firefox-window',{scope:'Candidate disables unused native video tracks while retaining the attached video consumer. Inspect encoded-phase-rates.json; live paint counters alone passed.'}),
  firefox_detach_unused_candidate:await capture('firefox-window-detach-unused','firefox-window',{scope:'Candidate detaches the unused native video consumer and resumes it for embeds. Judge saved encoded frames, not live paint counters.'}),
  firefox_direct_five_people:await capture('firefox-direct','portable-direct',{profile:'two P cores/four logical threads / 3 GiB'}),
  firefox_same_window_tab:await capture('firefox-tab-policy','firefox-tab-policy',{profile:'two P cores/four logical threads / 3 GiB'}),
 },
 recovery:await read(root+'firefox-oom-recovery/firefox-oom-recovery.json').then(r=>({raw_report:root+'firefox-oom-recovery/firefox-oom-recovery.json',result:r.result,error:r.error,recovery_ms:r.recovery_ms,id:r.manifest?.id,status:r.manifest?.status,duration_ms:r.manifest?.duration_ms,bookmarks:r.manifest?.bookmarks?.length,unavailable_bookmarks:r.manifest?.bookmarks?.filter(b=>b.seek_status==='unavailable').length,playable_checks:r.bookmark_checks?.length})),
 recovery_content:await read(root+'firefox-oom-recovery/firefox-oom-recovery-content.json'),
 automated_checks:{javascript:{tests:102,result:'pass',log:root+'javascript-regression-final.log'},elixir:{tests:523,result:'pass',log:root+'precommit-final.log',first_run:'Existing chat-channel assert_receive missed its 100-ms deadline; focused retest and final full precommit pass. Original failure retained in precommit.log.'}},
 limits:['Browser budgets are not minimum whole-computer RAM requirements.','No physical low-end device, WAN, Windows/macOS helper, Safari, doubles, or browser/OS suspension qualification.','Firefox-to-Chrome source delivery remains separately unqualified; recording tests require actual conference RTP.','The constrained Chrome long run overlaps Firefox capture diagnostics on the same physical host near its end; this does not isolate an intrinsic duration-dependent regression.','Firefox equal native timestamps and stereo-to-mono compatibility remain strict-gate failures despite content/native-integrity passes.','Actual YouTube audiovisual export and required platform/content permissions remain unqualified.'],
 raw_root:root};
await writeFile('docs/validation/local-recording-firefox-modest-2026-11-30.json',JSON.stringify(report,null,2)+'\n');
console.log('Wrote Firefox/constrained-hardware validation artifact');
