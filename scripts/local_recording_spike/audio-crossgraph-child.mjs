// Same-origin child window with its own AudioContext, like the workspace page's
// synthetic microphone. Its tracks reach the parent recording graph exactly as
// the fixture's host voice did in the historical window/loopback recording.
const context=new AudioContext({sampleRate:48000});
const voice=(frequency,channels)=>{
 const oscillator=context.createOscillator(),gain=context.createGain(),out=context.createMediaStreamDestination();
 if(channels)out.channelCount=channels;
 oscillator.frequency.value=frequency;gain.gain.value=.06;oscillator.connect(gain).connect(out);oscillator.start();
 return out.stream.getAudioTracks()[0];
};
globalThis.CrossGraphChild={
 async start(){
  await context.resume();
  // Genuinely stereo program: 990 Hz centred in both channels, 770 Hz left only.
  const merger=context.createChannelMerger(2),program=context.createMediaStreamDestination();
  for(const [frequency,channels] of [[990,[0,1]],[770,[0]]]){
   const o=context.createOscillator(),g=context.createGain();o.frequency.value=frequency;g.gain.value=.06;o.connect(g);
   for(const c of channels)g.connect(merger,0,c);o.start();
  }
  merger.connect(program);
  return {legacy:voice(440),voice:voice(550),mono:voice(660,1),program:program.stream.getAudioTracks()[0]};
 },
 state:()=>({state:context.state,sample_rate:context.sampleRate,current_time:context.currentTime}),
};
