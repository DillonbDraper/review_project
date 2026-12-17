// Research diagnostic for stereo-to-mono cancellation. Measures each pilot's
// complex amplitude per channel so the inter-channel phase is visible directly:
// independent L/R magnitudes cannot distinguish a correct centered voice from
// one whose channels have drifted apart in time.
export function pilotPhasor(samples,frequency,sampleRate=48000){
 let re=0,im=0;const w=2*Math.PI*frequency/sampleRate;
 // Hann window keeps neighbouring pilots (110 Hz apart or more) from leaking in.
 for(let i=0;i<samples.length;i++){
  const hann=.5-.5*Math.cos(2*Math.PI*i/(samples.length-1)),v=samples[i]*hann;
  re+=v*Math.cos(w*i);im-=v*Math.sin(w*i);
 }
 // Hann coherent gain is 0.5.
 const scale=4/samples.length;
 return {re:re*scale,im:im*scale,amplitude:Math.hypot(re,im)*scale,phase:Math.atan2(im,re)};
}

// Peak search on a fine grid around the nominal pilot. A recording clock that
// differs from the pilot generator's clock moves the pilot slightly.
export function stereoPilot(left,right,frequency,{sampleRate=48000,span=.01,step=.25}={}){
 if(left.length!==right.length||!left.length)throw Error('Stereo pilot needs equal, non-empty channels');
 let best=null;
 for(let f=frequency*(1-span);f<=frequency*(1+span);f+=step){
  const l=pilotPhasor(left,f,sampleRate),r=pilotPhasor(right,f,sampleRate),power=l.amplitude**2+r.amplitude**2;
  if(!best||power>best.power)best={frequency:f,l,r,power};
 }
 const {l,r}=best,mono=Math.hypot((l.re+r.re)/2,(l.im+r.im)/2);
 let difference=(r.phase-l.phase)*180/Math.PI;difference=((difference+540)%360)-180;
 return {frequency:best.frequency,left:l.amplitude,right:r.amplitude,mono,
  // Mono relative to the mean channel level: 1 when channels align, 0 when antiphase.
  mono_ratio:(l.amplitude+r.amplitude)?2*mono/(l.amplitude+r.amplitude):null,
  phase_difference_degrees:difference,
  // Equivalent interchannel delay for this pilot, modulo one period.
  interchannel_delay_ms:difference/360/best.frequency*1000};
}

export function interleavedStereo(pcm){
 const data=pcm instanceof Float32Array?pcm:new Float32Array(pcm.buffer,pcm.byteOffset,pcm.byteLength/4);
 const left=new Float32Array(data.length/2),right=new Float32Array(data.length/2);
 for(let i=0;i<left.length;i++){left[i]=data[2*i];right[i]=data[2*i+1];}
 return {left,right};
}
