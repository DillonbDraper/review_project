const video=document.getElementById('source');
const fixture=new URL(location.href).searchParams.get('fixture');
if(['embedded-a.mp4','embedded-b.mp4'].includes(fixture))video.src='/__local_recording/'+fixture;
const parentOrigin=new URL(location.href);parentOrigin.hostname='localhost';
// Source-stage cadence (research): pictures this player actually presented,
// counted before any capture or composition. 30-fps fixture media frames.
const presentation={presented_frames:0,distinct_media_frames:0,last_media_frame:null};
if(typeof video.requestVideoFrameCallback==='function'){
  const onFrame=(_now,meta)=>{
    presentation.presented_frames=meta.presentedFrames??presentation.presented_frames+1;
    const frame=Math.round(meta.mediaTime*30);
    if(frame!==presentation.last_media_frame){presentation.distinct_media_frames++;presentation.last_media_frame=frame;}
    video.requestVideoFrameCallback(onFrame);
  };
  video.requestVideoFrameCallback(onFrame);
}
const counters=()=>{const q=video.getVideoPlaybackQuality?.();return {presented_frames:presentation.presented_frames,distinct_media_frames:presentation.distinct_media_frames,
  dropped_frames:q?.droppedVideoFrames??null,total_frames:q?.totalVideoFrames??null,counted_at_ms:performance.timeOrigin+performance.now()};};
addEventListener('message',async event=>{
  if(event.source!==parent||event.origin!==parentOrigin.origin)return;
  const {command,value}=event.data||{};
  try{
    if(command==='play')await video.play();
    if(command==='pause')video.pause();
    if(command==='seek')video.currentTime=value;
    if(command==='mute')video.muted=value;
    if(command==='read'||command==='play'||command==='pause'||command==='seek')
      parent.postMessage({controlled:true,time:video.currentTime,duration:video.duration,ready:video.readyState>=2,paused:video.paused,muted:video.muted,presentation:counters()},event.origin);
  }catch(error){parent.postMessage({controlled:true,error:error.message},event.origin);}
});
