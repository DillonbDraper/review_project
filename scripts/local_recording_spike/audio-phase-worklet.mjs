// Bounded, simultaneous pre-encoder PCM snapshots. No audio is altered here.
class PhaseProbe extends AudioWorkletProcessor {
  constructor(){super();this.port.onmessage=e=>{
    this.count=Math.round(e.data.seconds*sampleRate);this.channels=[];this.offset=0;
  };}
  process(inputs,outputs){
    const input=inputs[0];
    if(this.count&&input?.length){
      if(!this.channels.length)this.channels=Array.from({length:input.length},()=>new Float32Array(this.count));
      const n=Math.min(input[0].length,this.count-this.offset);
      for(let c=0;c<this.channels.length;c++)this.channels[c].set(input[c].subarray(0,n),this.offset);
      this.offset+=n;
      if(this.offset===this.count){this.port.postMessage({sampleRate,channels:this.channels},this.channels.map(c=>c.buffer));this.count=0;this.channels=[];}
    }
    // Silent monitoring output drives the probe without sending pilots to the
    // real audio device (and without making an acoustic/loopback path).
    for(const channel of outputs[0]||[])channel.fill(0);
    return true;
  }
}
registerProcessor('phase-probe',PhaseProbe);
