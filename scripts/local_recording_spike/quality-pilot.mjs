// File-validation only: Goertzel evaluates the same DFT magnitude/grid as the
// original pilot checker, without two trig calls for every PCM sample.
export function qualityPilot(samples,frequency){
 let peak={amplitude:0,frequency:null};
 for(let f=frequency*.99;f<=frequency*1.01;f+=.25){
  const coefficient=2*Math.cos(2*Math.PI*f/48000);let previous=0,before=0;
  for(const sample of samples){const next=sample+coefficient*previous-before;before=previous;previous=next;}
  const power=Math.max(0,previous*previous+before*before-coefficient*previous*before);
  const amplitude=2*Math.sqrt(power)/samples.length;
  if(amplitude>peak.amplitude)peak={amplitude,frequency:f};
 }
 return peak;
}
