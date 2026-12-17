// Owned Linux/X11 Firefox experiment: native picker, isolated playback monitor,
// verified two-P-core/3-GiB browser budget. Never alters the user's audio server.
import assert from 'node:assert/strict';
import {spawn,execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {openSync,existsSync,writeFileSync} from 'node:fs';
import {mkdir,writeFile,readFile,copyFile,cp,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {until} from '../lib/spike_browser.mjs';
const root=resolve(process.argv[2]),mode=process.argv[3]||'quality',crash=process.env.QUALITY_CRASH==='1';
assert(root.includes('/firefox-compat-20261201/'));assert(['quality','youtube'].includes(mode));assert(!crash||mode==='quality');
assert(!existsSync('/tmp/.X11-unix/X103'),'Private test display :103 is already in use');
await mkdir(root,{recursive:true});const jobs=[];
const freePort=()=>new Promise((resolve,reject)=>{const server=createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port));});});
const serverPort=await freePort(),firefoxPort=await freePort(),chromePort=await freePort();
const env={...process.env,DISPLAY:':103',WAYLAND_DISPLAY:'',MOZ_ENABLE_WAYLAND:'0',PGDATABASE:'review_recording_spike_ffcompat_20261201',HOLOGRAM_START:'1',LOCAL_RECORDING_OUTPUT:root,
 LOCAL_RECORDING_PORT:String(serverPort),LOCAL_RECORDING_APP:'http://localhost:'+serverPort,FIREFOX_DEBUG_URL:'ws://127.0.0.1:'+firefoxPort+'/session',PERSISTENT_HOST:'1',RECORDING_BROWSER:'firefox',
 GUEST_CHROME_DEBUG_URL:'http://127.0.0.1:'+chromePort,RECORDING_SKIP_GUEST_SOURCE_READY:'1',FIREFOX_NATIVE_WINDOW:'1',FIREFOX_NATIVE_FOCUS:'1',
 QUALITY_CAMERAS:'0',QUALITY_DWELL_SECONDS:'12',QUALITY_SCOPE:'recording-modest-firefox-20261130.scope',FIREFOX_COMPAT_RUNNER:'1'};
