// A worker clock avoids requestAnimationFrame's hidden-document suspension.
// One outstanding tick bounds the queue when the document is busy/suspended.
import {deadlineClock} from './deadline-clock.mjs';
export function frameClock(callback,onError,{fps=30}={}) {
  const url=new URL('./frame-clock.mjs',import.meta.url);url.searchParams.set('fps',fps);
  const worker = new Worker(url, {type: 'module'});
  worker.onmessage = async () => {
    try { await callback(performance.now()); }
    catch(error){if(onError)onError(error);else throw error;}
    finally { worker.postMessage('ack'); }
  };
  if(onError)worker.onerror=event=>onError(Error(event.message||'Worker clock failed'));
  return () => worker.terminate();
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

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  const fps=Number(new URL(self.location.href).searchParams.get('fps')||30);
  const clock=deadlineClock({send:()=>postMessage('tick'),interval:1000/fps});
  onmessage = ({data}) => { if(data==='ack')clock.ack(); };
}
