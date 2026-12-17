// Recover-only step for a crash case whose runner already tore down its browser
// (RECORDING_GAPS item 3). Relaunches the same research origin and the same
// Firefox profile (headful on a private display, as in the runner; same CPU/memory caps), then runs the recovery and
// long-session validator. The interrupted journal is only read.
// Usage: node scripts/local_recording_spike/direct-recover-runner.mjs tmp/local-recording-spike/firefox-compat-20261201/<case>
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openSync,existsSync} from 'node:fs';
import {readFile,writeFile,rename,mkdir,cp,copyFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {until} from '../lib/spike_browser.mjs';
const root=resolve(process.argv[2]);assert(root.includes('/firefox-compat-20261201/'));
const crashed=JSON.parse(await readFile(join(root,'quality.json'),'utf8')),owned=JSON.parse(await readFile(join(root,'ownership.json'),'utf8'));
assert.equal(crashed.result,'awaiting-crash');assert(existsSync(join(root,'crash.json')),'No recorded termination');
const stamp=new Date().toISOString().replaceAll(':','-'),scope='recording-recover-firefox-20261201.scope',transplant=process.env.RECOVER_TRANSPLANT_FROM?resolve(process.env.RECOVER_TRANSPLANT_FROM):null;
if(existsSync(join(root,'quality-recovery.json')))await rename(join(root,'quality-recovery.json'),join(root,`quality-recovery-attempt-${stamp}.json`));
const freePort=()=>new Promise((yes,no)=>{const s=createServer();s.on('error',no);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>yes(p));});});
const serverPort=owned.ports.server,firefoxPort=await freePort(),app='http://localhost:'+serverPort;
const env={...process.env,PGDATABASE:'review_recording_spike_ffcompat_20261201',HOLOGRAM_START:'1',LOCAL_RECORDING_OUTPUT:root,LOCAL_RECORDING_PORT:String(serverPort),LOCAL_RECORDING_APP:app,
 RECORDING_BROWSER:'firefox',PERSISTENT_HOST:'1',FIREFOX_NATIVE_WINDOW:'1',DISPLAY:':103',WAYLAND_DISPLAY:'',MOZ_ENABLE_WAYLAND:'0',FIREFOX_DOWNLOAD_DIR:join(root,'downloads'),FIREFOX_COMPAT_RUNNER:'1',SOURCE_REPORT:join(root,'quality.json')};
const report={date:new Date().toISOString(),result:'running',root,origin:app,scope,jobs:[],note:'Same profile and origin as the crashed recording; headful restart on a private display after the original runner teardown.'};
const save=()=>writeFile(join(root,`recover-runner-${stamp}.json`),JSON.stringify(report,null,2));
const jobs=[];
function launch(name,bin,args){const fd=openSync(join(root,`${name}-${stamp}.log`),'wx',0o600),child=spawn(bin,args,{env,detached:true,stdio:['ignore',fd,fd]});jobs.push(child);report.jobs.push({name,pid:child.pid});return child;}
async function run(name,bin,args){const child=launch(name,bin,args),[code]=await once(child,'exit');report[name+'_exit']=code;await save();return code;}
try{
 // Headless restarts of this profile did not open any tab over BiDi; match the runner.
 assert(!existsSync('/tmp/.X11-unix/X103'),'Private test display :103 is already in use');
 launch('recover-display','taskset',['-c','4-15','Xvfb',':103','-screen','0','1920x1440x24','-nolisten','tcp']);await until(()=>existsSync('/tmp/.X11-unix/X103'),'private X11 socket');
 launch('recover-server','taskset',['-c','4-15','direnv','exec','.','mix','run','--no-compile','--no-start','--no-halt','scripts/local_recording_spike/server.exs']);
 await until(async()=>{try{return(await fetch(app+'/__local_recording/',{signal:AbortSignal.timeout(1000)})).ok;}catch{return false;}},'research server',90000);
 // Optional: BiDi could not open tabs in relaunches of the reused profile.
 // A fresh profile receives the same container table and a copy of the crashed
 // journal's storage; the recovery code path is unchanged. Recorded as such.
 let profile=join(root,'profile');
 if(transplant){
  profile=join(root,'recover-profile-'+stamp);await mkdir(join(profile,'storage','default'),{recursive:true});
  await copyFile(join(root,'profile','user.js'),join(profile,'user.js'));await copyFile(join(transplant,'containers.json'),join(profile,'containers.json'));
  const origin='http+++localhost+'+serverPort;
  const dirs=(await import('node:fs')).readdirSync(transplant).filter(name=>name.startsWith(origin+'^userContextId='));assert.equal(dirs.length,1,'Expected one journal container');
  await cp(join(transplant,dirs[0]),join(profile,'storage','default',dirs[0]),{recursive:true});
  report.transplant={from:transplant,storage:dirs[0],profile};
 }
 launch('recover-firefox','systemd-run',['--user','--scope','--quiet','--unit='+scope,'-p','CPUQuota=400%','-p','MemoryMax=3G','taskset','-c','0-3','firefox','--no-remote','--profile',profile,'--remote-debugging-port',String(firefoxPort),'about:blank']);
 await until(async()=>{const log=await readFile(join(root,`recover-firefox-${stamp}.log`),'utf8'),endpoint=log.match(/WebDriver BiDi listening on (ws:\/\/\S+)/)?.[1];if(endpoint)env.FIREFOX_DEBUG_URL=endpoint.endsWith('/session')?endpoint:endpoint+'/session';return !!endpoint;},'restarted Firefox debugger',30000);
 await save();
 const recovery=await run('recovery','taskset',['-c','4-15','direnv','exec','.',process.execPath,'scripts/local_recording_spike/direct-recover.mjs']);
 assert.equal(recovery,0,'Recovery failed; inspect its log and quality-recovery.json');
 const validation=await run('validation','taskset',['-c','4-15','direnv','exec','.',process.execPath,'scripts/local_recording_spike/validate-direct-long.mjs']);
 report.result=validation===0?'pass':'validation-fail';
}catch(e){report.result='fail';report.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{
 await promisify(execFile)('systemctl',['--user','stop',scope]).catch(()=>{});
 for(const child of jobs.toReversed()){if(child.exitCode!==null||child.signalCode!==null)continue;const exited=once(child,'exit');try{process.kill(-child.pid,'SIGTERM');await exited;}catch{}}
 report.owned_processes_stopped=true;await save();
}
console.log(report.result);
