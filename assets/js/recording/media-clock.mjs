// RECORDING_GAPS item 3 (A/V sync). The direct engine puts both tracks on one
// clock: the recording AudioContext's sample clock.
//  - Audio is tapped from the recording bus by an AudioWorklet on that same
//    context and stamped by its sample position. This replaces Mediabunny's
//    Firefox fallback (a second AudioContext with a ScriptProcessor whose first
//    sample is stamped zero whenever it happens to arrive).
//  - By default, video and bookmarks map performance.now() onto that clock through
//    AudioContext.getOutputTimestamp(), which pairs an output sample position
//    with the moment the device presents it. The mapping is smoothed and keeps
//    tracking to compensate for audio-device/system drift. For local playback
//    in the Chrome pilot, localPictureClock also accounts for the difference
//    between the selected picture and the audio being rendered.
// Recording zero is the sample presented at the recording's performance start.

// Smoothed context-minus-performance offset (ms). A median of recent readings
// rejects single bad readings; the slow EMA keeps video timestamps smooth while
// following drift (~40 ppm here, i.e. 0.04 ms/s against a 5-s time constant).
export function offsetEstimator({gain=.05,window=5}={}){
  const recent=[];let offset=null,readings=0;
  return {
    add(d){
      if(!Number.isFinite(d))return offset;
      readings++;recent.push(d);if(recent.length>window)recent.shift();
      const median=[...recent].sort((a,b)=>a-b)[Math.floor(recent.length/2)];
      // Running mean while readings are few, then the slow EMA.
      offset=offset===null?median:offset+Math.max(gain,1/readings)*(median-offset);
      return offset;
    },
    get offset(){return offset;},
    get readings(){return readings;},
  };
}

// In Chrome, a MediaElementAudioSourceNode advances the player's playhead
// with the samples being rendered. The displayed picture can be earlier or
// later than that playhead, particularly when the tab is hidden. Convert the
// picture's media timestamp to the recording sample timeline at playback rate.
// Keep the ordinary clock for pauses, seeks, stale pictures and source changes.
export function localPictureClock(){
  let last=-1;
  const audit={mapped:0,fallback:0,clamped:0};
  return {
    audit,
    get lastMs(){return last;},
    stamp(now,renderMs,positionMs,pictureMs,rate){
      const projected=Number.isFinite(rate)&&rate>0?renderMs+(pictureMs-positionMs)/rate:NaN;
      // Discard implausible corrections beyond three 30 fps frame periods.
      const valid=Number.isFinite(projected)&&projected>=0&&Math.abs(projected-now)<=100;
      if(valid)audit.mapped++;
      else audit.fallback++;
      const tick=Math.floor(valid?projected:now);
      // A repeated source picture can still contain new drawings. Never move
      // the recording backwards, including transitions to a different source.
      if(tick<=last)audit.clamped++;
      last=Math.max(last+1,tick);
      return last;
    },
  };
}

// Turns tapped blocks (absolute context frame positions) into contiguous,
// sample-exact recording audio starting at frame `zero`. Frames before zero are
// trimmed; a hole (never expected from a worklet) is filled with silence and an
// overlap is trimmed, both counted, so timestamps stay strictly contiguous.
export function audioAligner(zero,channels){
  let next=zero;const audit={blocks:0,frames:0,padded_frames:0,trimmed_frames:0,discontinuities:0};
  return {
    audit,
    // Returns [{data (planar f32), frames, frame}] with frame relative to zero.
    push({frame,frames,data}){
      const out=[];audit.blocks++;
      if(frame>next){
        const hole=frame-next;
        if(next!==zero||audit.frames>0)audit.discontinuities++;
        audit.padded_frames+=hole;out.push({data:new Float32Array(hole*channels),frames:hole,frame:next-zero});next=frame;
      }
      const skip=Math.min(frames,next-frame);
      if(skip>0){
        if(audit.frames>0)audit.discontinuities++;
        audit.trimmed_frames+=skip;
      }
      const keep=frames-skip;
      if(keep>0){
        let kept=data;
        if(skip>0){kept=new Float32Array(keep*channels);for(let c=0;c<channels;c++)kept.set(data.subarray(c*frames+skip,(c+1)*frames),c*keep);}
        out.push({data:kept,frames:keep,frame:next-zero});next+=keep;audit.frames+=keep;
      }
      return out;
    },
  };
}

const TAP=`class RecordingTap extends AudioWorkletProcessor{
 constructor(options){super();const p=options.processorOptions;this.channels=p.channels;this.size=p.frames;this.fill=0;this.first=0;this.stopped=false;this.data=new Float32Array(this.channels*this.size);
  this.port.onmessage=e=>{if(e.data==='stop'){this.post();this.stopped=true;this.port.postMessage({done:true});}};}
 post(){
  if(!this.fill)return;const frames=this.fill;let data=this.data;
  if(frames<this.size){data=new Float32Array(this.channels*frames);for(let c=0;c<this.channels;c++)data.set(this.data.subarray(c*this.size,c*this.size+frames),c*frames);}
  this.port.postMessage({frame:this.first,frames,data},[data.buffer]);this.fill=0;this.data=new Float32Array(this.channels*this.size);
 }
 process(inputs){
  if(this.stopped)return false;const input=inputs[0],n=input[0]?.length??128;
  if(!this.fill)this.first=currentFrame;
  for(let c=0;c<this.channels;c++){const src=input[c]??input[0];if(src)this.data.set(src,c*this.size+this.fill);}
  this.fill+=n;if(this.fill>=this.size)this.post();return true;
 }
}
registerProcessor('recording-tap',RecordingTap);`;
const loaded=new WeakSet();

