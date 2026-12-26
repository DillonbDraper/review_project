// Resolve each event against its two surrounding video packets during remux.
// Retain only bookmark positions, even for a long recording. Prefer the later
// frame on a tie. A lost tail is still handled by recordingBookmarks below.
export function bookmarkFrames(bookmarks){
  const pending=bookmarks.map(b=>b.recording_ms).filter(Number.isFinite).sort((a,b)=>a-b);
  const frames=new Map();
  let index=0,prior;
  return {frames,observe(ms){
    while(index<pending.length&&pending[index]<=ms){
      const t=pending[index++];
      frames.set(t,prior!==undefined&&t-prior<ms-t?prior:ms);
    }
    prior=ms;
  }};
}

// Event time is immutable evidence. A playable target is a separate field.
export function recordingBookmarks(bookmarks,{durationMs,lastVideoMs=durationMs,captureEndMs=durationMs,interrupted=false,fps=30,frames}){
  const finalTarget=Math.max(0,Math.min(lastVideoMs+.1,durationMs-.1));
  return bookmarks.map(bookmark=>{
    const time=bookmark.recording_ms;
    let reason;
    if(!Number.isFinite(time)||time<0)reason='invalid_timestamp';
    else if(interrupted&&time>lastVideoMs)reason='media_not_recovered';
    else if(!interrupted&&time>captureEndMs)reason='after_capture_end';
    if(reason)return {...bookmark,seek_ms:null,seek_status:'unavailable',seek_unavailable_reason:reason};
    const frame=frames?.get(time)??Math.ceil(time*fps/1000)*1000/fps;
    const target=Math.min(frame+.1,finalTarget);
    return {...bookmark,seek_ms:target,seek_status:time>lastVideoMs?'clamped_to_end':'available',seek_unavailable_reason:null};
  });
}

export function bookmarkTarget(bookmark,manifest){
  if(bookmark.seek_status==='unavailable'||bookmark.seek_ms===null)return null;
  if(Number.isFinite(bookmark.seek_ms))return bookmark.seek_ms;
  // Older sidecars keep working without rewriting their original timestamps.
  return recordingBookmarks([bookmark],{durationMs:manifest.duration_ms,
    lastVideoMs:manifest.export.remux?.last_video_ms??manifest.duration_ms,
    captureEndMs:manifest.capture_duration_ms??manifest.duration_ms,
    interrupted:manifest.export.interrupted,fps:manifest.quality?.fps||30})[0].seek_ms;
}

// Chromium can present the preceding picture across a large packet gap even
// when seeking directly to a known frame. Only retry a visibly early landing,
// and never move a preview that the user has since played or scrubbed.
export function seekBookmark(video,targetMs,eventMs){
  video.pause();
  const end=Math.max(0,video.duration-.0001);
  let callback;
  function seek(offset){
    const position=Math.min((targetMs+offset)/1000,end);
    video.currentTime=position;
    if(!video.requestVideoFrameCallback||offset>=50||position===end)return;
    callback=video.requestVideoFrameCallback((_,{mediaTime})=>{
      if(!video.paused||Math.abs(video.currentTime-position)>.002)return;
      const shown=mediaTime*1000;
      if(shown<targetMs-1&&shown<eventMs-25)seek(offset+25);
    });
  }
  seek(0);
  return ()=>{if(callback!==undefined)video.cancelVideoFrameCallback(callback);};
}
