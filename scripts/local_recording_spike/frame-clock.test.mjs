import {test} from 'node:test';
import assert from 'node:assert/strict';
import {frameClock} from './frame-clock.mjs';
test('worker tick is acknowledged only after asynchronous frame processing settles',async()=>{
 const old=globalThis.Worker,acks=[];let worker,complete;
 globalThis.Worker=class{constructor(){worker=this;}postMessage(value){acks.push(value);}terminate(){this.terminated=true;}};
 try{
  const stop=frameClock(()=>new Promise(resolve=>complete=resolve));
  const tick=worker.onmessage();assert.deepEqual(acks,[]);
  complete();await tick;assert.deepEqual(acks,['ack']);stop();assert(worker.terminated);
 }finally{globalThis.Worker=old;}
});

test('on-change fallback frees the unsupported manual track and captures without a sampling timer',async()=>{
 const {canvasStream}=await import('./frame-clock.mjs');let stopped=false;const requests=[];
 const initial={getVideoTracks:()=>[{stop(){stopped=true;}}]},automatic={getVideoTracks:()=>[{}]};
 const canvas={captureStream(...args){requests.push(args);return requests.length===1?initial:automatic;}};
 const capture=canvasStream(canvas,{captureOnChange:true});assert(stopped);assert.equal(capture.stream,automatic);assert.deepEqual(requests,[[0],[]]);assert.doesNotThrow(()=>capture.requestFrame());
});

test('refresh keepalive owns one cancellable callback and cannot restart after stop',async()=>{
 const {refreshKeepalive}=await import('./frame-clock.mjs');const callbacks=new Map(),ticks=[];let id=0,cancelled;
 const stop=refreshKeepalive(t=>ticks.push(t),{requestAnimationFrame:f=>{callbacks.set(++id,f);return id;},cancelAnimationFrame:n=>cancelled=n});
 callbacks.get(1)(20);assert.deepEqual(ticks,[20]);assert.equal(id,2);stop();assert.equal(cancelled,2);callbacks.get(2)(40);assert.equal(id,2);assert.deepEqual(ticks,[20]);
});
