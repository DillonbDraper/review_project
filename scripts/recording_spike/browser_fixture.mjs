// Installed only by CDP in isolated test contexts. No screen capture, iframe
// capture or production bundle changes. Synthetic devices still traverse WebRTC.
export function installRecordingFixture() {
  const state={offset:null,origin:null,streams:[],recorders:[],peers:[],errors:[]};
  globalThis.__recordingFixture=state;
  const NativePeer=RTCPeerConnection;
  globalThis.RTCPeerConnection=class extends NativePeer {
    constructor(...args){super(...args);state.peers.push(this);}
  };
  addEventListener('error',event=>state.errors.push(String(event.message)));
  addEventListener('unhandledrejection',event=>state.errors.push(String(event.reason)));
  state.serverTime=()=>performance.now()+state.offset;
  state.elapsed=()=>state.origin===null?0:Math.max(0,state.serverTime()-state.origin);
  state.calibrate=async(api,token,origin)=>{
    const samples=[];
    for(let i=0;i<8;i++){
      const before=performance.now();
      const {server_ms}=await fetch(api+'/api/clock',{headers:{authorization:'Bearer '+token}}).then(r=>r.json());
      const after=performance.now();samples.push({rtt_ms:after-before,offset:server_ms-(before+after)/2});
    }
    samples.sort((a,b)=>a.rtt_ms-b.rtt_ms);state.offset=samples[0].offset;state.origin=origin;
    return {best_rtt_ms:samples[0].rtt_ms,samples};
  };
  navigator.mediaDevices.getUserMedia=async request=>{
    const tracks=[];
    if(request.video){
      const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
      const ctx=canvas.getContext('2d');
      const paint=()=>{
        ctx.fillStyle='#163247';ctx.fillRect(0,0,320,180);
        const counter=Math.floor(state.elapsed()/10);
        for(let bit=0;bit<20;bit++){
          ctx.fillStyle=(counter>>bit)&1?'white':'black';ctx.fillRect(bit*10,0,10,18);
        }
        ctx.fillStyle='#75e8bc';ctx.font='bold 18px sans-serif';ctx.fillText('SYNTHETIC PARTICIPANT',12,55);
        ctx.font='28px monospace';ctx.fillText((state.elapsed()/1000).toFixed(2)+'s',12,100);
        ctx.fillStyle='#f3bb68';ctx.fillRect(12+(counter%240),140,20,20);
        state.animation=requestAnimationFrame(paint);
      };
      paint();tracks.push(canvas.captureStream(30).getVideoTracks()[0]);
    }
    if(request.audio){
      const audio=new AudioContext({sampleRate:48000});await audio.resume();
      const oscillator=audio.createOscillator(),gain=audio.createGain(),output=audio.createMediaStreamDestination();
      oscillator.frequency.value=state.frequency||440;gain.gain.value=.06;
      oscillator.connect(gain).connect(output);oscillator.start();
      state.audio=audio;tracks.push(output.stream.getAudioTracks()[0]);
    }
    const stream=new MediaStream(tracks);state.streams.push(stream);return stream;
  };
  state.startRecording=async()=>{
    const local=new MediaStream(state.streams.flatMap(s=>s.getTracks()).filter(t=>t.readyState==='live'));
    const remoteTracks=state.peers.flatMap(p=>p.connectionState==='connected'?p.getReceivers().map(r=>r.track):[])
      .filter(t=>t.readyState==='live'&&!t.muted);
    const remote=new MediaStream(remoteTracks);
    for(const [name,stream] of [['host',local],['guest',remote]]){
      if(stream.getAudioTracks().length!==1||stream.getVideoTracks().length!==1)throw Error(name+' must have one audio and video track');
      const cloned=new MediaStream(stream.getTracks().map(t=>t.clone()));
      const mime='video/webm;codecs=vp8,opus';
      if(!MediaRecorder.isTypeSupported(mime))throw Error('VP8/Opus MediaRecorder unavailable');
      const recorder=new MediaRecorder(cloned,{mimeType:mime,videoBitsPerSecond:1000000,audioBitsPerSecond:64000});
      const entry={name,recorder,stream:cloned,chunks:[],timecodes:[],start_ms:state.elapsed()};
      recorder.addEventListener('dataavailable',e=>{if(e.data.size){entry.chunks.push(e.data);entry.timecodes.push({timecode:e.timecode,delivered_ms:state.elapsed(),bytes:e.data.size});}});
      recorder.addEventListener('error',e=>state.errors.push(String(e.error)));
      state.recorders.push(entry);
      await new Promise(resolve=>{recorder.addEventListener('start',()=>{entry.started_event_ms=state.elapsed();resolve();},{once:true});recorder.start(500);});
    }
    return state.recorders.map(({name,start_ms,started_event_ms})=>({name,start_ms,started_event_ms}));
  };
  state.stopRecording=async()=>{
    const results=[];
    for(const entry of state.recorders){
      await new Promise(resolve=>{entry.recorder.addEventListener('stop',resolve,{once:true});entry.recorder.stop();});
      entry.stream.getTracks().forEach(t=>t.stop());
      const blob=new Blob(entry.chunks,{type:entry.recorder.mimeType});
      // A WebM MIME type can contain a comma inside its codecs parameter.
      const base64=await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',').at(-1));reader.readAsDataURL(blob);});
      results.push({name:entry.name,start_ms:entry.start_ms,started_event_ms:entry.started_event_ms,
        stop_ms:state.elapsed(),timecodes:entry.timecodes,bytes:blob.size,base64});
    }
    return results;
  };
  state.renderOverlay=model=>{
    const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;
    const ctx=canvas.getContext('2d');ctx.lineCap='round';ctx.lineJoin='round';
    for(const shape of [...(model?.elements||[]),...(model?.preview?[model.preview]:[])]){
      ctx.globalCompositeOperation=shape.erase?'destination-out':'source-over';
      ctx.strokeStyle=shape.color;ctx.fillStyle=shape.color;ctx.lineWidth=shape.width*360/720;
      for(const path of shape.paths){
        if(path.length===1){ctx.beginPath();ctx.arc(path[0][0]*640,path[0][1]*360,ctx.lineWidth/2,0,Math.PI*2);ctx.fill();}
        else if(path.length){ctx.beginPath();ctx.moveTo(path[0][0]*640,path[0][1]*360);for(const p of path.slice(1))ctx.lineTo(p[0]*640,p[1]*360);ctx.stroke();}
      }
    }
    return canvas.toDataURL('image/png').split(',')[1];
  };
}
