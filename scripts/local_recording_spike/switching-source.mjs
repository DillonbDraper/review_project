import {sourceAdapter} from './source-adapters.mjs';

export const sourceKind = sample => !sample?.video_id ? 'none' :
  sample.video_id.startsWith('local_file:') ? 'local_file' :
  sample.video_id.startsWith('slippi_replay:') ? 'slippi_replay' : 'embedded';

// One recording owns its output tracks for its entire lifetime. Only the input
// renderer changes. The optional display stream (and its tab mix) stays alive
// across every visit; it is never acquired from the background frame loop.
export function switchingSource({read,create,display=null,displayAll=false,clock=()=>performance.now()}) {
  if(displayAll&&!display)throw Error('Native-only composition requires a selected display stream');
  let current,selection,closed=false,revision=0,retryAt=0;
  const release=()=>{current?.adapter?.close?.();current=null;};
  const unavailable=(sample,reason)=>({image:null,position:null,source_id:sample?.video_id||null,
    capture_unavailable:true,unavailable_reason:reason,source_kind:sourceKind(sample)});
  const same=(sample,version)=>!closed&&revision===version&&read()?.ready&&read()?.video_id===sample.video_id;
  return {
    kind:display?'controlled_display':'switching_direct',id:read()?.video_id,
    renderer:displayAll?'validated native crop for every source':'switching direct local/Canvg + optional native region capture',
    audioTracks:display?.audioTracks||[],
    // Delivered display frames, for frame-driven composition; null if unsupported.
    onDisplayFrame:listener=>display?.onFrame?.(listener)??null,
    invalidate(){revision++;release();selection=null;retryAt=0;},
    async snapshot(){
      const sample=read(),version=revision,kind=sourceKind(sample);
      if(closed)return unavailable(sample,'Recording source closed');
      if(!sample?.ready||sample.blocked||sample.error){release();return unavailable(sample,sample?.error||'Source loading or unavailable');}
      if(selection!==sample.video_id){release();selection=sample.video_id;retryAt=0;}
      let shot;
      if(kind==='embedded'||displayAll){
        release();
        if(!display)return unavailable(sample,'Tab capture was not selected');
        // Capture end/crop failures remain fatal: they are not media load errors.
        shot=await display.snapshot();
      }else{
        if(clock()<retryAt)return unavailable(sample,'Source renderer retry pending');
        try{
          if(!current){
            const adapter=await create(sample);
            if(!same(sample,version)){adapter.close?.();return unavailable(read(),'Source changed during preparation');}
            current={id:sample.video_id,adapter};
          }
          shot=await current.adapter.snapshot();
        }catch(error){release();retryAt=clock()+500;return unavailable(read(),error.message);}
      }
      if(!same(sample,version)){release();return unavailable(read(),'Source changed during capture');}
      return {...shot,...(displayAll?{includes_composited_ink:true}:{}),...(displayAll&&kind==='slippi_replay'?{frame_index:sample.frame_index}:{}),source_id:sample.video_id,source_kind:kind,
        capture_unavailable:!shot?.image||!!shot.capture_unavailable};
    },
    close(){if(closed)return;closed=true;revision++;release();display?.close?.();},
  };
}

export function workspaceSwitchingSource(frame,{display=null,displayAll=false}={}){
  const win=frame.contentWindow,size={width:960,height:540};
  const adapter=switchingSource({read:()=>win.ReviewPlaybackNative?.read(),create:()=>sourceAdapter(frame,size),display,displayAll});
  adapter.configureSourceSize=(width,height)=>{size.width=width;size.height=height;display?.configureSourceSize?.(width,height);adapter.invalidate();};
  const reset=()=>adapter.invalidate();win.addEventListener('review:player-reset',reset);
  const close=adapter.close;adapter.close=()=>{win.removeEventListener('review:player-reset',reset);close();};
  return adapter;
}

// A repeated source has a new visit, even when its content ID appeared earlier.
// Empty/loading intervals have their own visits so bookmarks never inherit an
// unrelated source's position or replay frame.
export function sourceVisits(visits){
  return (at,sample)=>{
    const id=sample?.video_id||null,kind=sourceKind(sample);let visit=visits.at(-1);
    if(!visit||visit.source_id!==id){
      if(visit)visit.ended_ms=at;
      visit={id:'visit-'+(visits.length+1),source_id:id,source_kind:kind,started_ms:at};visits.push(visit);
    }
    return visit;
  };
}
