// Research adapter over the real workspace. It owns no room/device policy and
// never stops application capture tracks or sends media to the application server.
import {frameClock,canvasStream,refreshKeepalive} from './frame-clock.mjs';
import {workspaceSwitchingSource,sourceVisits} from './switching-source.mjs';
import {syncDisplayAudio} from './display-audio-router.mjs';
import {sourceTimeline} from './source-timeline.mjs';
import {recordingQuality} from './recording-quality.mjs';
import {referenceSampler} from './reference-sampler.mjs';
import {recordingAudioDestination,recordingAudioBus,recordingInput} from './recording-audio.mjs';
import {outputClock,recordingTap,audioAligner} from './media-clock.mjs';
export function observeRoom(win,onEvent){
  const observed={streams:new Set(),peers:new Set(),sockets:new Set(),drawing:null};
  const capture=win.navigator.mediaDevices.getUserMedia.bind(win.navigator.mediaDevices);
  win.navigator.mediaDevices.getUserMedia=async constraints=>{
    const stream=await capture(constraints);observed.streams.add(stream);
    for(const track of stream.getTracks())track.addEventListener('ended',()=>{
      if(stream.getTracks().every(t=>t.readyState==='ended'))observed.streams.delete(stream);
    });return stream;
  };
  const peerMethods=['setLocalDescription','setRemoteDescription','addTrack','getReceivers','getStats'];
  for(const name of peerMethods){
    const original=win.RTCPeerConnection.prototype[name];if(!original)continue;
    win.RTCPeerConnection.prototype[name]=function(...args){
      if(!observed.peers.has(this)){
        observed.peers.add(this);this.addEventListener('connectionstatechange',()=>{
          if(this.connectionState==='closed')observed.peers.delete(this);
        });
      }
      return original.apply(this,args);
    };
  }
  const send=win.WebSocket.prototype.send;
  win.WebSocket.prototype.send=function(...args){
    if(this.url?.includes('/room-socket/')&&!observed.sockets.has(this)){
      const socket=this;observed.sockets.add(socket);
      socket.addEventListener('close',()=>observed.sockets.delete(socket));
      socket.addEventListener('message',event=>{
        try{
          const [, ,topic,type,payload]=JSON.parse(event.data);
          if(!topic?.startsWith('room:'))return;
          observed.roomId=topic.slice(5);
          if(type==='drawing')observed.drawing=payload.drawing;
          if(['chat_message','drawing','room_state','room_ended','room_restart'].includes(type))onEvent(type,payload);
        }catch{/* Ignore unrelated transport frames. */}
      });
    }
    return send.apply(this,args);
  };
  return observed;
}

