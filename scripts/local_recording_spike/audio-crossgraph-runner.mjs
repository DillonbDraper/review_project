// Gap 4 reproduction: does a voice track created in another window's audio graph
// drift between its left and right channels before the encoder? Compares the
// historical route, the channel-0 voice policy, a one-channel track, a same-graph
// control and a genuinely stereo program track, then checks the saved Opus file
// at the same times. Owns a private PulseAudio server and a headless Firefox.
// Usage: CROSSGRAPH_SECONDS=660 node scripts/local_recording_spike/audio-crossgraph-runner.mjs OUTPUT_DIR
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createServer as netServer} from 'node:net';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openSync} from 'node:fs';
import {readFile,writeFile,mkdir,open} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {SpikeBrowser,until} from '../lib/spike_browser.mjs';
import {stereoPilot,interleavedStereo} from './stereo-phase.mjs';
const root=resolve(process.argv[2]),duration=Number(process.env.CROSSGRAPH_SECONDS||660),cpus=process.env.CROSSGRAPH_CPUS||'16-19';
assert(Number.isFinite(duration)&&duration>=20&&duration<=3600);
await mkdir(root,{recursive:true});
const report={date:new Date().toISOString(),result:'running',seconds:duration,cpus,
 scope:'Headless Firefox, private PulseAudio null sink, synthetic tones. Child-window AudioContext tracks into a parent recording graph; native MediaRecorder stereo Opus 128 kb/s.',
 samples:[],jobs:[]};
