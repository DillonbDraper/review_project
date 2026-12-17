import {cropPatterns,tagHeight,findTaggedCrop,verifyTaggedCrop,translateCrop} from './tagged-crop.mjs';
import {deliveryProbe,decodeBarcodeRow,fixtureBarcode} from './delivery-probe.mjs';

export async function windowCapture(frame,{readSource=()=>frame.contentWindow.ReviewPlaybackNative?.read(),audioProvider,onEnded=()=>{},onProgress=()=>{},frameRate=30,probeFixtureBarcode=false,detectChanges=false,layout='compact'}={}){
 if(!['compact','source-priority'].includes(layout))throw Error('Unknown window capture layout');
 const win=frame.contentWindow,doc=frame.contentDocument,region=doc.getElementById('video-player-host');
 if(!region)throw Error('Workspace source region unavailable');
 if(!audioProvider)throw Error('Window capture requires an explicitly selected playback loopback input');
 const prior=frame.getAttribute('style'),scroll={x:win.scrollX,y:win.scrollY};
 // "source-priority" (research option) gives the source as many captured
 // pixels as the window allows: the workspace fills the lab viewport and its
 // grid collapses to one column inside that frame only. "compact" keeps the
 // earlier 960x720 workspace, whose player is about 590x330 device pixels.
 let layoutStyle=null;
 if(layout==='source-priority'){
  frame.style.cssText='position:fixed;top:8px;left:8px;width:calc(100vw - 16px);height:calc(100vh - 16px);z-index:1000;background:white';
  layoutStyle=doc.createElement('style');layoutStyle.textContent='.workspace-grid{grid-template-columns:minmax(0,1fr)!important;grid-template-areas:"conference" "video" "chat"!important}';doc.head.append(layoutStyle);
 }else frame.style.cssText='position:fixed;top:16px;right:16px;width:960px;height:720px;z-index:1000;background:white';
 region.scrollIntoView({block:'center',behavior:'instant'});
 const patterns=cropPatterns(crypto.getRandomValues(new Uint8Array(4))),tags=patterns.map(pattern=>{
  const el=doc.createElement('div');el.style.cssText='position:fixed;height:12px;width:48px;display:flex;z-index:2147483647;pointer-events:none';
  for(const color of pattern){const cell=doc.createElement('span');cell.style.cssText=`display:block;flex:none;width:6px;height:12px;background:linear-gradient(to bottom,#000 0 2px,transparent 2px 10px,#000 10px),linear-gradient(to right,#000 0 1px,rgb(${color.join(',')}) 1px)`;el.append(cell);}
  doc.body.append(el);return el;
 });
 let stream,audio,video,closed=false,ended=false,crop,lostCrop=null,lastSearch=-Infinity,searchSpacing=500,probe=null;
 const metrics={snapshots:0,searches:0,search_ms:0,max_search_ms:0,unavailable:0,tracked_moves:0,stale_frames_kept:0};
 const buffer=document.createElement('canvas'),ctx=buffer.getContext('2d',{willReadFrequently:true});
 const image=document.createElement('canvas'),out=image.getContext('2d');image.width=960;image.height=540;
 const check=document.createElement('canvas');check.width=48;check.height=12;const checkContext=check.getContext('2d',{willReadFrequently:true});
 // Research-only barcode strip: one 480x1 row at the fixture counter.
 const strip=document.createElement('canvas');strip.width=fixtureBarcode.paneWidth/2;strip.height=1;const stripContext=strip.getContext('2d',{willReadFrequently:true});
 const readStrip=(source,x,y,w,h)=>{stripContext.drawImage(source,x,y,w,h,0,0,strip.width,1);return decodeBarcodeRow(stripContext.getImageData(0,0,strip.width,1).data);};
 const rowOf=(top,height)=>top+height*(fixtureBarcode.row+.5)/fixtureBarcode.paneHeight;
 // Content-agnostic change test on a 48x27 thumbnail of the validated crop.
 // Repeated captures of one source picture are pixel-identical after the same
 // conversion; a channel difference above 24 marks a new picture. Unknown
 // (null) until the crop is calibrated.
 const thumb=document.createElement('canvas');thumb.width=48;thumb.height=27;const thumbContext=thumb.getContext('2d',{willReadFrequently:true});let previousThumb=null;
 const pictureChanged=()=>{
  if(!crop){previousThumb=null;return null;}
  thumbContext.drawImage(video,crop.x,crop.y,crop.w,crop.h,0,0,48,27);const data=thumbContext.getImageData(0,0,48,27).data;
  let different=previousThumb===null;
  if(!different)for(let i=0;i<data.length;i++){if((i&3)!==3&&Math.abs(data[i]-previousThumb[i])>24){different=true;break;}}
  previousThumb=data;return different;
 };
 const position=()=>{
  const r=region.getBoundingClientRect();
  const points=[[r.left,r.top-tagHeight],[r.right-48,r.top-tagHeight],[r.left,r.bottom],[r.right-48,r.bottom]];
  tags.forEach((tag,i)=>{tag.style.left=points[i][0]+'px';tag.style.top=points[i][1]+'px';});return r;
 };
 const close=()=>{if(closed)return;closed=true;probe?.stop();layoutStyle?.remove();stream?.getTracks().forEach(t=>t.stop());audio?.getTracks().forEach(t=>t.stop());if(video)video.srcObject=null;tags.forEach(t=>t.remove());if(prior===null)frame.removeAttribute('style');else frame.setAttribute('style',prior);win.scrollTo(scroll.x,scroll.y);buffer.width=buffer.height=image.width=image.height=0;};
 try{
  position();onProgress('requesting-window');stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate,displaySurface:'window'},audio:true});onProgress('window-granted');
  const track=stream.getVideoTracks()[0];track.addEventListener('ended',()=>{ended=true;onEnded();});
  // Attach the video consumer before opening another device. A static window
  // may not produce another changed frame while loopback acquisition awaits.
  video=document.createElement('video');video.muted=true;video.srcObject=new MediaStream([track]);
  const playing=video.play();playing.catch(()=>{});onProgress('video-attached');
  // Delivery is counted from the capture video's own frame callbacks, before
  // and independently of the composition clock's sampling.
  // Change tests cost a small readback per delivered frame: only when frame-driven composition uses them.
  probe=deliveryProbe(video,{changed:detectChanges?pictureChanged:null,readDelivered:probeFixtureBarcode?()=>crop?readStrip(video,crop.x,rowOf(crop.y,crop.h),crop.w/2,Math.max(1,crop.h/fixtureBarcode.paneHeight)):null:null});
  const nativeAudioCount=stream.getAudioTracks().length;
  // Firefox supplies no shared audio. The selected OS input captures browser
  // playback (source + remote voices); only the local microphone is added later.
  onProgress('requesting-loopback');audio=await audioProvider();onProgress('loopback-granted');if(!audio.getAudioTracks().some(t=>t.readyState==='live'))throw Error('Selected playback loopback returned no live audio');
  stream.getAudioTracks().forEach(t=>t.stop());
  let playTimer;
  try{await Promise.race([playing,new Promise((_,reject)=>{playTimer=setTimeout(()=>reject(Error('Shared window produced no playable video; retry capture')),10000);})]);}
  finally{clearTimeout(playTimer);}
  onProgress('video-playing');
  const settings={...track.getSettings(),native_audio_tracks:nativeAudioCount,crop_mode:'validated application markers',audio_route:'explicit OS playback loopback',capture_layout:layout};
  return {kind:'controlled_display',id:'window-capture',stream,audioTracks:audio.getAudioTracks(),settings,
   configureSourceSize(width,height){image.width=width;image.height=height;},
   diagnostics:()=>({width:video.videoWidth,height:video.videoHeight,outer_width:win.top.outerWidth,outer_height:win.top.outerHeight,inner_width:win.top.innerWidth,inner_height:win.top.innerHeight,dpr:win.devicePixelRatio,crop,patterns,metrics:{...metrics},delivery_probe:probe?.supported??false}),
   deliveryLog:()=>probe?.log()??null,
   // Captured source pixels versus the export's source pane (gap 2 evidence).
   sourceResolution:()=>crop?{captured:{width:Math.round(crop.w),height:Math.round(crop.h)},pane:{width:image.width,height:image.height},upscaled:crop.w<image.width-1||crop.h<image.height-1,layout}:null,
   // Frame-driven composition subscribes here; null when unsupported.
   onFrame:listener=>probe?.supported?probe.onFrame(listener):null,
   // Explicit owned-fixture test diagnostic, never used by composition/export.
   debugFrame:()=>{if(!globalThis.LocalRecordingLab?.ownedCaptureDebug)return null;buffer.width=video.videoWidth;buffer.height=video.videoHeight;ctx.drawImage(video,0,0);return buffer.toDataURL('image/png').split(',')[1];},
   async snapshot(){
    if(ended||track.readyState!=='live')throw Error('Window sharing ended');
    if(!audio.getAudioTracks().some(t=>t.readyState==='live'))throw Error('Playback loopback ended');
    metrics.snapshots++;
    const sample=readSource(),unavailable=()=>{metrics.unavailable++;return {image:null,position:null,source_id:sample?.video_id||null,capture_unavailable:true};};
    if(doc.getElementById('video-player-host')!==region)throw Error('Captured workspace region replaced');
    const r=position();if(track.muted||video.readyState<2||r.width<1||r.height<1||win.getComputedStyle(region).visibility==='hidden')return unavailable();
    const w=video.videoWidth,h=video.videoHeight;if(!w||!h)return unavailable();
    if(buffer.width!==w||buffer.height!==h){buffer.width=w;buffer.height=h;crop=null;lostCrop=null;}
    // Verify the four small strips on every frame; only scan the whole shared
    // surface when calibration is missing. Never copy the whole window out.
    const verified=candidate=>{
     if(!candidate)return false;const c=checkContext;
     for(let i=0;i<4;i++){
      const p=candidate.tags[i];c.drawImage(video,p.x,p.y,48*candidate.scale,12*candidate.scale,0,0,48,12);
      const pixels=c.getImageData(0,0,48,12).data;
      const tagCrop={width:48,height:12,scale:1,tags:Array(4).fill({x:0,y:0})};
      if(!verifyTaggedCrop(pixels,48,12,Array(4).fill(patterns[i]),tagCrop))return false;
     }
     return true;
    };
    // A scroll or UI change above the player moves the region. The captured
    // frame can trail the layout by a frame or two, so try the last verified
    // crop and its rect-translated prediction; each must pass all four nonce
    // markers. Only when both fail does a (rate-limited) full search run.
    const translated=base=>base?.rect&&Math.abs(r.width-base.rect.width)<.5&&Math.abs(r.height-base.rect.height)<.5?
     Object.assign(translateCrop(base,(r.left-base.rect.left)*base.scale,(r.top-base.rect.top)*base.scale)??{},{rect:{left:r.left,top:r.top,width:r.width,height:r.height}}):null;
    if(crop&&!verified(crop)){lostCrop=crop;crop=null;}
    if(!crop&&lostCrop){
     const moved=translated(lostCrop);
     if(moved?.tags&&verified(moved)){crop=moved;lostCrop=null;metrics.tracked_moves++;}
     else if(verified(lostCrop)){crop=lostCrop;lostCrop=null;metrics.stale_frames_kept++;}
    }
    if(!crop){
     if(performance.now()-lastSearch<searchSpacing)return unavailable();lastSearch=performance.now();ctx.drawImage(video,0,0,w,h);
     crop=findTaggedCrop(ctx.getImageData(0,0,w,h).data,w,h,patterns,{aspect:r.width/r.height,scales:[win.devicePixelRatio*w/win.top.outerWidth,win.devicePixelRatio,w/win.top.outerWidth,h/win.top.outerHeight]});
     const searchMs=performance.now()-lastSearch;metrics.searches++;metrics.search_ms+=searchMs;metrics.max_search_ms=Math.max(metrics.max_search_ms,searchMs);
     // Retry promptly while keeping full scans under ~1/8 of wall time.
     searchSpacing=Math.max(100,8*searchMs);
     if(!crop)return unavailable();
     crop.rect={left:r.left,top:r.top,width:r.width,height:r.height};lostCrop=null;
    }
    out.drawImage(video,crop.x,crop.y,crop.w,crop.h,0,0,image.width,image.height);
    probe?.composite(probeFixtureBarcode?readStrip(image,0,rowOf(0,image.height),image.width/2,Math.max(1,image.height/fixtureBarcode.paneHeight)):null);
    return {image,position:sample?.ready?sample.position:null,source_id:sample?.video_id||null,capture_unavailable:false,raster_size:{width:image.width,height:image.height},crop:{x:crop.x,y:crop.y,width:crop.w,height:crop.h}};
   },close};
 }catch(error){close();throw error;}
}
