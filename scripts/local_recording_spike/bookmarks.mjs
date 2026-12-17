// Event time is immutable evidence. A playable target is a separate field.
export function recordingBookmarks(bookmarks,{durationMs,lastVideoMs=durationMs,captureEndMs=durationMs,interrupted=false,fps=30}){
  const finalTarget=Math.max(0,Math.min(lastVideoMs+.1,durationMs-.1));
  return bookmarks.map(bookmark=>{
    const time=bookmark.recording_ms;
    let reason;
    if(!Number.isFinite(time)||time<0)reason='invalid_timestamp';
    else if(interrupted&&time>lastVideoMs)reason='media_not_recovered';
    else if(!interrupted&&time>captureEndMs)reason='after_capture_end';
    if(reason)return {...bookmark,seek_ms:null,seek_status:'unavailable',seek_unavailable_reason:reason};
    const target=Math.min(Math.ceil(time*fps/1000)*1000/fps+.1,finalTarget);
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
