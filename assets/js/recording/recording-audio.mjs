// Channel policy is explicit before encoding. Mono avoids cancellation introduced
// between encoded stereo channels; it still folds any genuinely stereo input.
// Default stays stereo until the product owner selects an audio policy.
export function recordingAudioDestination(context,{channels=2}={}){
  if(![1,2].includes(channels))throw Error('Recording audio requires one or two channels');
  const destination=context.createMediaStreamDestination();
  destination.channelCount=channels;
  destination.channelCountMode='explicit';
  destination.channelInterpretation='speakers';
  if(destination.channelCount!==channels)throw Error('Recording channel configuration was not applied');
  return destination;
}

// Direct engine: the same channel policy on a plain mixing bus, which the
// sample-clock tap reads in the recording context (media-clock.mjs).
export function recordingAudioBus(context,{channels=2}={}){
  if(![1,2].includes(channels))throw Error('Recording audio requires one or two channels');
  const bus=context.createGain();
  bus.channelCount=channels;bus.channelCountMode='explicit';bus.channelInterpretation='speakers';
  if(bus.channelCount!==channels)throw Error('Recording channel configuration was not applied');
  return bus;
}

// Inputs have one of two roles. "program" audio (shared tab, OS playback
// loopback, local media element) keeps its channel layout. "voice" audio
// (microphones and WebRTC voices) is a mono signal that browsers may deliver as
// two identical channels. In Firefox, a track created in another window's audio
// graph crosses into the recording graph through per-channel drift correction,
// and the two copies can slip apart by whole samples over a long call. Averaging
// them would then comb-filter the voice; taking channel 0 alone ("discrete"
// down-mix drops extra channels) cannot cancel, and the stereo bus re-centres it.
export function recordingInput(context,track,destination,{role='voice',gain=.2}={}){
  if(!['voice','program'].includes(role))throw Error('Unknown recording input role');
  const node=context.createMediaStreamSource(new MediaStream([track])),level=context.createGain();
  level.gain.value=gain;
  if(role==='voice'){level.channelCount=1;level.channelCountMode='explicit';level.channelInterpretation='discrete';}
  node.connect(level).connect(destination);
  return {track,node,gain:level,role,disconnect(){node.disconnect();level.disconnect();}};
}