export const candidates=['video/webm;codecs=vp8,opus','video/webm;codecs=vp9,opus',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4'];

export class LiveRecorder {
  constructor({frame,canvas,store,onChange=()=>{}}){
    Object.assign(this,{frame,canvas,store,onChange});this.audioElements=new WeakMap();this.inputs=new Map();
    document.addEventListener('visibilitychange',()=>{
      if(!this.active)return;
      const hidden=document.visibilityState==='hidden';
      const label=hidden?'Recording tab hidden; worker capture continues':'Recording tab visible again';
      this.meta.warnings.push({at_ms:this.elapsed(),message:label});this.bookmark('system',label);this.onChange();
    });
  }
  get active(){return !!this.recorder&&this.recorder.state!=='inactive';}
  // Recording time. On the sample clock (direct engine) video frames, bookmarks
  // and audio share one reference; otherwise performance time since start.
  elapsed(){return this.clock?.anchored?this.clock.recordingMs():performance.now()-this.started;}
  onAudioBlock(block){
    if(!this.aligner){
      // Before recording zero: keep about 3 s so the anchor can reach back.
      this.preAnchorAudio.push(block);
      if(this.preAnchorAudio.length>40)this.preAnchorAudio.shift();
      return;
    }
    const sampleRate=this.context.sampleRate,channels=this.destination.channelCount;
    for(const part of this.aligner.push(block))this.recorder.addAudio(part.data,part.frames,part.frame/sampleRate,{channels,sampleRate});
  }
  // Voices take one channel; program audio keeps its layout (recording-audio.mjs).
  // legacyStereoVoices reproduces the historical routing for A/B research only.
  connectInput(track,role='voice'){
    if(this.inputs.has(track.id)||track.readyState!=='live')return;
    const effective=role==='voice'&&this.researchOptions?.legacyStereoVoices?'program':role;
    this.inputs.set(track.id,recordingInput(this.context,track,this.destination,{role:effective}));
  }
  syncAudio(){
    if(this.adapter?.kind==='controlled_display')return syncDisplayAudio(this);
    const win=this.frame.contentWindow,seen=new Set();
    for(const stream of this.observed?.streams||[])if(stream.getTracks().every(t=>t.readyState==='ended'))this.observed.streams.delete(stream);
    for(const pc of this.observed?.peers||[])if(pc.connectionState==='closed')this.observed.peers.delete(pc);
    const tracks=[...(this.observed?.streams||[])].flatMap(s=>s.getAudioTracks()),program=new Set((this.adapter?.audioTracks||[]).map(t=>t.id));
    tracks.push(...(this.adapter?.audioTracks||[]));
    for(const pc of this.observed?.peers||[])if(pc.connectionState!=='closed'){
      tracks.push(...pc.getReceivers().map(r=>r.track).filter(t=>t.kind==='audio'));
      tracks.push(...pc.getSenders().map(s=>s.track).filter(t=>t?.kind==='audio'));
    }
    for(const element of win.document.querySelectorAll('#conference-audio audio'))if(element.srcObject)tracks.push(...element.srcObject.getAudioTracks());
    for(const track of tracks)if(track.readyState==='live'){seen.add(track.id);this.connectInput(track,program.has(track.id)?'program':'voice');}
    for(const [id,input] of this.inputs)if(!seen.has(id)){input.node.disconnect();input.gain.disconnect();this.inputs.delete(id);}
    const video=this.adapter?.kind==='controlled_display'?null:win.document.querySelector('#video-player-host video');
    if(video!==this.sourceVideo){
      if(this.sourceGain){this.sourceNode.disconnect(this.sourceGain);this.sourceGain.disconnect();}
      this.sourceGain=null;this.sourceNode=null;this.sourceVideo=video;
      if(!video)return;
      let node=this.audioElements.get(video);
      if(!node){node=this.context.createMediaElementSource(video);node.connect(this.context.destination);this.audioElements.set(video,node);}
      const gain=this.context.createGain();gain.gain.value=.2;node.connect(gain).connect(this.destination);
      this.sourceGain=gain;this.sourceNode=node;this.sourceVideo=video;
    }
  }
  bookmark(kind,label,fields={}){
    if(!this.meta||!this.active)return;
    const sample=this.frame.contentWindow.ReviewPlaybackNative?.read(),visit=this.observeVisit(this.elapsed(),sample);
    this.meta.bookmarks.push({id:crypto.randomUUID(),kind,label,recording_ms:this.elapsed(),
      source_id:sample?.video_id||null,source_visit_id:visit.id,
      source_seconds:sample?.ready?sample.position:null,
      source_frame_index:sample?.ready?(sample.frame_index??null):null,...fields});
  }
  event(type,payload){
    if(!this.active)return;
    if(type==='chat_message'&&!this.messages.has(payload.id)){
      this.messages.add(payload.id);this.bookmark(payload.kind==='drawing'?'drawing_posted':'chat',payload.body,
        {message_id:payload.id,sequence:payload.sequence,posted_at:payload.inserted_at,
          drawing_id:payload.drawing_id||null,...(payload.drawing?{source_seconds:payload.drawing.position}:{})});
    }
    if(type==='room_restart'||type==='room_ended')this.stop(type);
  }
  // Frame-driven composition (research, direct VFR engine only): while an
  // embedded display source is delivering new pictures, each one triggers one
  // composite, so two free-running ~30-Hz clocks no longer alias. The worker
  // clock remains the fallback whenever delivery stops (static, hidden, paused).
  // Local files stay on the worker clock: driving them from the room video
  // element's frame callbacks (~25/s under the budget) lowered cadence (fdlocal-1).
  sourceDriving(now){
    return this.frameDriven&&this.lastSource?.source_kind==='embedded'&&this.lastSourceFrameAt!==undefined&&now-this.lastSourceFrameAt<1.5*1000/this.quality.fps;
  }
  clockTick(now){
    if(this.sourceDriving(now))return;
    return this.runPaint(now,'clock');
  }
  onSourceFrame(frame){
    // Delivered display frames drive only an embedded source.
    if(this.lastSource?.source_kind!=='embedded')return;
    // A repeated picture adds nothing; only new pictures drive (and suppress
    // the fallback clock), so a paused source still gets fallback composites.
    if(frame?.changed===false)return;
    const now=performance.now();this.lastSourceFrameAt=now;
    if(!this.active||!this.frameDriven)return;
    // Cap near 1.1x nominal. A picture arriving sooner defers one composite
    // to the spacing boundary, which then samples the newest delivered frame.
    const spacing=1000/(this.quality.fps*1.1),wait=(this.lastPaintBegan??-Infinity)+spacing-now;
    const fail=error=>{this.error=error.message;this.stop('compositor-error');};
    if(wait>0){
      if(!this.deferredPaint)this.deferredPaint=setTimeout(()=>{this.deferredPaint=null;this.runPaint(performance.now(),'source').catch(fail);},wait);
      return;
    }
    this.runPaint(now,'source').catch(fail);
  }
  runPaint(now,reason){
    // One composite in flight; arrivals during it coalesce into one follow-up
    // that samples the newest delivered frame.
    if(this.painting){this.repaint=reason;this.meta.stats.coalesced_paints=(this.meta.stats.coalesced_paints||0)+1;return this.painting;}
    this.painting=(async()=>{
      try{
        await this.paint(now,reason);
        while(this.repaint&&this.active){const next=this.repaint;this.repaint=null;await this.paint(performance.now(),next);}
      }finally{this.painting=null;this.repaint=null;}
    })();
    return this.painting;
  }
  async paint(now,reason='clock'){
    if(!this.active)return;
    // The worker owns pacing and allows only one frame in flight. A second
    // elapsed-time gate here would discard valid ticks after dispatch jitter.
    const begin=performance.now(),ctx=this.canvas.getContext('2d'),doc=this.frame.contentDocument;this.lastPaintBegan=begin;
    ctx.setTransform(this.quality.scale,0,0,this.quality.scale,0,0);
    const sample=this.frame.contentWindow.ReviewPlaybackNative?.read();
    this.observeVisit(this.elapsed(),sample);
    if(now-(this.lastTimelineSample||0)>=250){
      const entry=this.observeSource(this.elapsed(),sample);if(entry)this.meta.source_timeline.push(entry);this.lastTimelineSample=now;
    }
    const snapshotBegin=performance.now(),shot=await this.adapter.snapshot();
    const snapshotMs=performance.now()-snapshotBegin;
    if(!this.active)return;
    this.lastSource=shot;
    // Direct engine: one time per composite, taken once the source picture is in
    // hand. The frame timestamp, its painted counter and any bookmark this
    // composite creates share it, so such a bookmark lands on the frame that
    // shows it (long-2: stamped mid-paint, one landed 2 ms before its frame).
    // Whole milliseconds: the WebM tick, so the frame timestamp equals it exactly.
    const frameMs=this.frameTimes?Math.floor(this.elapsed()):null,at=frameMs===null?{}:{recording_ms:frameMs};
    if(!!shot?.capture_unavailable!==!!this.captureUnavailable){
      this.captureUnavailable=!!shot?.capture_unavailable;
      this.bookmark('source_capture',this.captureUnavailable?'Source capture temporarily unavailable':'Source capture available',at);
    }
    ctx.fillStyle='#071411';ctx.fillRect(0,0,1280,720);
    const sourceOnly=this.researchOptions?.sourceOnly;
    const sourceWidth=sourceOnly?1280:960,sourceHeight=sourceOnly?720:540;
    if(shot?.image)ctx.drawImage(shot.image,0,0,sourceWidth,sourceHeight);
    else {ctx.fillStyle='#b2d7c7';ctx.font='24px system-ui';ctx.fillText('Source loading or unavailable',28,260);}
    if(shot?.frame_index!==undefined){
      for(let bit=0;bit<20;bit++){ctx.fillStyle=(shot.frame_index>>bit)&1?'white':'black';ctx.fillRect(bit*12,516,12,24);}
    }
    // Small spatial reference, captured before ink/cameras. Independent decode
    // checks compare these source pixels, not just the frame-number barcode.
    if(shot&&now-(this.lastSourceSample||0)>this.sourceSampleInterval){
      const readBegan=performance.now(),{rgb,bytes}=this.readReference();
      this.meta.stats.reference_cpu_ms+=performance.now()-readBegan;
      this.meta.stats.reference_read_bytes+=bytes;
      this.meta.source_samples.push({recording_ms:this.elapsed(),position:shot.position??null,frame_index:shot.frame_index??null,
        source_id:shot.source_id??sample?.video_id??null,source_visit_id:this.meta.source_visits.at(-1)?.id,rgb});
      if(this.meta.source_samples.length>=64){
        this.meta.source_samples=this.meta.source_samples.filter((_,i)=>i%2===0);
        this.sourceSampleInterval*=2;
      }
      this.lastSourceSample=now;
    }
    const ink=doc.querySelector('#drawing-canvas');
    if(shot?.image&&ink&&!ink.hidden){
      if(!shot.includes_composited_ink)ctx.drawImage(ink,0,0,sourceWidth,sourceHeight);
      const id=this.observed?.drawing?.id;
      if(id&&this.visibleDrawing!==id){
        const revisited=this.visitedDrawings.has(id);this.visitedDrawings.add(id);
        this.bookmark(revisited?'drawing_revisited':'drawing_started',revisited?'Drawing revisited':'Drawing visible',
          {drawing_id:id,source_seconds:sample.position,...at});
      }
      this.visibleDrawing=id;
    }else this.visibleDrawing=null;
    if(!sourceOnly){
      const tiles=[...doc.querySelectorAll('.conference-tile')].slice(0,5);
      for(const [i,tile] of tiles.entries()){
        const v=tile.querySelector('video'),y=i*144;
        ctx.fillStyle='#172c26';ctx.fillRect(960,y,320,144);
        if(tile.dataset.video==='true'&&v?.srcObject&&v.readyState>=2){
          const scale=Math.min(320/v.videoWidth,144/v.videoHeight),w=v.videoWidth*scale,h=v.videoHeight*scale;
          ctx.drawImage(v,960+(320-w)/2,y+(144-h)/2,w,h);
        }
      }
      ctx.fillStyle='#b2d7c7';ctx.font='22px system-ui';ctx.fillText('LOCAL SESSION RECORDING',28,593);
      ctx.font='18px monospace';ctx.fillText(`${(this.elapsed()/1000).toFixed(2)} s · ${tiles.length} participants`,28,630);
      ctx.fillStyle='#688d7d';ctx.font='14px system-ui';ctx.fillText('Video, drawings and voices composed on this device',28,665);
    }
    const counter=Math.floor((frameMs??this.elapsed())/10);
    for(let bit=0;bit<20;bit++){ctx.fillStyle=(counter>>bit)&1?'white':'black';ctx.fillRect(bit*10,702,10,18);}
    await this.requestVideoFrame(frameMs);
    if(this.lastPaint)this.meta.stats.max_frame_gap_ms=Math.max(this.meta.stats.max_frame_gap_ms,now-this.lastPaint);
    const paintMs=performance.now()-begin,gap=this.lastPaint?now-this.lastPaint:0;
    const seconds=Math.floor(this.elapsed()/1000);let timing=this.meta.frame_timings.at(-1);
    if(!timing||timing.second!==seconds){timing={second:seconds,frames:0,source_frames:0,paint_ms:0,snapshot_ms:0,max_paint_ms:0,max_snapshot_ms:0,max_gap_ms:0};this.meta.frame_timings.push(timing);if(this.meta.frame_timings.length>1800)this.meta.frame_timings.shift();}
    timing.frames++;if(reason==='source')timing.source_frames++;timing.paint_ms+=paintMs;timing.snapshot_ms+=snapshotMs;timing.max_paint_ms=Math.max(timing.max_paint_ms,paintMs);timing.max_snapshot_ms=Math.max(timing.max_snapshot_ms,snapshotMs);timing.max_gap_ms=Math.max(timing.max_gap_ms,gap);
    this.lastPaint=now;this.meta.stats.frames++;this.meta.stats.paint_cpu_ms+=paintMs;
    if(now-this.lastAudio>250){this.syncAudio();this.lastAudio=now;}
  }
  async start({mime,bitrate=this.researchOptions?.videoBitsPerSecond??2500000}={}){
    if(!Number.isFinite(bitrate)||bitrate<100000||bitrate>20000000)throw Error('Invalid research video bitrate');
    const timestampPolicy=this.researchOptions?.timestampPolicy??'preserve';
    if(!['preserve','bounded-video-ms-v1'].includes(timestampPolicy))throw Error('Unknown timestamp policy');
    if(this.active)throw Error('Already recording');
    if(!navigator.storage?.getDirectory)throw Error('Local export is unavailable in this browser');
    this.quality=recordingQuality(this.researchOptions);
    const sample=this.frame.contentWindow.ReviewPlaybackNative?.read();
    this.adapter=this.sourceOverride||workspaceSwitchingSource(this.frame);
    this.adapter.configureSourceSize?.(this.quality.sourceWidth,this.quality.sourceHeight);
    this.sourceId=this.adapter.id;this.sourceVideo=null;this.inputs.clear();this.visibleDrawing=null;this.messages=new Set();this.visitedDrawings=new Set();
    this.lastSourceSample=0;this.lastSource=null;this.sourceSampleInterval=1000;
    this.observeSource=sourceTimeline();this.lastTimelineSample=0;this.captureUnavailable=false;
    this.context||=new AudioContext({sampleRate:48000});await this.context.resume();
    const channels=this.researchOptions?.audioChannels??2;
    // Direct engine: audio and video on the recording context's sample clock
    // (media-clock.mjs). 'legacy' keeps Mediabunny's own track reader (A/B only).
    const audioClock=this.researchOptions?.audioClock??'context-sample-clock';
    if(!['context-sample-clock','legacy'].includes(audioClock))throw Error('Unknown audio clock');
    this.sampleClock=this.researchOptions?.engine==='webcodecs'&&audioClock==='context-sample-clock';
    this.clock=null;this.tap=null;this.aligner=null;this.preAnchorAudio=[];
    this.destination=this.sampleClock?recordingAudioBus(this.context,{channels}):recordingAudioDestination(this.context,{channels});
    if(this.sampleClock){
      this.clock=outputClock(this.context);
      this.tap=await recordingTap(this.context,this.destination,{channels,onBlock:block=>this.onAudioBlock(block)});
      this.clockReady=await this.clock.ready();
    }
    // A replay has no game audio. Keep the destination clock producing genuine
    // silence even with every microphone off; an unconnected destination can
    // otherwise leave MediaRecorder waiting indefinitely for its audio track.
    this.silence=this.context.createConstantSource();this.silence.offset.value=0;
    this.silence.connect(this.destination);this.silence.start();this.syncAudio();
    this.canvas.width=this.quality.width;this.canvas.height=this.quality.height;
    this.readReference=referenceSampler(this.canvas,{mode:this.quality.readback,scale:this.quality.scale,sourceOnly:this.researchOptions?.sourceOnly});
    let capture;
    mime||=candidates.find(type=>MediaRecorder.isTypeSupported(type));
    if(!mime||!MediaRecorder.isTypeSupported(mime))throw Error('No supported recording format');
    if(this.researchOptions?.engine==='webcodecs'){
      if(!mime.includes('vp8')||!mime.includes('opus'))throw Error('Direct research recorder requires VP8 and Opus');
      const {DirectRecorder}=await import('./direct-recorder.mjs');
      this.videoStream=new MediaStream();this.stream=new MediaStream(this.sampleClock?[]:this.destination.stream.getAudioTracks());
      this.recorder=new DirectRecorder(this.canvas,this.sampleClock?null:this.stream.getAudioTracks()[0],{videoBitsPerSecond:bitrate,fps:this.quality.fps,latencyMode:this.researchOptions?.latencyMode??'realtime'});
      this.requestVideoFrame=(ms=null)=>this.recorder.addFrame((ms??this.elapsed())/1000);
      capture={mode:'Explicit canvas frames through Mediabunny / WebCodecs'};
    }else{
      if(this.researchOptions?.audioClock)throw Error('The audio clock option applies only to the direct engine');
      capture=canvasStream(this.canvas,{fps:this.quality.fps,captureOnChange:this.researchOptions?.captureOnChange===true});this.videoStream=capture.stream;this.requestVideoFrame=capture.requestFrame;
      this.stream=new MediaStream([...this.videoStream.getVideoTracks(),...this.destination.stream.getAudioTracks()]);
      this.recorder=new MediaRecorder(this.stream,{mimeType:mime,videoBitsPerSecond:bitrate,audioBitsPerSecond:128000,videoKeyFrameIntervalDuration:2000});
    }
    this.stopRequestedMs=undefined;this.started=performance.now();this.lastPaint=0;this.lastAudio=0;this.queue=Promise.resolve();this.pending=0;this.nextChunk=0;this.error=null;
    this.meta={id:crypto.randomUUID(),version:1,mime:this.recorder.mimeType,status:'preparing',
      started_at:new Date().toISOString(),origin_absolute_ms:performance.timeOrigin+this.started,room_id:this.observed?.roomId||null,source_id:this.sourceId,
      semantics:'host rendering and local receipt of server messages',bytes:0,chunks:0,saved_through_ms:0,
      capture_mode:capture.mode,quality:this.quality,timestamp_policy:timestampPolicy,video_bits_per_second:this.recorder.videoBitsPerSecond,audio_channels:this.destination.channelCount,audio_sample_rate:this.context.sampleRate,
      source_kind:this.adapter.kind,engine_audit:this.recorder.audit,source_samples:[],source_visits:[],
      source_timeline:[],source_timeline_basis:'Documented player-reported state sampled during composition; not frame-accurate and not an ad detector',
      source_renderer:this.adapter.renderer||'browser native',
      bookmarks:[],warnings:[],stats:{frames:0,max_frame_gap_ms:0,paint_cpu_ms:0,pending_peak_bytes:0,reference_cpu_ms:0,reference_read_bytes:0},samples:[],frame_timings:[]};
    this.observeVisit=sourceVisits(this.meta.source_visits);
    await this.store.save(this.meta);
    this.recorder.addEventListener('dataavailable',event=>this.persist(event));
    this.recorder.addEventListener('error',event=>{this.error=event.error?.message||'MediaRecorder failed';this.stop('recorder-error');});
    this.finished=new Promise(resolve=>{this.resolveFinished=resolve;});
    this.recorder.addEventListener('stop',()=>this.finish());
    // A first durable write can take appreciable time. Recording zero belongs
    // to the media start request, not the beginning of that preparation.
    this.started=performance.now();this.meta.origin_absolute_ms=performance.timeOrigin+this.started;
    if(this.sampleClock){
      // Recording zero on the audio clock; buffered tap blocks before it are trimmed.
      const anchor=this.clock.anchor(this.started);this.meta.media_clock_ready=this.clockReady;
      this.aligner=audioAligner(anchor.zero_frame,channels);
      for(const block of this.preAnchorAudio.splice(0))this.onAudioBlock(block);
    }
    this.meta.audio_clock=this.sampleClock?'context-sample-clock':'legacy';
    this.meta.started_at=new Date().toISOString();this.meta.status='recording';
    this.frameTimes=this.researchOptions?.engine==='webcodecs';this.frameDriven=this.researchOptions?.frameDriven===true&&this.researchOptions?.engine==='webcodecs';this.lastSourceFrameAt=undefined;this.painting=null;this.repaint=null;
    if(this.researchOptions?.frameDriven===true&&!this.frameDriven)throw Error('Frame-driven composition requires the direct variable-timestamp engine');
    await this.recorder.start(1000);this.stopClock=frameClock(t=>this.clockTick(t),error=>{this.error=error.message;this.stop('compositor-error');},{fps:this.quality.fps});
    this.stopSourceFrames=this.frameDriven?this.adapter.onDisplayFrame?.(frame=>this.onSourceFrame(frame))??null:null;
    this.meta.composition_clock=this.frameDriven?(this.stopSourceFrames?'new delivered embedded display pictures; worker clock fallback':'worker clock (display frame callbacks unavailable)'):'worker clock';
    this.stopRefreshKeepalive=null;
    if(this.researchOptions?.refreshKeepalive){
      this.meta.refresh_timings=[];let previous;
      this.stopRefreshKeepalive=refreshKeepalive(now=>{
        const second=Math.floor(this.elapsed()/1000);let row=this.meta.refresh_timings.at(-1);
        if(!row||row.second!==second){row={second,pulses:0,max_gap_ms:0};this.meta.refresh_timings.push(row);if(this.meta.refresh_timings.length>1800)this.meta.refresh_timings.shift();}
        row.pulses++;row.max_gap_ms=Math.max(row.max_gap_ms,previous?now-previous:0);previous=now;
      });
    }
    this.monitor=setInterval(()=>{
      const memory=performance.memory?.usedJSHeapSize??null;
      this.meta.samples.push({at_ms:this.elapsed(),heap_bytes:memory,pending_bytes:this.pending,bytes:this.meta.bytes,
        frames:this.meta.stats.frames,audio_inputs:this.inputs.size,visibility:document.visibilityState});
      // Journal copy for recovery after a crash (finish() never runs then).
      if(this.clock)this.meta.media_clock={...this.clock.diagnostics(),audio:this.aligner?.audit??null};
      if(this.meta.samples.length>500)this.meta.samples.shift();this.onChange();
    },5000);
    this.onChange();return this.meta;
  }
  persist(event){
    if(!event.data.size||this.error)return;
    const index=this.nextChunk++,through=this.elapsed();this.pending+=event.data.size;
    this.meta.stats.pending_peak_bytes=Math.max(this.meta.stats.pending_peak_bytes,this.pending);
    if(this.pending>8*1024*1024){this.pending-=event.data.size;this.error='Local storage is too slow; recording stopped at the last saved chunk';this.stop('storage-backpressure');return;}
    this.queue=this.queue.then(async()=>{
      if(this.error)return;
      const next={...this.meta,bytes:this.meta.bytes+event.data.size,chunks:index+1,saved_through_ms:through};
      await this.store.commit(next,index,event.data);Object.assign(this.meta,next);
    }).catch(error=>{this.error=error.name+': '+error.message;this.stop('storage-error');})
      .finally(()=>{this.pending-=event.data.size;});
  }
  async stop(reason='user-stop'){
    if(!this.active)return this.finished;
    this.stopRequested=performance.now();this.stopRequestedMs=this.elapsed();this.meta.stop_reason=reason;this.recorder.stop();this.onChange();return this.finished;
  }
  async finish(){
    this.stopClock?.();this.stopSourceFrames?.();this.stopSourceFrames=null;clearTimeout(this.deferredPaint);this.deferredPaint=null;this.stopRefreshKeepalive?.();clearInterval(this.monitor);await this.painting;await this.queue;
    this.adapter?.close?.();this.sourceOverride=null;
    this.silence?.stop();this.silence?.disconnect();
    await this.tap?.stop();this.tap=null;
    if(this.clock){this.clock.stop();this.meta.media_clock={...this.clock.diagnostics(),audio:this.aligner?.audit??null};}
    this.meta.duration_ms=this.stopRequestedMs??this.stopRequested-this.started;this.clock=null;this.aligner=null;this.meta.status=this.error?'interrupted':'complete';
    if(this.meta.source_visits.at(-1))this.meta.source_visits.at(-1).ended_ms=this.meta.duration_ms;
    this.meta.error=this.error;
    for(const input of this.inputs.values()){input.node.disconnect();input.gain.disconnect();}
    this.inputs.clear();if(this.sourceGain){this.sourceNode.disconnect(this.sourceGain);this.sourceGain.disconnect();this.sourceGain=null;}
    this.stream.getTracks().forEach(track=>track.stop());
    try{
      await this.store.save(this.meta);
      this.exported=await this.store.finalize(this.meta.id,{interrupted:!!this.error});
      this.meta=this.exported.manifest;this.meta.stop_to_file_ms=performance.now()-this.stopRequested;
      await this.store.save(this.meta);this.exported.manifest=this.meta;
    }catch(error){this.error=error.message;this.meta.error=this.error;this.meta.status='interrupted';}
    this.onChange();this.resolveFinished(this.meta);
  }
}
