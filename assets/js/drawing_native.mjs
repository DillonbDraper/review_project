// Browser pointer buffers and native resources only. Elixir supplies the drawing
// model, rules, geometry callbacks and protocol operations. Pointer samples stay
// immediate; completed/bounded batches enter Hologram's component action queue.
import {createDrawingCanvas} from './drawing_canvas.mjs';
import {createDrawingPicker} from './drawing_picker.mjs';
export function createDrawingNative(env=globalThis) {
  let resource,options={},key=null,model=null;
  const picker=createDrawingPicker(env);
  const dispatch=(action,params={})=>env.Hologram?.dispatchAction(action,'video-panel',params);
  const mutation=(kind,data={})=>options.mutation(kind,data);
  const emit=(kind,data)=>dispatch('drawing_mutation',{mutation:mutation(kind,data)});
  const elements=()=>{
    const canonical=model?.elements||[];
    if(!resource)return canonical;
    return [...canonical.filter(e=>!resource.erased.has(e.id)),...resource.optimistic.values()];
  };
  const paint=()=>{
    if(!resource)return;
    const remote=model?.previews?.length ? model.previews : model?.preview ? [model.preview] : [];
    const layers=remote.map(shape=>({...shape,transient:true}));
    resource.surface.paint([...elements(),...layers],resource.stroke?resource.surface.shape(resource.stroke):null);
  };
  const flushPoints=()=>{
    const r=resource,updates=[];if(!r)return updates;
    while(r.batch.length)updates.push(mutation('points',{id:r.stroke.id,points:r.batch.splice(0,options.rules.batch_size)}));
    r.lastBatch=env.performance.now();return updates;
  };
  const cancel=()=>{
    const r=resource;if(!r?.stroke)return;
    const id=r.stroke.id;
    r.stroke=null;r.batch=[];try{r.surface.canvas.releasePointerCapture(r.pointer);}catch{}
    emit('cancel',{id});paint();
  };
  const flush=()=>{
    const r=resource;if(!r?.stroke)return [];
    const updates=options.rules.tools[r.stroke.tool].endpoints?
      [mutation('tip',{id:r.stroke.id,point:r.stroke.points.at(-1)})]:flushPoints();
    const shape=r.surface.shape(r.stroke);r.optimistic.set(shape.id,shape);r.stroke=null;
    try{r.surface.canvas.releasePointerCapture(r.pointer);}catch{}
    return [...updates,mutation('finish',{id:shape.id})];
  };
  const teardown=()=>{const r=resource;resource=null;if(!r)return;r.abort.abort();r.resize.disconnect();r.surface.remove();};
  const reset=()=>{teardown();picker.remove();options={};key=null;model=null;};
  const configure=next=>{
    options={...next,input:next.input&&!env.document.fullscreenElement&&!env.document.querySelector('#video-player-host video')?.webkitDisplayingFullscreen};
    if(!options.supported){reset();return;}
    void picker.configure(next.rgb);
    const host=env.document.getElementById('drawing-overlay-host');
    if(resource&&resource.host!==host)teardown();
    if(!host||!next.active){teardown();return;}
    if(!resource){
      const surface=createDrawingCanvas(host,env,options),abort=new AbortController(),resize=new env.ResizeObserver(paint);
      resource={host,surface,abort,resize,stroke:null,batch:[],lastBatch:0,optimistic:new Map(),erased:new Set()};
      resize.observe(env.document.getElementById('video-stage'));
      const on=(name,fn)=>surface.canvas.addEventListener(name,fn,{signal:abort.signal});
      const destroyAt=p=>{const id=surface.hit(elements(),p);if(id){resource.erased.add(id);emit('destroy',{id});paint();}};
      on('pointerdown',event=>{
        if(!options.input||event.button!==0||resource.stroke)return;
        const point=surface.point(event);if(!point)return;
        event.preventDefault();surface.canvas.setPointerCapture(event.pointerId);resource.pointer=event.pointerId;
        if(options.rules.tools[options.tool].destroy){destroyAt(point);return;}
        const stroke=resource.stroke={id:env.crypto.randomUUID(),tool:options.tool,color:options.color,points:[point]};
        resource.batch=[];resource.lastBatch=env.performance.now();emit('start',{id:stroke.id,tool:stroke.tool,color:stroke.color,point});paint();
      });
      on('pointermove',event=>{
        if(!options.input){cancel();return;}if(event.pointerId!==resource.pointer)return;
        if(options.rules.tools[options.tool].destroy&&event.buttons===1){const point=surface.point(event);if(point)destroyAt(point);return;}
        const stroke=resource.stroke;if(!stroke)return;
        for(const point of surface.points(event.getCoalescedEvents?.()||[event])){
          if(options.rules.tools[stroke.tool].endpoints)stroke.points=[stroke.points[0],point];
          else if(stroke.points.length<options.rules.max_points){stroke.points.push(point);resource.batch.push(point);}
        }
        if(env.performance.now()-resource.lastBatch>=options.rules.batch_interval_ms){
          if(options.rules.tools[stroke.tool].endpoints){emit('tip',{id:stroke.id,point:stroke.points.at(-1)});resource.lastBatch=env.performance.now();}
          else for(const update of flushPoints())dispatch('drawing_mutation',{mutation:update});
        }
        paint();
      });
      on('pointerup',event=>{if(event.pointerId===resource.pointer){for(const update of flush())dispatch('drawing_mutation',{mutation:update});paint();}});
      on('pointercancel',cancel);on('lostpointercapture',()=>{if(resource?.stroke)cancel();});
      env.addEventListener('resize',paint,{signal:abort.signal});
    }
    resource.surface.configure(options);
    if(!options.input&&resource.stroke)cancel();
    if(!next.pending)resource.erased.clear();
    if(!next.editing)resource.optimistic.clear();
    paint();
  };
  if(env.document){
    new env.MutationObserver(()=>{if(resource&&!resource.host.isConnected)teardown();picker.detach();}).observe(env.document.documentElement,{childList:true,subtree:true});
    env.addEventListener('pagehide',reset);
    env.addEventListener('review:player-reset',reset);
    env.addEventListener('review:player-sample',event=>{
      // A synchronous Elixir predicate freezes the DOM immediately. The complete
      // sample still reaches the normal Hologram action for workflow decisions.
      if(options.guard_sample?.(event.detail)&&resource){options={...options,input:false};resource.surface.configure(options);resource.surface.canvas.style.pointerEvents='none';}
    });
  }
  return {
    configure,flush,reset,model_key:()=>key,
    settle(id){if(resource?.optimistic.delete(id))paint();},
    buffered_ids:()=>resource?[...resource.optimistic.keys(),...(resource.stroke?[resource.stroke.id]:[])]:[],
    model(nextKey,next){
      if(model?.id!==next?.id)teardown();key=nextKey;model=next;
      if(resource){const ids=new Set((next?.elements||[]).map(e=>e.id));for(const id of ids)resource.optimistic.delete(id);resource.surface.invalidate(ids);}
    },
    recordingOverlay:()=>resource ? {canvas:resource.surface.canvas,id:model?.id} : null,
    uuid:()=>env.crypto.randomUUID(),
    async prepare(tool){
      try{
        const video=env.document?.querySelector('#video-player-host video');
        if(env.document.fullscreenElement)await env.document.exitFullscreen();
        if(video?.webkitDisplayingFullscreen)video.webkitExitFullscreen();
        const el=env.document?.querySelector('#video-player-host video, #slippi-scene');
        const geometry=el&&(el.tagName.toLowerCase()==='video'?{width:el.videoWidth,height:el.videoHeight}:{width:el.viewBox.baseVal.width,height:el.viewBox.baseVal.height});
        const sample=env.ReviewPlaybackNative?.read();
        if(geometry?.width&&sample?.ready)dispatch('drawing_prepared',{tool,geometry,position:sample.position,frame_index:sample.frame_index??null,id:env.crypto.randomUUID()});
      }catch{dispatch('drawing_prepare_failed');}
    },
    suspend(){options={...options,input:false};if(resource)resource.surface.configure(options);cancel();if(resource)resource.surface.canvas.style.pointerEvents='none';},
  };
}
export default globalThis.ReviewDrawingNative ||= createDrawingNative();
