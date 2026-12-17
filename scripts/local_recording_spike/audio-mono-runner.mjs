// Controlled native encoder A/B with identical inputs and bounded pre-encode
// snapshots. No real devices, application accounts or public media are used.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openSync} from 'node:fs';
import {readFile,writeFile,mkdir,open} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {SpikeBrowser,until} from '../lib/spike_browser.mjs';
const root=resolve(process.argv[2]),duration=Number(process.env.AUDIO_SECONDS||660),kinds=(process.env.AUDIO_BROWSERS||'firefox,chrome').split(',');
assert(Number.isFinite(duration)&&duration>=10&&duration<=1800);assert(kinds.every(k=>['firefox','chrome'].includes(k)));
await mkdir(root,{recursive:true});
const report={date:new Date().toISOString(),result:'running',seconds:duration,scope:'Same PCM into native stereo 128k, stereo 256k and mono 128k MediaRecorder; low-load 64x48 video, pre-encoder channel probes; no full-call performance claim.',browsers:[],jobs:[]};
const save=()=>writeFile(join(root,'report.json'),JSON.stringify(report,null,2));
await writeFile(join(root,'report.json'),JSON.stringify(report,null,2),{flag:'wx'});
const allowed=new Set(['audio-mono-bench.mjs','audio-phase-worklet.mjs','recording-audio.mjs']);
const server=createServer(async(req,res)=>{
 if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Audio compatibility lab</title><script type="module" src="/audio-mono-bench.mjs"></script>');return;}
 const name=req.url.slice(1);if(!allowed.has(name)){res.writeHead(404);res.end();return;}
 res.setHeader('Content-Type','text/javascript');res.end(await readFile(join('scripts/local_recording_spike',name)));
});
await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});
const url=`http://localhost:${server.address().port}/`,owned=[],env={...process.env};
function launch(name,bin,args){const fd=openSync(join(root,name+'.log'),'wx',0o600),child=spawn(bin,args,{env,detached:true,stdio:['ignore',fd,fd]});owned.push(child);report.jobs.push({name,pid:child.pid});return child;}
try{
 const runtime=join(root,'pulse');await mkdir(runtime,{mode:0o700});
 env.PULSE_SERVER='unix:'+join(runtime,'native');env.PULSE_RUNTIME_PATH=runtime;
 await writeFile(join(root,'research.pa'),`load-module module-native-protocol-unix socket=${join(runtime,'native')} auth-anonymous=1\nload-module module-null-sink sink_name=audio_test rate=48000 channels=2\nset-default-sink audio_test\n`);
 const pulseBin='/nix/store/7r4f7r1xv1ssm3kh3518ldgdnp5w3lkf-pulseaudio-17.0/bin/';
 const pulse=launch('pulse','dbus-run-session',['--',pulseBin+'pulseaudio','--daemonize=no','--exit-idle-time=-1','--use-pid-file=no','--disable-shm=yes','--realtime=no','--no-cpu-limit','-n','--file='+join(root,'research.pa')]);
 await until(async()=>{if(pulse.exitCode!==null)throw Error('Private PulseAudio exited');try{report.audio_backend=(await promisify(execFile)(pulseBin+'pactl',['--server',env.PULSE_SERVER,'info'],{env})).stdout;return true;}catch{return false;}},'private audio backend',15000);
 for(const kind of kinds){
  const profile=join(root,kind+'-profile');await mkdir(profile);const port=kind==='firefox'?9303:9304;
  if(kind==='firefox'){
   await writeFile(join(profile,'user.js'),'user_pref("media.autoplay.default", 0);\nuser_pref("media.autoplay.block-webaudio", false);\n');
   launch(kind,'firefox',['--headless','--no-remote','--profile',profile,'--remote-debugging-port',String(port),'about:blank']);process.env.FIREFOX_DEBUG_URL=`ws://127.0.0.1:${port}/session`;
  }else{
   launch(kind,'google-chrome',['--headless=new','--user-data-dir='+profile,'--remote-debugging-port='+port,'--no-first-run','--no-default-browser-check','--autoplay-policy=no-user-gesture-required','about:blank']);process.env.CHROME_DEBUG_URL=`http://127.0.0.1:${port}`;
  }
  await until(async()=>{try{return(await fetch(`http://127.0.0.1:${port}/${kind==='chrome'?'json/version':''}`)).status<500;}catch{return false;}},'encoder browser ready',30000);
  const browser=await SpikeBrowser.connect(kind),row={kind,version:browser.version,status:'running',samples:[]};report.browsers.push(row);await save();let tab;
  try{
   if(kind==='firefox'){
    const {context}=await browser.send('browsingContext.create',{type:'tab'});tab={context,browser};browser.tabs.push(tab);
    await browser.send('browsingContext.navigate',{context,url,wait:'complete'});
   }else{
    const {targetId}=await browser.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await browser.send('Target.attachToTarget',{targetId,flatten:true});tab={context:targetId,session:sessionId,browser};browser.tabs.push(tab);
    await browser.send('Page.enable',{},sessionId);await browser.send('Runtime.enable',{},sessionId);await browser.send('Page.navigate',{url},sessionId);
   }
   await until(()=>browser.evaluate(tab,'!!globalThis.AudioMonoBench'),'audio benchmark ready');
   const selected=(process.env.AUDIO_CASES||'stereo-128,stereo-256,mono-128').split(',');
   const configs=[{label:'stereo-128',channels:2,bitrate:128000},{label:'stereo-256',channels:2,bitrate:256000},{label:'mono-128',channels:1,bitrate:128000}].filter(c=>selected.includes(c.label));assert(configs.length>0);
   row.begin=await browser.evaluate(tab,`AudioMonoBench.start(${JSON.stringify(configs)})`);
   let nextSample=2;
   while(true){
    const status=await browser.evaluate(tab,'AudioMonoBench.status()');assert.equal(status.context_state,'running');assert(status.cases.every(c=>c.state==='recording'&&!c.error));row.latest=status;
    if(status.elapsed_ms>=duration*1000)break;
    if(status.elapsed_ms>=nextSample*1000){row.samples.push(await browser.evaluate(tab,'AudioMonoBench.sample()'));nextSample+=30;await save();console.log(kind,'audio sample',Math.round(status.elapsed_ms/1000));}
    await delay(1000);
   }
   row.end=await browser.evaluate(tab,'AudioMonoBench.stop()');assert(row.end.cases.every(c=>c.bytes>0&&!c.error));row.files=[];
   for(const c of row.end.cases){
    const path=join(root,kind+'-'+c.label+'.webm'),writer=await open(path,'wx');let offset=0;
    try{while(offset<c.bytes){const part=await browser.evaluate(tab,`AudioMonoBench.read(${JSON.stringify(c.label)},${offset},262144)`),data=Buffer.from(part.data,'base64');assert(data.length>0);assert.equal(part.size,c.bytes);
      let written=0;while(written<data.length){const {bytesWritten}=await writer.write(data,written,data.length-written);assert(bytesWritten>0);written+=bytesWritten;}offset+=data.length;}}
    finally{await writer.close();}
    row.files.push({...c,path});
   }
   row.status='captured';
  }catch(e){row.status='fail';row.error=e.stack;throw e;}
  finally{browser.socket.close();await save();}
 }
 report.result='captured-awaiting-validation';
}catch(e){report.result='fail';report.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{
 for(const child of owned.toReversed()){if(child.exitCode!==null||child.signalCode!==null)continue;const exited=once(child,'exit');try{process.kill(-child.pid,'SIGTERM');await exited;}catch{}}
 server.closeAllConnections();await new Promise(yes=>server.close(yes));report.owned_processes_stopped=true;await save();
}
console.log(report.result);
