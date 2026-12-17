// Controlled-capture experiment: keep normal conference playback audible.
// A captured tab already contains remote voices. Add only local capture tracks;
// when no tab audio was returned, fall back to direct conference track mixing.
export function syncDisplayAudio(recorder){
    const tabTracks=recorder.adapter.audioTracks||[],hasTabAudio=tabTracks.some(t=>t.readyState==='live'&&!t.muted&&t.enabled),tracks=[];
    for(const s of recorder.observed?.streams||[])tracks.push(...s.getAudioTracks());
    for(const p of recorder.observed?.peers||[])if(p.connectionState!=='closed'){
      tracks.push(...p.getSenders().map(s=>s.track).filter(t=>t?.kind==='audio'));
      if(!hasTabAudio)tracks.push(...p.getReceivers().map(r=>r.track).filter(t=>t.kind==='audio'));
    }
    if(!hasTabAudio)for(const e of recorder.frame.contentDocument.querySelectorAll('#conference-audio audio'))
      if(e.srcObject)tracks.push(...e.srcObject.getAudioTracks());
    tracks.push(...tabTracks);const seen=new Set(),program=new Set(tabTracks.map(t=>t.id));
    // Tab/loopback audio is a stereo program mix; local capture tracks are voices.
    for(const t of tracks)if(t.readyState==='live'){seen.add(t.id);recorder.connectInput(t,program.has(t.id)?'program':'voice');}
    for(const[id,input]of recorder.inputs)if(!seen.has(id)){input.node.disconnect();input.gain.disconnect();recorder.inputs.delete(id);}
}
