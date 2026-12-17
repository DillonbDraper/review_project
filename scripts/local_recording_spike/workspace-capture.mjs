import {displayAdapter} from './source-adapters.mjs';
// Capture the app-owned source rectangle, including a nested cross-origin
// player. No access to the YouTube iframe DOM, CDN URLs or media internals.
export async function workspaceCapture(frame,{onEnded=()=>{},frameRate=30}={}){
 const win=frame.contentWindow,doc=frame.contentDocument,source=win.ReviewPlaybackNative?.read();
 if(!source?.ready)throw Error('Choose a ready workspace source first');
 const region=doc.getElementById('video-player-host');if(!region)throw Error('Workspace source region unavailable');
 const prior=frame.getAttribute('style'),scroll={x:win.scrollX,y:win.scrollY};let restored=false;
 const restore=()=>{if(restored)return;restored=true;if(prior===null)frame.removeAttribute('style');else frame.setAttribute('style',prior);win.scrollTo(scroll.x,scroll.y);};
 frame.style.cssText='position:fixed;top:16px;right:16px;width:960px;height:720px;z-index:1000;background:white';
 region.scrollIntoView({block:'center',behavior:'instant'});
 try{
  const adapter=await displayAdapter(region,{id:'workspace-display:'+source.video_id,requireAudio:true,frameRate,
   readSource:()=>win.ReviewPlaybackNative?.read(),onEnded});
  const take=adapter.snapshot,close=adapter.close;
  adapter.capture_surface='workspace-player';
  adapter.snapshot=()=>{if(doc.getElementById('video-player-host')!==region)throw Error('Captured workspace region was replaced');return take();};
  adapter.close=()=>{close();restore();};return adapter;
 }catch(error){restore();throw error;}
}
