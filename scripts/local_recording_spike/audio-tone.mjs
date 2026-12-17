// Fixture analysis only. WebRTC playout can slightly stretch the audio clock;
// a single exact-frequency DFT bin can miss an otherwise intact pilot tone.
export function tonePeak(samples,frequency){
 let peak={amplitude:0,frequency:null};
 for(let f=frequency*.99;f<=frequency*1.01;f+=.25){
  let a=0,b=0;for(let i=0;i<samples.length;i++){const angle=2*Math.PI*f*i/48000;a+=samples[i]*Math.cos(angle);b+=samples[i]*Math.sin(angle);}
  const amplitude=2*Math.hypot(a,b)/samples.length;if(amplitude>peak.amplitude)peak={amplitude,frequency:f};
 }
 return peak;
}
