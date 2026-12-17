import {recordingAudioDestination} from './recording-audio.mjs';
const probes=new Map();let context,master,video,oscillators=[],cases=[],began;
function pilot(samples,frequency,rate){let re=0,im=0;for(let i=0;i<samples.length;i++){const angle=2*Math.PI*frequency*i/rate;re+=samples[i]*Math.cos(angle);im+=samples[i]*Math.sin(angle);}return{amplitude:2*Math.hypot(re,im)/samples.length,phase:Math.atan2(im,re)};}
async function probe(node){
 const worklet=new AudioWorkletNode(context,'phase-probe',{numberOfInputs:1,numberOfOutputs:1,channelCount:node.channelCount,channelCountMode:'explicit'});
 node.connect(worklet).connect(context.destination);probes.set(node,worklet);
}
async function snapshot(node){
 const w=probes.get(node);return new Promise(yes=>{w.port.onmessage=e=>{
  const ch=e.data.channels,mono=ch[0].map((v,i)=>ch.reduce((n,c)=>n+c[i],0)/ch.length);
  yes({sample_rate:e.data.sampleRate,channels:ch.length,pilots:Object.fromEntries([330,440,660,770].map(f=>[f,{channels:ch.map(c=>pilot(c,f,e.data.sampleRate)),mono:pilot(mono,f,e.data.sampleRate)}]))});
 };w.port.postMessage({seconds:.75});});
}
globalThis.AudioMonoBench={
 async start(config){
  context=new AudioContext({sampleRate:48000});await context.resume();await context.audioWorklet.addModule('./audio-phase-worklet.mjs');
  master=context.createChannelMerger(2);
  const tone=(frequency,channels)=>{
   const oscillator=context.createOscillator(),gain=context.createGain();oscillator.frequency.value=frequency;gain.gain.value=.012;oscillator.connect(gain);
   for(const channel of channels)gain.connect(master,0,channel);oscillator.start();oscillators.push(oscillator);
  };
  tone(440,[0,1]);tone(660,[0,1]);tone(330,[0]);tone(770,[1]);
  const canvas=document.createElement('canvas');canvas.width=64;canvas.height=48;document.body.append(canvas);
  const ctx=canvas.getContext('2d');began=performance.now();
  const paint=()=>{ctx.fillStyle='#123456';ctx.fillRect(0,0,64,48);ctx.fillStyle='white';ctx.fillText(String(Math.floor((performance.now()-began)/1000)),2,24);};
  paint();video=canvas.captureStream(4);this.paintTimer=setInterval(paint,250);
  const directory=await navigator.storage.getDirectory();
  for(const c of config){
   const destination=recordingAudioDestination(context,{channels:c.channels}),bus=context.createGain();
   bus.channelCount=c.channels;bus.channelCountMode='explicit';bus.channelInterpretation='speakers';
   master.connect(bus);bus.connect(destination);await probe(bus);
   const handle=await directory.getFileHandle(c.label+'.webm',{create:true}),writer=await handle.createWritable();
   // Wait for real frames with the requested channel layout before asking the
   // native encoder to initialize, rather than racing graph configuration.
   await snapshot(bus);
   const stream=new MediaStream([...video.getVideoTracks(),...destination.stream.getAudioTracks()]);
   const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8,opus',videoBitsPerSecond:32000,audioBitsPerSecond:c.bitrate});
   const state={...c,destination,bus,recorder,handle,writer,bytes:0,chunks:0,queue:Promise.resolve(),error:null};
   recorder.ondataavailable=e=>{if(!e.data.size)return;state.queue=state.queue.then(async()=>{await writer.write(e.data);state.bytes+=e.data.size;state.chunks++;}).catch(e=>{state.error=e.stack;});};
   recorder.onerror=e=>state.error=String(e.error);state.start_ms=performance.now()-began;recorder.start(1000);cases.push(state);
  }
  return this.status();
 },
 status(){return{elapsed_ms:performance.now()-began,sample_rate:context?.sampleRate,context_state:context?.state,
  cases:cases.map(s=>({label:s.label,channels:s.channels,bitrate:s.bitrate,start_ms:s.start_ms,stop_ms:s.stop_ms,requested_bitrate:s.recorder.audioBitsPerSecond,bytes:s.bytes,chunks:s.chunks,state:s.recorder.state,error:s.error}))};},
 async sample(){
  const rows=[];for(const s of cases)rows.push({label:s.label,at_ms:performance.now()-began,pre_encoder:await snapshot(s.bus)});return rows;
 },
 async stop(){
  for(const s of cases){s.stop_ms=performance.now()-began;await new Promise((yes,no)=>{const timer=setTimeout(()=>no(Error('Native recorder stop timed out')),10000);s.recorder.onstop=()=>{clearTimeout(timer);yes();};s.recorder.stop();});await s.queue;await s.writer.close();}
  clearInterval(this.paintTimer);oscillators.forEach(o=>o.stop());video.getTracks().forEach(t=>t.stop());
  const result=this.status();await context.close();return result;
 },
 async read(label,offset,length){
  const s=cases.find(c=>c.label===label),file=await s.handle.getFile();
  const data=await new Promise(yes=>{const reader=new FileReader();reader.onload=()=>yes(reader.result.split(',')[1]);reader.readAsDataURL(file.slice(offset,offset+length));});
  return{size:file.size,data};
 }
};
