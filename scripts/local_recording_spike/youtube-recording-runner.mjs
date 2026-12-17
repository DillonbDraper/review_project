// Disposable real-YouTube capture experiment; normal user profiles/system audio
// defaults are never changed. All service PIDs and cleanup are owned here.
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openSync} from 'node:fs';
import {mkdir,writeFile,copyFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {once} from 'node:events';
import {until} from '../lib/spike_browser.mjs';
const root=resolve(process.argv[2]);await mkdir(root,{recursive:true});
const jobs=[],env={...process.env,PGDATABASE:'review_recording_spike_youtube_20261201',HOLOGRAM_START:'1',
 LOCAL_RECORDING_OUTPUT:root,LOCAL_RECORDING_PORT:'4510',LOCAL_RECORDING_APP:'http://localhost:4510',
 CHROME_DEBUG_PORT:'9296',CHROME_DEBUG_URL:'http://127.0.0.1:9296',PERSISTENT_HOST:'1',RECORDING_BROWSER:'chrome'};
const report={date:new Date().toISOString(),result:'running',jobs:[],root};
await writeFile(join(root,'ownership.json'),JSON.stringify(report,null,2),{flag:'wx'});
function launch(name,bin,args,{stdout=false}={}){
 const log=openSync(join(root,name+'.log'),'wx',0o600),child=spawn(bin,args,{env,detached:true,stdio:['ignore',stdout?'pipe':log,log]});
 jobs.push(child);report.jobs.push({name,pid:child.pid});return child;
}
async function run(name,bin,args){const child=launch(name,bin,args);const [code]=await once(child,'exit');assert.equal(code,0,name+' failed; inspect its log');}
try{
 await copyFile('tmp/local-recording-spike/quality-20261130/server/fixture.mp4',join(root,'fixture.mp4'));
 await run('database-create','direnv',['exec','.','mix','ecto.create','--no-compile']);
 await run('database-migrate','direnv',['exec','.','mix','ecto.migrate','--no-compile','--quiet']);
 const pulseRoot=join(root,'pulse');await mkdir(pulseRoot,{mode:0o700});
 env.PULSE_SERVER='unix:'+join(pulseRoot,'native');env.PULSE_RUNTIME_PATH=pulseRoot;
 await writeFile(join(root,'research.pa'),[
  'load-module module-native-protocol-unix socket='+join(pulseRoot,'native')+' auth-anonymous=1',
  'load-module module-null-sink sink_name=youtube_recording rate=48000 channels=2',
  'set-default-sink youtube_recording',''].join('\n'));
 const pulse='/nix/store/7r4f7r1xv1ssm3kh3518ldgdnp5w3lkf-pulseaudio-17.0/bin/pulseaudio';
 const audioProcess=launch('pulse','dbus-run-session',['--',pulse,'--daemonize=no','--exit-idle-time=-1','--use-pid-file=no','--disable-shm=yes','--realtime=no','--no-cpu-limit','-n','--file='+join(root,'research.pa')]);
 await until(async()=>{if(audioProcess.exitCode!==null)throw Error('Private PulseAudio exited');try{report.audio_backend=(await promisify(execFile)(pulse.replace(/pulseaudio$/,'pactl'),['--server',env.PULSE_SERVER,'info'],{env})).stdout;return true;}catch{return false;}},'private audio backend',15000);
 const display=launch('display','Xvfb',['-displayfd','1','-screen','0','1920x1440x24','-nolisten','tcp'],{stdout:true});
 env.DISPLAY=':'+await new Promise((yes,no)=>{display.stdout.once('data',b=>yes(b.toString().trim()));display.once('error',no);});
 report.display=env.DISPLAY;
 launch('server','direnv',['exec','.','mix','run','--no-compile','--no-start','--no-halt','scripts/local_recording_spike/server.exs']);
 await until(async()=>{try{return(await fetch(env.LOCAL_RECORDING_APP+'/__local_recording/')).ok;}catch{return false;}},'research server',90000);
 launch('chrome','google-chrome',['--user-data-dir='+join(root,'chrome-profile'),'--remote-debugging-port=9296','--no-first-run',
  '--no-default-browser-check','--autoplay-policy=no-user-gesture-required','--window-size=1700,1200','--window-position=0,0',
  '--auto-select-tab-capture-source-by-title=Local recording lab','about:blank']);
 await until(async()=>{try{return(await fetch(env.CHROME_DEBUG_URL+'/json/version')).ok;}catch{return false;}},'owned Chrome',30000);
 await writeFile(join(root,'ownership.json'),JSON.stringify(report,null,2));
 await run('capture',process.execPath,['scripts/local_recording_spike/youtube-recording-harness.mjs']);
 await run('validation',process.execPath,['scripts/local_recording_spike/validate-youtube-recording.mjs',join(root,'youtube-recording.json')]);
 report.result='pass';
}catch(e){report.result='fail';report.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{
 for(const child of jobs.toReversed()){
  if(child.exitCode!==null||child.signalCode!==null)continue;
  const exited=once(child,'exit');try{process.kill(-child.pid,'SIGTERM');await exited;}catch{}
 }
 report.owned_processes_stopped=true;
 await writeFile(join(root,'ownership.json'),JSON.stringify(report,null,2));
}
console.log(report.result);
