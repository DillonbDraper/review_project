// Keep camera-free evidence separate from the preceding camera-enabled spike.
import {readFile,writeFile} from 'node:fs/promises';
process.env.QUALITY_REPORT_ROOT||='tmp/local-recording-spike/quality-20261130/webcam-free';
process.env.QUALITY_REPORT_PATH||='docs/validation/local-recording-webcam-free-2026-11-30.json';
await import('./quality-summary.mjs');
const path=process.env.QUALITY_REPORT_PATH;
const current=JSON.parse(await readFile(path,'utf8'));
const baseline=JSON.parse(await readFile('docs/validation/local-recording-quality-2026-11-30.json','utf8'));
const pairs=[['chrome-720p30','ch2-full-720p30'],['chrome-540p24','ch2-full-540p24'],['firefox-720p30','ff3-full-720p30'],['firefox-540p24','ff3-full-540p24-soak-v2']];
const metrics=c=>({name:c.name,result:c.result,content_pass:c.content_pass,minimum_steady_fps:c.minimum_steady_fps,minimum_transient_fps:c.minimum_transient_fps,
 cpu_seconds_per_wall_second:c.measured_cpu_seconds_per_wall_second,maximum_sampled_memory_bytes:c.maximum_sampled_browser_memory_bytes,bookmarks:c.bookmarks,soak:c.soak,affinity_verified:c.affinity_verified,fixture_affinity_verified:c.fixture_affinity_verified});
current.experiment='Five microphones and a shared source, comparing webcams disabled with camera-enabled control. Fixed source/output sizes and unchanged quality floors.';
current.camera_policy='Camera-free cases require before/after zero camera capture requests, local camera tracks and video RTP bytes for all five participants. Empty panes are verified in encoded pictures. Camera-enabled controls are explicitly marked cameras=true.';
current.comparison_scope='Historical single camera-enabled runs with matching browser budgets, source sequence, profiles and readback. Not randomized or a physical-device qualification.';
current.comparisons=pairs.flatMap(([offName,onName])=>{
 const off=current.cases.find(c=>c.name===offName+'-soak')||current.cases.find(c=>c.name===offName+'-v2')||current.cases.find(c=>c.name===offName),on=baseline.cases.find(c=>c.name===onName);if(!off||!on)return [];
 return [{profile:off.profile,browser:offName.startsWith('chrome')?'Chrome':'Firefox',camera_on:metrics(on),camera_off:metrics(off),
  measured_cpu_reduction_percent:Number.isFinite(off.measured_cpu_seconds_per_wall_second)?100*(1-off.measured_cpu_seconds_per_wall_second/on.measured_cpu_seconds_per_wall_second):null}];
});
const control=current.cases.find(c=>c.name==='firefox-720p30-cameras-on-control-v2')||current.cases.find(c=>c.name==='firefox-720p30-cameras-on-control');
const off=current.cases.find(c=>c.name==='firefox-720p30-soak');
if(control&&off)current.matched_firefox_comparison={camera_on:metrics(control),camera_off:metrics(off),
 valid:Number.isFinite(control.measured_cpu_seconds_per_wall_second)&&!!control.fixture_affinity_verified,
 ...(Number.isFinite(control.measured_cpu_seconds_per_wall_second)?{measured_cpu_reduction_percent:100*(1-off.measured_cpu_seconds_per_wall_second/control.measured_cpu_seconds_per_wall_second)}:{limitation:'Camera-enabled control stopped during synthetic video/RTP setup; no matched performance measurement.'})};
current.hardware.firefox='Explicit CPU affinity 0–3 (two P cores/four threads), 400% quota, 3 GiB browser memory; begin/end thread masks verified.';
current.hardware.chrome='Explicit CPU affinity 16–17 (two E cores), 200% quota, 2 GiB browser memory; begin/end thread masks verified.';
current.hardware.guests='Final cases with fixture_affinity_verified=true check every remote-browser/helper thread on CPUs 4–15 before/after capture. Early cases had one remote compositor thread with a broader mask and are exploratory for strict isolation. Guest playback uses a separate null sink from the Firefox recording loopback.';
current.methodology.accuracy='Encoded source/recording clocks and geometry, five voice pilots and source audio, empty camera panes plus real device/RTP audits, and fresh-file bookmark seeks.';
current.limitations=current.limitations.filter(s=>!s.startsWith('No camera-quality reduction'));
current.limitations.push('Webcams are disabled entirely. This does not qualify real HD source inputs, physical low-end GPUs, or production removal of the camera feature.');
await writeFile(path,JSON.stringify(current,null,2)+'\n');