const py='/nix/store/0zsblbgpf76s35jqrd41ncs8k7vs0cdy-python3-3.14.8-env/bin/python3',pulseBin='/nix/store/7r4f7r1xv1ssm3kh3518ldgdnp5w3lkf-pulseaudio-17.0/bin/';
const report={date:new Date().toISOString(),mode,result:'running',runner_pid:process.pid,ports:{server:serverPort,firefox:firefoxPort,chrome:chromePort},jobs:[],audio_isolation:'Firefox host sink/monitor; separate Chrome guest sink',root};
const save=()=>writeFile(join(root,'ownership.json'),JSON.stringify(report,null,2));
await writeFile(join(root,'ownership.json'),JSON.stringify(report,null,2),{flag:'wx'});
function launch(name,bin,args,extra={}){const fd=openSync(join(root,name+'.log'),'wx',0o600),child=spawn(bin,args,{env:{...env,...extra},detached:true,stdio:['ignore',fd,fd]});jobs.push(child);report.jobs.push({name,pid:child.pid});writeFileSync(join(root,'ownership.json'),JSON.stringify(report,null,2));return child;}
process.once('SIGTERM',()=>{
 report.result='interrupted';report.owned_processes_stop_requested=true;
 if(report.jobs.some(j=>j.name==='firefox'))try{execFileSync('systemctl',['--user','stop',env.QUALITY_SCOPE],{timeout:10000});}catch{}
 for(const child of jobs.toReversed())if(child.exitCode===null&&child.signalCode===null)try{process.kill(-child.pid,'SIGTERM');}catch{}
 writeFileSync(join(root,'ownership.json'),JSON.stringify(report,null,2));process.exit(143);
});
async function run(name,bin,args,extra){const child=launch(name,bin,args,extra),[code]=await once(child,'exit');assert.equal(code,0,name+' failed; inspect log');}
const native=args=>promisify(execFile)(py,['scripts/local_recording_spike/x11-input.py',':103',...args],{env});
try{
 for(const name of ['fixture.mp4','local-b.mp4','embedded-a.mp4','embedded-b.mp4'])await copyFile('tmp/local-recording-spike/quality-20261130/server/'+name,join(root,name));
 await run('compile-affinity-clamp','direnv',['exec','.','cc','-shared','-fPIC','-O2','-Wall','-Wextra','-Werror','-o',join(root,'affinity-clamp.so'),'scripts/local_recording_spike/affinity-clamp.c','-ldl','-pthread']);
 await run('database-create','direnv',['exec','.','mix','ecto.create','--no-compile']);await run('database-migrate','direnv',['exec','.','mix','ecto.migrate','--no-compile','--quiet']);
 const runtime='/tmp/review-ffcompat-'+process.pid;await mkdir(runtime,{mode:0o700});report.pulse_runtime=runtime;env.PULSE_SERVER='unix:'+join(runtime,'native');env.PULSE_RUNTIME_PATH=runtime;
 await writeFile(join(root,'research.pa'),`load-module module-native-protocol-unix socket=${join(runtime,'native')} auth-anonymous=1\nload-module module-null-sink sink_name=recording_host rate=48000 channels=2\nload-module module-null-sink sink_name=recording_guests rate=48000 channels=2\nload-module module-remap-source master=recording_host.monitor source_name=recording_loopback source_properties=device.description=Recording_Research_Loopback\nset-default-sink recording_guests\nset-default-source recording_loopback\n`);
 const pulse=launch('pulse','taskset',['-c','4-15','dbus-run-session','--',pulseBin+'pulseaudio','--daemonize=no','--exit-idle-time=-1','--use-pid-file=no','--disable-shm=yes','--realtime=no','--no-cpu-limit','-n','--file='+join(root,'research.pa')]);
 await until(async()=>{if(pulse.exitCode!==null)throw Error('Private PulseAudio exited');try{report.audio_backend=(await promisify(execFile)(pulseBin+'pactl',['--server',env.PULSE_SERVER,'info'],{env})).stdout;return true;}catch{return false;}},'private audio backend',15000);
 launch('display','taskset',['-c','4-15','Xvfb',':103','-screen','0','1920x1440x24','-nolisten','tcp']);await until(()=>existsSync('/tmp/.X11-unix/X103'),'private X11 socket');
 launch('window-manager','taskset',['-c','4-15',py,'scripts/local_recording_spike/private-window-manager.py']);
 launch('server','taskset',['-c','4-15','direnv','exec','.','mix','run','--no-compile','--no-start','--no-halt','scripts/local_recording_spike/server.exs']);
 await until(async()=>{try{return(await fetch(env.LOCAL_RECORDING_APP+'/__local_recording/',{signal:AbortSignal.timeout(1000)})).ok;}catch{return false;}},'research server',90000);
 const profile=join(root,'profile');await mkdir(profile);await mkdir(join(root,'downloads'));env.FIREFOX_DOWNLOAD_DIR=join(root,'downloads');
 await writeFile(join(profile,'user.js'),'user_pref("media.autoplay.default", 0);\nuser_pref("media.autoplay.block-webaudio", false);\nuser_pref("remote.prefs.recommended", false);\nuser_pref("focusmanager.testmode", false);\nuser_pref("dom.file.createInChild", true);\nuser_pref("browser.download.folderList", 2);\nuser_pref("browser.download.dir", '+JSON.stringify(env.FIREFOX_DOWNLOAD_DIR)+');\nuser_pref("browser.helperApps.neverAsk.saveToDisk", "video/webm,application/json");\n');
 await writeFile(join(profile,'user.js'),'user_pref("datareporting.policy.firstRunURL", "");\nuser_pref("startup.homepage_welcome_url", "");\nuser_pref("browser.aboutwelcome.enabled", false);\n',{flag:'a'});
 await writeFile(join(profile,'user.js'),'user_pref("media.autoplay.blocking_policy", 0);\nuser_pref("browser.download.alwaysOpenPanel", false);\n',{flag:'a'});
 // The restarted crash-recovery browser must not restore the killed session.
 if(crash)await writeFile(join(profile,'user.js'),'user_pref("browser.sessionstore.resume_from_crash", false);\n',{flag:'a'});
 const firefoxArgs=['--user','--scope','--quiet','--unit=recording-modest-firefox-20261130','-p','CPUQuota=400%','-p','MemoryMax=3G','taskset','-c','0-3','firefox','--no-remote','--profile',profile,'--remote-debugging-port',String(firefoxPort),'about:blank'];
 const firefoxEnv={PULSE_SINK:'recording_host',MOZ_LOG:'VP8TrackEncoder:3',LD_PRELOAD:join(root,'affinity-clamp.so'),RECORDING_AFFINITY_CPUS:'0-3',...(process.env.QUALITY_NATIVE_PROFILE==='1'?{MOZ_REMOTE_ALLOW_SYSTEM_ACCESS:'1'}:{})};
 const bidiEndpoint=name=>until(async()=>{const log=await readFile(join(root,name+'.log'),'utf8'),endpoint=log.match(/WebDriver BiDi listening on (ws:\/\/\S+)/)?.[1];if(endpoint)env.FIREFOX_DEBUG_URL=endpoint.endsWith('/session')?endpoint:endpoint+'/session';return !!endpoint;},'owned Firefox debugger listener',30000);
 launch('chrome-guests','taskset',['-c','4-15','google-chrome','--ozone-platform=x11','--user-data-dir='+join(root,'chrome-guests-profile'),'--remote-debugging-port='+chromePort,'--no-first-run','--no-default-browser-check','--autoplay-policy=no-user-gesture-required','--window-position='+(process.env.QUALITY_GUEST_WINDOW_X||'1000')+',0','about:blank'],{PULSE_SINK:'recording_guests',LD_PRELOAD:join(root,'affinity-clamp.so'),RECORDING_AFFINITY_CPUS:'4-15'});
 let chromeEndpoint;
 await until(async()=>{const log=await readFile(join(root,'chrome-guests.log'),'utf8');chromeEndpoint=log.match(/DevTools listening on (ws:\/\/\S+)/)?.[1];return !!chromeEndpoint;},'owned Chrome debugger listener',30000);
 const chromeURL=new URL(chromeEndpoint);chromeURL.protocol='http:';env.GUEST_CHROME_DEBUG_URL=chromeURL.origin;
 await until(async()=>{try{const value=await fetch(env.GUEST_CHROME_DEBUG_URL+'/json/version',{signal:AbortSignal.timeout(1000)}).then(r=>r.json());return new URL(value.webSocketDebuggerUrl).pathname===new URL(chromeEndpoint).pathname;}catch{return false;}},'owned Chrome debugger identity',10000);
 launch('firefox','systemd-run',firefoxArgs,firefoxEnv);
 await bidiEndpoint('firefox');
 report.debugger_endpoints={firefox:env.FIREFOX_DEBUG_URL,chrome:env.GUEST_CHROME_DEBUG_URL};
 await save();
 await run('affinity-begin',py,['scripts/local_recording_spike/quality-affinity.py','firefox',join(root,'affinity-begin.json'),'--pin']);
 await run('fixture-affinity-begin',py,['scripts/local_recording_spike/firefox-fixture-affinity.py',root,join(root,'fixture-affinity-begin.json'),'--pin']);
 const driver=launch('capture',process.execPath,['scripts/local_recording_spike/'+(mode==='quality'?'quality-harness.mjs':'youtube-firefox-harness.mjs')]);let picked=false,finishedAt=null;
 while(driver.exitCode===null&&driver.signalCode===null){
  const log=await readFile(join(root,'capture.log'),'utf8');
  if(!picked&&log.includes('Waiting for native capture picker')){
   report.audio_sinks=(await promisify(execFile)(pulseBin+'pactl',['--server',env.PULSE_SERVER,'--format=json','list','sinks'],{env})).stdout;
   report.audio_routes_begin=(await promisify(execFile)(pulseBin+'pactl',['--server',env.PULSE_SERVER,'--format=json','list','sink-inputs'],{env})).stdout;await save();
   picked=true;await writeFile(join(root,'picker-windows.txt'),(await native(['windows'])).stdout);
   if(process.env.FIREFOX_MANUAL_PICKER==='1'){console.log('Owned native picker ready for explicit test input');continue;}
   const popup=async predicate=>{let result;await until(async()=>{const {stdout}=await native(['windows']);const rows=stdout.split('\n').map(line=>line.match(/^\d+ \((-?\d+), (-?\d+), (\d+), (\d+)\) Firefox$/)).filter(Boolean).map(m=>({x:+m[1],y:+m[2],width:+m[3],height:+m[4]}));result=rows.find(predicate);return !!result;},'owned native permission panel',20000);return result;};
   await native(['raise-firefox']);await delay(300);const initial=await popup(r=>r.width===430&&r.height>=160&&r.height<300);
   await native(['click',String(initial.x+200),String(initial.y+67)]);
   const menu=await popup(r=>r.width===394&&r.height>=100&&r.height<200);assert.equal(menu.height,122,'Unexpected additional capture choices; inspect the owned picker');
   await native(['click',String(menu.x+113),String(menu.y+77)]);
   await popup(r=>r.width===430&&r.height>=400);await delay(1500);const preview=await popup(r=>r.width===430&&r.height>=400);
   if(process.env.FIREFOX_PICKER_DEBUG==='1')await run('picker-before-allow','direnv',['exec','.','ffmpeg','-v','error','-f','x11grab','-video_size','1920x1440','-i',':103','-frames:v','1','-y',join(root,'picker-before-allow.png')]);
   await native(['raise-firefox']);await native(['click',String(preview.x+381),String(preview.y+preview.height-31)]);
   if(process.env.FIREFOX_PICKER_DEBUG==='1')await run('picker-after-allow','direnv',['exec','.','ffmpeg','-v','error','-f','x11grab','-video_size','1920x1440','-i',':103','-frames:v','1','-y',join(root,'picker-after-allow.png')]);
   report.picker_geometry={initial,menu,preview};await save();console.log('Selected owned Firefox window');
  }
  // Browser protocol teardown can hang after persisting the final report. The
  // parent owns all processes and terminates them after preserving that result.
  try{const r=JSON.parse(await readFile(join(root,mode==='quality'?'quality.json':'youtube-recording.json'),'utf8'));
   if(crash&&r.result==='awaiting-crash'){
    // Abrupt termination of every owned browser process, mid-recording.
    report.crash={killed_epoch_ms:Date.now(),signal:'SIGKILL',target:env.QUALITY_SCOPE};
    await promisify(execFile)('systemctl',['--user','kill','--signal=SIGKILL',env.QUALITY_SCOPE]);
    await writeFile(join(root,'crash.json'),JSON.stringify(report.crash,null,2));await save();
    process.kill(-driver.pid,'SIGKILL');break;
   }
   if(r.result!=='running'){finishedAt??=Date.now();if(Date.now()-finishedAt>10000){process.kill(-driver.pid,'SIGTERM');break;}}}catch{}
  await delay(500);
 }
 const completed=JSON.parse(await readFile(join(root,mode==='quality'?'quality.json':'youtube-recording.json'),'utf8'));
 report.budget_audit=completed.budget_audit;
 if(crash){
  assert.equal(completed.result,'awaiting-crash','Driver did not reach the termination point');
  await until(async()=>{try{await promisify(execFile)('systemctl',['--user','is-active',env.QUALITY_SCOPE]);return false;}catch{return true;}},'killed browser scope inactive',30000);
  await promisify(execFile)('systemctl',['--user','reset-failed',env.QUALITY_SCOPE]).catch(()=>{});
  report.crash.scope_inactive_epoch_ms=Date.now();
  // Relaunches of the reused profile did not open tabs over BiDi (2026-12-01).
  // Recover from a fresh profile holding the crashed container table and a
  // copy of the journal storage; the killed profile itself is left untouched.
  const recoverProfile=join(root,'recover-profile'),origin='http+++localhost+'+serverPort;await mkdir(join(recoverProfile,'storage','default'),{recursive:true});
  await copyFile(join(profile,'user.js'),join(recoverProfile,'user.js'));await copyFile(join(profile,'containers.json'),join(recoverProfile,'containers.json'));
  const journals=(await readdir(join(profile,'storage','default'))).filter(name=>name.startsWith(origin+'^userContextId='));assert(journals.length>0,'No container storage for the research origin');
  for(const name of journals)await cp(join(profile,'storage','default',name),join(recoverProfile,'storage','default',name),{recursive:true});
  report.crash.recover_profile={path:recoverProfile,storage:journals};
  launch('firefox-restart','systemd-run',firefoxArgs.map(a=>a===profile?recoverProfile:a),firefoxEnv);await bidiEndpoint('firefox-restart');report.debugger_endpoints.firefox_restart=env.FIREFOX_DEBUG_URL;await save();
  const sourceReport=join(root,'quality.json');
  await run('recovery','taskset',['-c','4-15','direnv','exec','.',process.execPath,'scripts/local_recording_spike/direct-recover.mjs'],{SOURCE_REPORT:sourceReport});
  await run('validation','taskset',['-c','4-15','direnv','exec','.',process.execPath,'scripts/local_recording_spike/validate-direct-long.mjs'],{SOURCE_REPORT:sourceReport});
  assert(completed.budget_audit?.pass,'Crashed recording lacks a passing CPU/memory placement audit');
  report.result='pass';
 }else{
 report.audio_routes=(await promisify(execFile)(pulseBin+'pactl',['--server',env.PULSE_SERVER,'--format=json','list','sink-inputs'],{env})).stdout;await save();
 const sourceReport=join(root,mode==='quality'?'quality.json':'youtube-recording.json');
 await run('validation','taskset',['-c','4-15','direnv','exec','.',process.execPath,'scripts/local_recording_spike/'+(mode==='quality'?'quality-validate.mjs':'validate-youtube-recording.mjs'),...(mode==='youtube'?[sourceReport]:[])],{SOURCE_REPORT:sourceReport});
 assert(completed.budget_audit?.pass,'Completed recording lacks a passing CPU/memory placement audit');
 report.result='pass';
 }
}catch(e){report.result='fail';report.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{
 // Stop only the explicitly owned scope launched by this runner.
 if(report.jobs.some(j=>j.name==='firefox'))await promisify(execFile)('systemctl',['--user','stop',env.QUALITY_SCOPE]).catch(()=>{});
 for(const child of jobs.toReversed()){if(child.exitCode!==null||child.signalCode!==null)continue;const exited=once(child,'exit');try{process.kill(-child.pid,'SIGTERM');await exited;}catch{}}
 report.owned_processes_stopped=true;await save();
}
console.log(report.result);
