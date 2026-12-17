import {Canvg} from './generated/canvg.mjs';
import {createReplaySvgSnapshotter} from './svg-snapshot.mjs';
// Render the app-owned static SVG directly into a persistent pixel canvas. This
// avoids creating a browser SVG image document for each recording frame.
export function canvgAdapter(frame,{width=960,height=540}={}){
  const win=frame.contentWindow,id=win.ReviewPlaybackNative.read().video_id;
  const snapshotSvg=createReplaySvgSnapshotter(win,{width,height});
  const initial=win.ReviewPlaybackNative.captureReplayFrame();
  if(initial?.svg)snapshotSvg(initial.svg); // Cache static stylesheet paints before capture starts.
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');let last=-1,closed=false;
  return {kind:'slippi_replay',id,renderer:'canvg@4.0.3',
    raster_size:{width,height},async snapshot(){
      const shot=win.ReviewPlaybackNative.captureReplayFrame();
      if(!shot?.svg||shot.video_id!==id)throw Error('Replay source unavailable');
      if(shot.frame_index!==last){
        const svg=snapshotSvg(shot.svg);
        const text=new XMLSerializer().serializeToString(svg);
        const renderer=Canvg.fromString(ctx,text,{ignoreAnimation:true,ignoreMouse:true,
          fetch:()=>Promise.reject(Error('Replay capture cannot load external SVG resources'))});
        ctx.fillStyle='#f8fafc';ctx.fillRect(0,0,width,height);
        try{await renderer.render({ignoreAnimation:true,ignoreMouse:true,ignoreClear:true,ignoreDimensions:true});}
        finally{renderer.stop();}
        if(closed)return null;last=shot.frame_index;
      }
      return {image:canvas,position:shot.position,frame_index:shot.frame_index,raster_size:{width,height}};
    },
    close(){closed=true;canvas.width=canvas.height=0;},
  };
}