const save=()=>writeFile(join(root,'report.json'),JSON.stringify(report,null,2));
await writeFile(join(root,'report.json'),JSON.stringify(report,null,2),{flag:'wx'});
const modules=new Set(['audio-crossgraph-bench.mjs','audio-crossgraph-child.mjs','audio-phase-worklet.mjs','recording-audio.mjs','stereo-phase.mjs']);
const server=createServer(async(req,res)=>{
 const page=body=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8">'+body);};
 if(req.url==='/')return page('<title>Cross-graph audio</title><script type="module" src="/audio-crossgraph-bench.mjs"></script>');
 if(req.url==='/child.html')return page('<title>Child audio</title><script type="module" src="/audio-crossgraph-child.mjs"></script>');
 const name=req.url.slice(1);if(!modules.has(name)){res.writeHead(404);res.end();return;}
 res.setHeader('Content-Type','text/javascript');res.end(await readFile(new URL(name,import.meta.url)));
});
await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});
const freePort=()=>new Promise((yes,no)=>{const s=netServer();s.on('error',no);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>yes(p));});});
const url=`http://localhost:${server.address().port}/`,owned=[],env={...process.env},run=promisify(execFile);
function launch(name,bin,args){const fd=openSync(join(root,name+'.log'),'wx',0o600),child=spawn('taskset',['-c',cpus,bin,...args],{env,detached:true,stdio:['ignore',fd,fd]});owned.push(child);report.jobs.push({name,pid:child.pid});return child;}
try{
 const runtime=join(root,'pulse');await mkdir(runtime,{mode:0o700});
 env.PULSE_SERVER='unix:'+join(runtime,'native');env.PULSE_RUNTIME_PATH=runtime;
 await writeFile(join(root,'research.pa'),`load-module module-native-protocol-unix socket=${join(runtime,'native')} auth-anonymous=1\nload-module module-null-sink sink_name=crossgraph rate=48000 channels=2\nset-default-sink crossgraph\n`);
 const pulseBin='/nix/store/7r4f7r1xv1ssm3kh3518ldgdnp5w3lkf-pulseaudio-17.0/bin/';
 const pulse=launch('pulse','dbus-run-session',['--',pulseBin+'pulseaudio','--daemonize=no','--exit-idle-time=-1','--use-pid-file=no','--disable-shm=yes','--realtime=no','--no-cpu-limit','-n','--file='+join(root,'research.pa')]);
 await until(async()=>{if(pulse.exitCode!==null)throw Error('Private PulseAudio exited');try{report.audio_backend=(await run(pulseBin+'pactl',['--server',env.PULSE_SERVER,'info'],{env})).stdout;return true;}catch{return false;}},'private audio backend',15000);
 const profile=join(root,'firefox-profile'),port=await freePort();await mkdir(profile);
 await writeFile(join(profile,'user.js'),'user_pref("media.autoplay.default", 0);\nuser_pref("media.autoplay.block-webaudio", false);\n');
 launch('firefox','firefox',['--headless','--no-remote','--profile',profile,'--remote-debugging-port',String(port),'about:blank']);
 process.env.FIREFOX_DEBUG_URL=`ws://127.0.0.1:${port}/session`;
 await until(async()=>{try{return(await fetch(`http://127.0.0.1:${port}/`)).status<500;}catch{return false;}},'Firefox ready',30000);
 const browser=await SpikeBrowser.connect('firefox');report.browser=browser.version;
 try{
  const {context}=await browser.send('browsingContext.create',{type:'tab'}),tab={context,browser};browser.tabs.push(tab);
  await browser.send('browsingContext.navigate',{context,url,wait:'complete'});
  await until(()=>browser.evaluate(tab,'!!globalThis.CrossGraphBench'),'bench ready');
  report.load=Number(process.env.CROSSGRAPH_LOAD||0);report.begin=await browser.evaluate(tab,`CrossGraphBench.start({load:${report.load}})`);await save();
  let next=5;
  while(true){
   const status=await browser.evaluate(tab,'CrossGraphBench.status()');assert.equal(status.context.state,'running');assert(!status.error,status.error);report.latest=status;
   if(status.recording_ms>=duration*1000)break;
   if(status.recording_ms>=next*1000){report.samples.push(await browser.evaluate(tab,'CrossGraphBench.sample()'));next+=30;await save();
    const s=report.samples.at(-1);console.log(Math.round(s.recording_ms/1000),Object.entries(s.pilots).map(([k,p])=>k+':'+p.phase_difference_degrees.toFixed(0)+'/'+p.mono_ratio.toFixed(2)).join(' '));}
   await delay(1000);
  }
  report.end=await browser.evaluate(tab,'CrossGraphBench.stop()');assert(report.end.bytes>0);
  const path=join(root,'crossgraph.webm'),file=await open(path,'wx');let offset=0;
  try{while(offset<report.end.bytes){const part=await browser.evaluate(tab,`CrossGraphBench.read(${offset},262144)`),data=Buffer.from(part.data,'base64');assert(data.length>0);
   let written=0;while(written<data.length){const {bytesWritten}=await file.write(data,written,data.length-written);written+=bytesWritten;}offset+=data.length;}}
  finally{await file.close();}
  report.file=path;
 }finally{browser.socket.close();}
 // Post-encoder: same pilots, same times, from the saved file only.
 report.post_encoder=[];
 for(const s of report.samples){
  const at=s.recording_ms/1000;
  const {stdout}=await run('ffmpeg',['-v','error','-ss',String(at),'-i',report.file,'-t','1','-vn','-ac','2','-ar','48000','-f','f32le','pipe:1'],{encoding:'buffer',maxBuffer:1<<24});
  const {left,right}=interleavedStereo(new Uint8Array(stdout));if(left.length<40000)continue;
  report.post_encoder.push({recording_ms:s.recording_ms,pilots:Object.fromEntries(Object.entries(s.pilots).map(([name,p])=>[name,{frequency:p.frequency,...stereoPilot(left,right,p.frequency)}]))});
 }
 const last=report.samples.at(-1),lastPost=report.post_encoder.at(-1),floor=.7;
 report.summary=Object.fromEntries(Object.keys(last.pilots).map(name=>{
  const pre=report.samples.map(s=>s.pilots[name]),post=report.post_encoder.map(s=>s.pilots[name]);
  return [name,{pre_min_mono_ratio:Math.min(...pre.map(p=>p.mono_ratio)),pre_max_abs_phase_degrees:Math.max(...pre.map(p=>Math.abs(p.phase_difference_degrees))),
   post_min_mono_ratio:Math.min(...post.map(p=>p.mono_ratio)),post_max_abs_phase_degrees:Math.max(...post.map(p=>Math.abs(p.phase_difference_degrees))),
   // Encoder agreement: post-encoder phase within 10 degrees of the pre-encoder phase at the same time.
   encoder_preserves_phase:post.every((p,i)=>Math.abs(((p.phase_difference_degrees-pre[i].phase_difference_degrees+540)%360)-180)<10),
   final_pre_phase_degrees:last.pilots[name].phase_difference_degrees,final_post_phase_degrees:lastPost?.pilots[name].phase_difference_degrees}];
 }));
 const s=report.summary;
 report.findings={
  historical_route_drifts_pre_encoder:s.legacy_stereo_voice.pre_min_mono_ratio<floor,
  channel0_voice_stays_centred:s.channel0_voice.pre_min_mono_ratio>.98&&s.channel0_voice.post_min_mono_ratio>.95,
  one_channel_track_stays_centred:s.mono_track_voice.pre_min_mono_ratio>.98,
  same_graph_control_stays_centred:s.same_context_control.pre_min_mono_ratio>.98,
  cross_window_program_drifts:s.cross_window_program.pre_min_mono_ratio<.98,
  encoder_preserves_measured_phase:Object.values(s).every(x=>x.encoder_preserves_phase),
 };
 report.result='complete';
}catch(e){report.result='fail';report.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{
 for(const child of owned.toReversed()){if(child.exitCode!==null||child.signalCode!==null)continue;const exited=once(child,'exit');try{process.kill(-child.pid,'SIGTERM');await exited;}catch{}}
 server.closeAllConnections();await new Promise(yes=>server.close(yes));report.owned_processes_stopped=true;await save();
}
console.log(report.result,JSON.stringify(report.findings));
