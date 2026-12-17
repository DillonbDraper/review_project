// Pre-encoder left/right snapshots of every routing used by the recorder. Each
// path carries one pilot frequency, so one stereo bus probe separates them.
import {recordingAudioDestination,recordingInput} from './recording-audio.mjs';
import {stereoPilot} from './stereo-phase.mjs';
export const pilots={legacy_stereo_voice:440,channel0_voice:550,mono_track_voice:660,same_context_control:330,cross_window_program:990};
let context,bus,probe,recorder,video,began,started,handle,writer,queue=Promise.resolve(),bytes=0,chunks=0,error=null,child,paintTimer;
const snapshot=seconds=>new Promise(yes=>{probe.port.onmessage=e=>yes(e.data);probe.port.postMessage({seconds});});
globalThis.CrossGraphBench={
 async start({load=0}={}){
  // Optional main-thread duty cycle at 30 Hz, like canvas composition under a
  // constrained CPU budget. Audio rendering itself stays on its own thread.
  if(load>0)this.loadTimer=setInterval(()=>{const end=performance.now()+load*1000/30;while(performance.now()<end);},1000/30);
  const frame=document.createElement('iframe');frame.src='/child.html';document.body.append(frame);
  await new Promise((yes,no)=>{frame.onload=yes;frame.onerror=no;});
  await new Promise(yes=>{const wait=()=>frame.contentWindow.CrossGraphChild?yes():setTimeout(wait,50);wait();});
  child=frame.contentWindow.CrossGraphChild;const tracks=await child.start();
  context=new AudioContext({sampleRate:48000});await context.resume();await context.audioWorklet.addModule('./audio-phase-worklet.mjs');
  bus=context.createGain();bus.channelCount=2;bus.channelCountMode='explicit';bus.channelInterpretation='speakers';
  const destination=recordingAudioDestination(context,{channels:2});bus.connect(destination);
  // Historical LiveRecorder.connectInput routing, unchanged.
  recordingInput(context,tracks.legacy,bus,{role:'program'});
  // Current voice policy.
  recordingInput(context,tracks.voice,bus,{role:'voice'});
  // A one-channel voice track, as browsers normally deliver real microphones.
  recordingInput(context,tracks.mono,bus,{role:'program'});
  recordingInput(context,tracks.program,bus,{role:'program'});
  const o=context.createOscillator(),g=context.createGain();o.frequency.value=330;g.gain.value=.012;o.connect(g).connect(bus);o.start();
  probe=new AudioWorkletNode(context,'phase-probe',{numberOfInputs:1,numberOfOutputs:1,channelCount:2,channelCountMode:'explicit'});
  bus.connect(probe).connect(context.destination);
  const canvas=document.createElement('canvas');canvas.width=64;canvas.height=48;document.body.append(canvas);
  const ctx=canvas.getContext('2d');began=performance.now();
  const paint=()=>{ctx.fillStyle='#123456';ctx.fillRect(0,0,64,48);ctx.fillStyle='white';ctx.fillText(String(Math.floor((performance.now()-began)/1000)),2,24);};
  paint();video=canvas.captureStream(4);paintTimer=setInterval(paint,250);
  await snapshot(.25);
  const directory=await navigator.storage.getDirectory();handle=await directory.getFileHandle('crossgraph.webm',{create:true});writer=await handle.createWritable();
  recorder=new MediaRecorder(new MediaStream([...video.getVideoTracks(),...destination.stream.getAudioTracks()]),{mimeType:'video/webm;codecs=vp8,opus',videoBitsPerSecond:32000,audioBitsPerSecond:128000});
  recorder.ondataavailable=e=>{if(!e.data.size)return;queue=queue.then(async()=>{await writer.write(e.data);bytes+=e.data.size;chunks++;}).catch(e=>{error=e.stack;});};
  recorder.onerror=e=>error=String(e.error);started=performance.now();recorder.start(1000);
  return this.status();
 },
 status(){return {elapsed_ms:performance.now()-began,recording_ms:started?performance.now()-started:null,context:{state:context?.state,sample_rate:context?.sampleRate},child:child?.state(),bytes,chunks,state:recorder?.state,error};},
 async sample(){
  const at=performance.now()-started,data=await snapshot(1),[left,right]=data.channels;
  return {recording_ms:at,sample_rate:data.sampleRate,channels:data.channels.length,
   pilots:Object.fromEntries(Object.entries(pilots).map(([name,f])=>[name,{frequency:f,...stereoPilot(left,right,f)}]))};
 },
 async stop(){
  await new Promise((yes,no)=>{const timer=setTimeout(()=>no(Error('Recorder stop timed out')),10000);recorder.onstop=()=>{clearTimeout(timer);yes();};recorder.stop();});
  await queue;await writer.close();clearInterval(paintTimer);clearInterval(this.loadTimer);video.getTracks().forEach(t=>t.stop());
  const result=this.status();await context.close();return result;
 },
 async read(offset,length){
  const file=await handle.getFile();
  const data=await new Promise(yes=>{const reader=new FileReader();reader.onload=()=>yes(reader.result.split(',')[1]);reader.readAsDataURL(file.slice(offset,offset+length));});
  return {size:file.size,data};
 },
};
