// Sequential benchmark jobs: encoding/decode validation runs between captures,
// never alongside another host performance run. Normal picker on private :103.
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {openSync,closeSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createConnection} from 'node:net';
const jobs=JSON.parse(await readFile(process.argv[2],'utf8')),root=resolve('tmp/local-recording-spike/quality-20261130');
const native=async args=>promisify(execFile)('/nix/store/0zsblbgpf76s35jqrd41ncs8k7vs0cdy-python3-3.14.8-env/bin/python3',['scripts/local_recording_spike/x11-input.py',':103',...args]);
const summary=[];
if(process.env.QUALITY_WAIT_PID){
 const pid=Number(process.env.QUALITY_WAIT_PID);console.log('Waiting for initial baseline driver',pid);
 while(true){try{process.kill(pid,0);}catch{break;}await delay(1000);}
}
if(process.env.QUALITY_VALIDATE_FIRST){
 const path=resolve(process.env.QUALITY_VALIDATE_FIRST),r=JSON.parse(await readFile(path,'utf8'));
 if(r.result!=='captured-awaiting-file-validation')throw Error('Initial baseline did not finish: '+r.error);
 const fd=openSync(path.replace(/quality\.json$/,'validation.log'),'w',0o600);
 const v=spawn('taskset',['-c','4-15',process.execPath,'scripts/local_recording_spike/quality-validate.mjs'],{env:{...process.env,SOURCE_REPORT:path},stdio:['ignore',fd,fd]});closeSync(fd);await new Promise(resolve=>v.on('exit',resolve));
 console.log('Validated initial baseline',JSON.parse(await readFile(path.replace(/\.json$/,'-validation.json'),'utf8')).result);
}
for(const job of jobs){
 const endpoint=new URL(process.env.RECORDING_BROWSER==='firefox'?(process.env.FIREFOX_DEBUG_URL||'ws://127.0.0.1:9255/session'):(process.env.CHROME_DEBUG_URL||'http://127.0.0.1:9254'));
 let ready=false;
 for(let i=0;i<100&&!ready;i++){
  ready=await new Promise(resolve=>{const socket=createConnection({host:endpoint.hostname,port:Number(endpoint.port)});const done=value=>{socket.destroy();resolve(value);};socket.once('connect',()=>done(true));socket.once('error',()=>done(false));socket.setTimeout(1000,()=>done(false));});
  if(!ready)await delay(250);
 }
 if(!ready)throw Error('Owned benchmark browser debugger did not become ready');
 const output=join(root,job.name);await mkdir(output,{recursive:true});
 // Refuse reused names rather than overwrite evidence or react to an old picker log.
 const affinity=async name=>promisify(execFile)('/nix/store/0zsblbgpf76s35jqrd41ncs8k7vs0cdy-python3-3.14.8-env/bin/python3',['scripts/local_recording_spike/quality-affinity.py',process.env.RECORDING_BROWSER,join(output,name+'.json'),...(name==='affinity-begin'?['--pin']:[])]);
 await affinity('affinity-begin');
 const log=join(root,job.name+'.log'),fd=openSync(log,'wx',0o600);
 const env={...process.env,LOCAL_RECORDING_OUTPUT:output,QUALITY_PROFILE:job.profile,QUALITY_READBACK:job.readback,QUALITY_CAMERAS:job.cameras===false?'0':process.env.QUALITY_CAMERAS||'1',QUALITY_DIRECT:job.direct?'1':'0',QUALITY_SOAK_SECONDS:String(job.soak||0)};
 const child=spawn(process.execPath,['scripts/local_recording_spike/quality-harness.mjs'],{env,stdio:['ignore',fd,fd]});closeSync(fd);
 await writeFile(join(output,'driver.pid'),String(child.pid));console.log('Started',job.name,child.pid);
 let done=false,exitCode,picked=false;
 child.on('exit',code=>{done=true;exitCode=code;});
 while(!done){
  const text=await readFile(log,'utf8');
  if(!picked&&!job.direct&&env.RECORDING_BROWSER==='firefox'&&text.includes('Waiting for native capture picker')){
   picked=true;
   const waitWindow=async pattern=>{for(let i=0;i<80;i++){
    const {stdout}=await native(['windows']);if(stdout.split('\n').some(line=>pattern.test(line)))return;
    await delay(250);
   }throw Error('Private Firefox mapped permission panel did not reach '+pattern);};
   await native(['raise-firefox']);await delay(500);await native(['click','550','146']);
   await waitWindow(/\(\d+, \d+, 394, 122\) Firefox$/);await delay(500);
   await native(['click','480','241']);
   // Only mapped panels count: GTK retains stale geometry after hiding them.
   await waitWindow(/\(\d+, \d+, 430, 500\) Firefox$/);await delay(500);
   await native(['raise-firefox']);await native(['click','730','548']);
   console.log('Selected owned Firefox lab window',job.name);
  }
  await delay(1000);
 }
 await affinity('affinity-end');
 const r=JSON.parse(await readFile(join(output,'quality.json'),'utf8'));
 let validation;
 if(r.download?.video&&r.implementation_unchanged){
  const validateFd=openSync(join(output,'validation.log'),'w',0o600);
  const v=spawn('taskset',['-c','4-15',process.execPath,'scripts/local_recording_spike/quality-validate.mjs'],{env:{...env,SOURCE_REPORT:join(output,'quality.json')},stdio:['ignore',validateFd,validateFd]});closeSync(validateFd);
  await new Promise(resolve=>v.on('exit',resolve));validation=JSON.parse(await readFile(join(output,'quality-validation.json'),'utf8'));
 }
 summary.push({job,result:r.result,exit_code:exitCode,validation:validation?.result,error:r.error});
 await writeFile(join(root,'queue-'+process.pid+'.json'),JSON.stringify(summary,null,2));console.log('Finished',job.name,validation?.result||r.result);
 if(r.result==='fail'&&!r.download?.video)break; // Setup failures require diagnosis; completed failed exports still get inspected.
}
