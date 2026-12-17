// Research only. Each adapter returns pixels owned by its caller. Slippi shares
// playback authority with the UI and has no game audio.
export async function sourceAdapter(frame,size){
  const win=frame.contentWindow,sample=win.ReviewPlaybackNative?.read();
  if(!sample?.ready)throw Error('Choose a ready source first');
  if(sample.video_id.startsWith('local_file:')){const video=win.document.querySelector('#video-player-host video');return {
    kind:'local_file',id:sample.video_id,
    async snapshot(){return video===win.document.querySelector('#video-player-host video')&&video?.readyState>=2?{image:video,position:video.currentTime}:null;},
  };}
  if(!win.ReviewPlaybackNative.captureReplayFrame?.())throw Error('This source has no recording adapter');
  const {canvgAdapter}=await import('./canvg-source.mjs');
  return canvgAdapter(frame,size);
}

// A same-tab region crop avoids recursive previews and follows layout changes.
// It is deliberately capability gated; silently recording the whole tab would
// also duplicate conference playback audio and leak unrelated page contents.
export async function displayAdapter(element,{audio=true,requireAudio=false,id='controlled-display',readSource=()=>null,onEnded=()=>{},frameRate=30}={}){
  if(!globalThis.CropTarget||!globalThis.BrowserCaptureMediaStreamTrack?.prototype.cropTo)
    throw Error('Same-tab Region Capture is unavailable');
  const stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate},
    audio:audio?{echoCancellation:false,noiseSuppression:false,autoGainControl:false,
      suppressLocalAudioPlayback:false,restrictOwnAudio:false}:false,
    preferCurrentTab:true,selfBrowserSurface:'include',surfaceSwitching:'exclude',
    systemAudio:'exclude'});
  try{
    const track=stream.getVideoTracks()[0];
    if(requireAudio&&!stream.getAudioTracks().some(t=>t.readyState==='live'))throw Error('Source recording requires shared tab audio; select this tab and enable tab audio');
    const cropRealm=element.ownerDocument?.defaultView||globalThis;
    await track.cropTo(await cropRealm.CropTarget.fromElement(element));
    const video=document.createElement('video');video.muted=true;video.srcObject=stream;await video.play();
    let ended=false;track.addEventListener('ended',()=>{ended=true;onEnded();});
    const settings=track.getSettings();
    return {kind:'controlled_display',id,stream,settings,
      audioTracks:stream.getAudioTracks(),
      async snapshot(){
        if(ended||track.readyState!=='live')throw Error('Screen sharing ended');
        if(requireAudio&&!stream.getAudioTracks().some(t=>t.readyState==='live'))throw Error('Shared tab audio ended');
        const source=readSource();return video.readyState>=2?{image:track.muted?null:video,
          position:source?.ready?source.position:null,source_id:source?.video_id||null,capture_unavailable:track.muted}:null;
      },
      close(){stream.getTracks().forEach(t=>t.stop());video.srcObject=null;},
    };
  }catch(error){stream.getTracks().forEach(t=>t.stop());throw error;}
}

// Rasterize to an explicitly owned ImageBitmap. Keeping SVG-backed Image
// objects in the recording canvas can retain large decoded SVG documents.
export function replayBitmapAdapter(frame){
  const win=frame.contentWindow,sample=win.ReviewPlaybackNative.read();
  let bitmap,lastFrame=-1,closed=false;
  return {kind:'slippi_replay',id:sample.video_id,
    async snapshot(){
      const shot=win.ReviewPlaybackNative.captureReplayFrame();
      if(!shot?.svg||shot.video_id!==sample.video_id)throw Error('Replay source unavailable');
      if(shot.frame_index!==lastFrame){
        const svg=shot.svg.cloneNode(true);svg.setAttribute('xmlns','http://www.w3.org/2000/svg');
        svg.setAttribute('width','960');svg.setAttribute('height','540');svg.style.width='960px';svg.style.height='540px';
        const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}));
        const image=new Image();let next;
        try{
          await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error('Replay SVG rasterization failed'));image.src=url;});
          next=await createImageBitmap(image);
          if(closed){next.close();return null;}
          bitmap?.close();bitmap=next;lastFrame=shot.frame_index;
        }finally{image.src='';URL.revokeObjectURL(url);}
      }
      return {image:bitmap,position:shot.position,frame_index:shot.frame_index};
    },
    close(){closed=true;bitmap?.close();bitmap=null;},
  };
}
