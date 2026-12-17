import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openSync} from 'node:fs';
import {mkdir,writeFile,copyFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {once} from 'node:events';
import {until} from '../lib/spike_browser.mjs';
const root=resolve(process.argv[2]);await mkdir(root,{recursive:true});
const jobs=[],env={...process.env,PGDATABASE:'review_recording_spike_mono_20261201',HOLOGRAM_START:'1',LOCAL_RECORDING_OUTPUT:root,
 LOCAL_RECORDING_PORT:'4512',LOCAL_RECORDING_APP:'http://localhost:4512',FIREFOX_DEBUG_URL:'ws://127.0.0.1:9305/session',PERSISTENT_HOST:'1',RECORDING_BROWSER:'firefox',
 GUEST_CHROME_DEBUG_URL:'http://127.0.0.1:9306',RECORDING_SKIP_GUEST_SOURCE_READY:'1'};
const report={date:new Date().toISOString(),result:'running',jobs:[]};await writeFile(join(root,'ownership.json'),JSON.stringify(report,null,2),{flag:'wx'});
function launch(name,bin,args){const fd=openSync(join(root,name+'.log'),'wx',0o600),child=spawn(bin,args,{env,detached:true,stdio:['ignore',fd,fd]});jobs.push(child);report.jobs.push({name,pid:child.pid});return child;}
async function run(name,bin,args){const child=launch(name,bin,args),[code]=await once(child,'exit');assert.equal(code,0,name+' failed');}
try{
 await copyFile('tmp/local-recording-spike/quality-20261130/server/fixture.mp4',join(root,'fixture.mp4'));
 await run('database-create','direnv',['exec','.','mix','ecto.create','--no-compile']);await run('database-migrate','direnv',['exec','.','mix','ecto.migrate','--no-compile','--quiet']);
 const runtime=join(root,'pulse');await mkdir(runtime,{mode:0o700});env.PULSE_SERVER='unix:'+join(runtime,'native');env.PULSE_RUNTIME_PATH=runtime;
 await writeFile(join(root,'research.pa'),`load-module module-native-protocol-unix socket=${join(runtime,'native')} auth-anonymous=1\nload-module module-null-sink sink_name=mono_call rate=48000 channels=2\nset-default-sink mono_call\n`);
 const pulseBin='/nix/store/7r4f7r1xv1ssm3kh3518ldgdnp5w3lkf-pulseaudio-17.0/bin/';
 const pulse=launch('pulse','dbus-run-session',['--',pulseBin+'pulseaudio','--daemonize=no','--exit-idle-time=-1','--use-pid-file=no','--disable-shm=yes','--realtime=no','--no-cpu-limit','-n','--file='+join(root,'research.pa')]);
 await until(async()=>{if(pulse.exitCode!==null)throw Error('Private PulseAudio exited');try{report.audio_backend=(await promisify(execFile)(pulseBin+'pactl',['--server',env.PULSE_SERVER,'info'],{env})).stdout;return true;}catch{return false;}},'private audio backend',15000);
 launch('server','direnv',['exec','.','mix','run','--no-compile','--no-start','--no-halt','scripts/local_recording_spike/server.exs']);
 await until(async()=>{try{return(await fetch(env.LOCAL_RECORDING_APP+'/__local_recording/')).ok;}catch{return false;}},'mono application server',90000);
 const profile=join(root,'profile');await mkdir(profile);await writeFile(join(profile,'user.js'),'user_pref("media.autoplay.default", 0);\nuser_pref("media.autoplay.block-webaudio", false);\nuser_pref("browser.download.folderList", 2);\nuser_pref("browser.download.dir", '+JSON.stringify(join(root,'downloads'))+');\nuser_pref("browser.helperApps.neverAsk.saveToDisk", "video/webm,application/json");\n');
 await mkdir(join(root,'downloads'));env.FIREFOX_DOWNLOAD_DIR=join(root,'downloads');
 launch('chrome-guests','google-chrome',['--headless=new','--user-data-dir='+join(root,'chrome-guests-profile'),'--remote-debugging-port=9306','--no-first-run','--no-default-browser-check','--autoplay-policy=no-user-gesture-required','about:blank']);
 await until(async()=>{try{return(await fetch(env.GUEST_CHROME_DEBUG_URL+'/json/version')).ok;}catch{return false;}},'mono Chrome guests',30000);
 launch('firefox','firefox',['--headless','--no-remote','--profile',profile,'--remote-debugging-port','9305','about:blank']);
 await until(async()=>{try{return(await fetch('http://127.0.0.1:9305/')).status<500;}catch{return false;}},'mono Firefox',30000);
 await run('capture',process.execPath,['scripts/local_recording_spike/audio-mono-app-harness.mjs']);report.result='pass';
}catch(e){report.result='fail';report.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{
 for(const child of jobs.toReversed()){if(child.exitCode!==null||child.signalCode!==null)continue;const exited=once(child,'exit');try{process.kill(-child.pid,'SIGTERM');await exited;}catch{}}
 report.owned_processes_stopped=true;await writeFile(join(root,'ownership.json'),JSON.stringify(report,null,2));
}
console.log(report.result);
