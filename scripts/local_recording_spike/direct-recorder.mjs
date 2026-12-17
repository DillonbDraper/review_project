// Research MediaRecorder-shaped adapter: explicit canvas frames avoid refresh-
// driver capture throttling. Append-only WebM still feeds the durable journal.
import {Output,WebMOutputFormat,StreamTarget,CanvasSource,MediaStreamAudioTrackSource,AudioSampleSource,AudioSample} from './generated/mediabunny-preserving.mjs';
import {frameClock} from './frame-clock.mjs';
export class DirectRecorder extends EventTarget {
 constructor(canvas,audioTrack,{videoBitsPerSecond=2500000,audioBitsPerSecond=128000,fps=30,latencyMode='realtime'}={}){
  super();this.state='inactive';this.mimeType='video/webm;codecs=vp8,opus';this.videoBitsPerSecond=videoBitsPerSecond;
  this.fps=fps;this.pending=[];this.pendingBytes=0;this.written=0;
  this.audit={engine:'Mediabunny CanvasSource / WebCodecs',video_packets:0,audio_packets:0,max_pending_mux_bytes:0};
  this.output=new Output({format:new WebMOutputFormat({appendOnly:true,minimumClusterDuration:1}),target:new StreamTarget(new WritableStream({write:chunk=>{
   if(chunk.position!==this.written)throw Error('Direct recording mux attempted a non-append write');
   this.written+=chunk.data.length;this.pending.push(chunk.data.slice());this.pendingBytes+=chunk.data.length;
   this.audit.max_pending_mux_bytes=Math.max(this.audit.max_pending_mux_bytes,this.pendingBytes);
   if(this.pendingBytes>8*1024*1024)throw Error('Direct recording mux exceeded the bounded pending buffer');
  }}),{chunked:false})});
  this.video=new CanvasSource(canvas,{codec:'vp8',bitrate:videoBitsPerSecond,keyFrameInterval:1,latencyMode,
   onEncoderConfig:config=>this.audit.video_config=config,onEncodedPacket:()=>this.audit.video_packets++});
  const audioConfig={codec:'opus',bitrate:audioBitsPerSecond,onEncoderConfig:config=>this.audit.audio_config=config,onEncodedPacket:()=>this.audit.audio_packets++};
  // audioTrack===null: the caller supplies sample-clock audio through
  // addAudio() (media-clock.mjs). Otherwise Mediabunny pulls the track itself;
  // in Firefox that path stamps its first sample zero on a second clock.
  this.sampleAudio=audioTrack===null;
  this.audio=this.sampleAudio?new AudioSampleSource(audioConfig):new MediaStreamAudioTrackSource(audioTrack,audioConfig,{timestampBase:'zero'});
  this.audit.audio_source=this.sampleAudio?'AudioSampleSource (recording-context sample clock)':'MediaStreamAudioTrackSource (timestampBase zero)';
  this.audioQueue=[];this.audioQueuedFrames=0;this.audioChain=Promise.resolve();
  // Worker snapshots have variable wall-clock spacing. Supplying a nominal
  // track frameRate makes the WebM muxer snap them to a grid, collapsing two
  // distinct capture times. Keep the actual timestamps, including real gaps.
  this.output.addVideoTrack(this.video);this.output.addAudioTrack(this.audio);
  if(!this.sampleAudio)this.audio.errorPromise.catch(error=>this.fail(error));
 }
 // Planar float audio with an explicit recording timestamp (seconds). Queued
 // until the output starts; encoder backpressure is bounded, never dropped.
 addAudio(data,frames,seconds,{channels,sampleRate}){
  if(!this.sampleAudio)throw Error('This recorder pulls audio from a track');
  if(this.state==='inactive'&&this.started)return;
  this.audioQueue.push({data,frames,seconds,channels,sampleRate});this.audioQueuedFrames+=frames;
  this.audit.max_audio_queue_frames=Math.max(this.audit.max_audio_queue_frames||0,this.audioQueuedFrames);
  if(this.audioQueuedFrames>10*sampleRate){this.fail(Error('Direct recording audio encoder fell more than 10 s behind'));return;}
  if(this.state==='recording')this.drainAudio();
 }
 drainAudio(){
  while(this.audioQueue.length){
   const block=this.audioQueue.shift();
   this.audioChain=this.audioChain.then(async()=>{
    this.audioQueuedFrames-=block.frames;
    if(this.audioClosed)return;
    const sample=new AudioSample({data:block.data,format:'f32-planar',numberOfChannels:block.channels,sampleRate:block.sampleRate,timestamp:block.seconds});
    try{await this.audio.add(sample);this.audit.audio_samples_added=(this.audit.audio_samples_added||0)+block.frames;}finally{sample.close();}
   }).catch(error=>{if(!this.audioClosed)this.fail(error);});
  }
 }
 async start(timeslice=1000){
  if(this.state!=='inactive')throw Error('Direct recorder already started');
  await this.output.start();this.state='recording';this.started=true;
  if(this.sampleAudio)this.drainAudio();
  this.stopFlush=frameClock(()=>this.flush(),error=>this.fail(error),{fps:1000/timeslice});
 }
 addFrame(seconds){
  if(this.state!=='recording')return;
  const tick=Math.round(seconds*1000);
  if(this.lastTick!==undefined&&tick<=this.lastTick){this.audit.same_tick_frames_skipped=(this.audit.same_tick_frames_skipped||0)+1;return;}
  this.lastTick=tick;return this.video.add(tick/1000,1/this.fps);
 }
 flush(){
  if(!this.pendingBytes)return;
  const data=new Blob(this.pending,{type:this.mimeType});this.pending=[];this.pendingBytes=0;
  this.dispatchEvent(new BlobEvent('dataavailable',{data}));
 }
 fail(error){
  this.audit.error=error.message;
  this.dispatchEvent(new ErrorEvent('error',{error,message:error.message}));
  this.stop();
 }
 stop(){
  if(this.state==='inactive')return;this.state='inactive';this.stopFlush?.();
  // Sample audio already handed over is encoded before the sources close.
  const pending=this.sampleAudio?this.audioChain:Promise.resolve();
  pending.catch(()=>{}).then(()=>{this.audioClosed=true;this.video.close();this.audio.close();return this.output.finalize();}).catch(error=>{
   this.audit.error=error.message;this.dispatchEvent(new ErrorEvent('error',{error,message:error.message}));
  }).finally(()=>{this.flush();this.dispatchEvent(new Event('stop'));});
 }
}
