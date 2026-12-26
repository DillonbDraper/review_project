// A worker clock avoids requestAnimationFrame's hidden-document suspension.
// One outstanding tick bounds the queue when the document is busy/suspended.
import {deadlineClock} from './deadline-clock.mjs';
export function frameClock(callback,onError,{fps=30}={}) {
  // A self-contained worker keeps the scheduler inside the app bundle.
  const script = `const clock = (${deadlineClock})({
    send: () => postMessage('tick'), interval: ${1000/fps}
  });
  self.onmessage = ({data}) => clock.ack({retry:data === 'retry'});`;
  const url = URL.createObjectURL(new Blob([script], {type: 'text/javascript'}));
  let worker;
  try { worker = new Worker(url); } finally { URL.revokeObjectURL(url); }
  worker.onmessage = async () => {
    let reply='ack';
    try { if(await callback(performance.now())==='retry')reply='retry'; }
    catch(error){if(onError)onError(error);else throw error;}
    finally { worker.postMessage(reply); }
  };
  if(onError)worker.onerror=event=>onError(Error(event.message||'Worker clock failed'));
  return () => worker.terminate();
}

// Two independent ~30 Hz clocks can repeatedly sample on the boundary
// between source pictures. Firefox's frame callbacks can themselves miss
// presentations. Use the playback counter only as a hint to move off that
// boundary, never as the recording clock or a requirement for painting.
export function localFramePacer(){
  let previousVideo,previousCount,advanced=false,cooldown=0;
  return video=>{
    const playing=video?.isConnected&&!video.paused&&!video.seeking&&video.readyState>=2;
    const count=playing?video.getVideoPlaybackQuality?.().totalVideoFrames:null;
    if(!Number.isFinite(count)||video!==previousVideo||count<previousCount){
      previousVideo=Number.isFinite(count)?video:null;
      previousCount=count;advanced=false;cooldown=0;
      return false;
    }
    const repeated=count===previousCount;
    previousCount=count;
    // Only defer a repeat following progress. The retry always paints,
    // even if the signal stalls. Limit adjustments on low-rate video.
    const retry=repeated&&advanced&&cooldown===0;
    advanced=!repeated;
    cooldown=retry?4:Math.max(0,cooldown-1);
    return retry;
  };
}

// Experimental foreground refresh demand; composition still uses the worker.
// Hidden documents may stop rAF entirely and must not depend on this clock.
export function refreshKeepalive(onTick=()=>{},win=globalThis){
  let stopped=false,id;
  const tick=now=>{if(stopped)return;onTick(now);id=win.requestAnimationFrame(tick);};
  id=win.requestAnimationFrame(tick);
  return()=>{stopped=true;win.cancelAnimationFrame(id);};
}

export function canvasStream(canvas,{fps=30,captureOnChange=false}={}){
  let stream=canvas.captureStream(0),track=stream.getVideoTracks()[0];
  if(typeof track.requestFrame==='function')return {stream,requestFrame:()=>track.requestFrame(),mode:'manual frames'};
  // Automatic sampling at the same frequency as painting can miss alternate
  // paints when the two clocks drift. Painting still runs at approximately 30 Hz.
  track.stop();
  if(captureOnChange){
    stream=canvas.captureStream();
    return {stream,requestFrame:()=>{},mode:'automatic capture on canvas changes; worker paints '+fps+' Hz'};
  }
  stream=canvas.captureStream(2*fps);
  return {stream,requestFrame:()=>{},mode:`automatic capture up to ${2*fps} Hz; worker paints ${fps} Hz`};
}