// Planar float blocks of `frames` samples, each with its absolute context frame.
// 4096 frames (~85 ms): the same main-thread message rate as Mediabunny's
// ScriptProcessor reader it replaces; timestamps do not depend on block size.
export async function recordingTap(context,source,{channels,frames=4096,onBlock}){
  if(frames%128)throw Error('Tap block must be a whole number of render quanta');
  if(!loaded.has(context)){
    const url=URL.createObjectURL(new Blob([TAP],{type:'text/javascript'}));
    try{await context.audioWorklet.addModule(url);}finally{URL.revokeObjectURL(url);}
    loaded.add(context);
  }
  const node=new AudioWorkletNode(context,'recording-tap',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1],
    channelCount:channels,channelCountMode:'explicit',channelInterpretation:'speakers',processorOptions:{channels,frames}});
  let finished;const done=new Promise(resolve=>{finished=resolve;});
  node.port.onmessage=e=>{if(e.data.done)finished();else onBlock(e.data);};
  // The processor writes silence; the connection only keeps it rendering.
  source.connect(node);node.connect(context.destination);
  return {node,async stop(){
    node.port.postMessage('stop');
    await Promise.race([done,new Promise(resolve=>setTimeout(resolve,500))]);
    source.disconnect(node);node.disconnect();
  }};
}

// The performance-to-recording mapping. Reads the context's output timestamp
// often during warm-up and every intervalMs afterwards (timers are throttled in
// hidden tabs; the reading itself comes from the audio thread, so a late timer
// does not bias it).
export function outputClock(context,{intervalMs=250,warmupMs=20,warmupReadings=25,traceMs=10000}={}){
  const estimator=offsetEstimator(),trace=[];let zero=null,first=null,mode=null,timer=null,lastTrace=-Infinity,unavailable=0;
  // One method for the whole recording: the two differ by tens of ms here
  // (avsync-3 mixed them and its offset jumped 37 ms). Output timestamps are
  // used once valid; the fallback only when they never become valid.
  const fallback=()=>(context.currentTime-(context.baseLatency||0)-(context.outputLatency||0))*1000-performance.now();
  const read=()=>{
    if(mode==='current-time')return fallback();
    const t=context.getOutputTimestamp?.();
    if(t&&t.performanceTime>0&&t.contextTime>0){mode='output-timestamp';return t.contextTime*1000-t.performanceTime;}
    unavailable++;
    return NaN;
  };
  const tick=()=>{
    estimator.add(read());
    const at=zero===null?null:performance.now()+estimator.offset-zero;
    if(at!==null&&at-lastTrace>=traceMs){
      trace.push([Math.round(at),+(estimator.offset-first).toFixed(2)]);lastTrace=at;
      if(trace.length>720)trace.splice(0,trace.length,...trace.filter((_,i)=>i%2===0));
    }
    timer=setTimeout(tick,estimator.readings<warmupReadings?warmupMs:intervalMs);
  };
  tick();
  return {
    get anchored(){return zero!==null;},
    // Wait for several valid output timestamps before recording zero is chosen.
    // avsync-5 anchored ~60 ms after creation, before the first valid one, and
    // its fallback mapping put audio ~46 ms late with 1.2 ms/min residual drift.
    // The fallback is used only if none arrive within timeoutMs.
    async ready({readings=5,timeoutMs=2000}={}){
      const began=performance.now();
      while(estimator.readings<readings&&performance.now()-began<timeoutMs)await new Promise(resolve=>setTimeout(resolve,warmupMs));
      if(estimator.readings===0){mode='current-time';estimator.add(fallback());}
      return {mapping:mode,readings:estimator.readings,waited_ms:performance.now()-began};
    },
    // Recording zero: the context position presented at performance time `at`.
    anchor(at){
      if(estimator.offset===null){
        // Output timestamps not valid yet: wait for none, use the fallback for this recording.
        mode='current-time';estimator.add(fallback());
      }
      first=estimator.offset;zero=at+first;
      return {zero_context_ms:zero,zero_frame:Math.round(zero*context.sampleRate/1000)};
    },
    recordingMs(at=performance.now()){return at+estimator.offset-zero;},
    zeroFrame(){return Math.round(zero*context.sampleRate/1000);},
    // The worklet captures samples at render time, before speaker output.
    renderMs(){return 1000*(context.currentTime-this.zeroFrame()/context.sampleRate);},
    stop(){clearTimeout(timer);timer=null;},
    diagnostics(){
      return {reference:'recording AudioContext sample clock',mapping:mode,readings:estimator.readings,unavailable_readings:unavailable,
        anchor_offset_ms:first,offset_change_ms:first===null?null:estimator.offset-first,
        offset_change_trace:trace,trace_basis:'[recording_ms, context-minus-performance offset change in ms]; slope is audio/system clock drift'};
    },
  };
}
