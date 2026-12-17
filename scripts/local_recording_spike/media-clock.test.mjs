import {test} from 'node:test';import assert from 'node:assert/strict';
import {offsetEstimator,audioAligner} from './media-clock.mjs';
const block=(frame,frames,channels=2)=>{const data=new Float32Array(frames*channels);for(let c=0;c<channels;c++)for(let i=0;i<frames;i++)data[c*frames+i]=c*10000+frame+i;return {frame,frames,data};};
const values=(part,channels=2)=>Array.from({length:channels},(_,c)=>Array.from(part.data.subarray(c*part.frames,(c+1)*part.frames)));

test('blocks before recording zero are trimmed sample-exactly per channel',()=>{
 const a=audioAligner(1500,2);
 assert.deepEqual(a.push(block(0,1024)),[]);
 const [part]=a.push(block(1024,1024));
 assert.equal(part.frame,0);assert.equal(part.frames,548);
 const [left,right]=values(part);assert.equal(left[0],1500);assert.equal(left.at(-1),2047);assert.equal(right[0],11500);
 const [next]=a.push(block(2048,1024));assert.equal(next.frame,548);
 assert.equal(a.audit.discontinuities,0);assert.equal(a.audit.trimmed_frames,1500);
});

test('a first block after zero is preceded by silence so audio starts at zero',()=>{
 const a=audioAligner(1000,1),parts=a.push(block(1200,1024,1));
 assert.deepEqual(parts.map(p=>[p.frame,p.frames]),[[0,200],[200,1024]]);
 assert.ok(parts[0].data.every(x=>x===0));assert.equal(a.audit.discontinuities,0);
});

test('a later hole is filled and an overlap trimmed, both counted; timestamps stay contiguous',()=>{
 const a=audioAligner(0,1),frames=[];
 for(const b of [block(0,1024,1),block(1280,1024,1),block(2048,1024,1)])for(const p of a.push(b))frames.push([p.frame,p.frames]);
 // 0-1023, silence 1024-1279, 1280-2303, then 2304-3071 from the overlapping block.
 assert.deepEqual(frames,[[0,1024],[1024,256],[1280,1024],[2304,768]]);
 assert.equal(a.audit.discontinuities,2);
 for(let i=1;i<frames.length;i++)assert.equal(frames[i][0],frames[i-1][0]+frames[i-1][1]);
});

test('offset estimate rejects a single bad reading and follows slow drift',()=>{
 const e=offsetEstimator();
 for(let i=0;i<40;i++)e.add(100+(i%2?.8:-.8));
 assert.ok(Math.abs(e.offset-100)<.5);
 e.add(160);assert.ok(Math.abs(e.offset-100)<.5,'single outlier moved the estimate');
 // 40 ppm drift read every 250 ms: 0.01 ms per reading for 20 minutes.
 let truth=100;for(let i=0;i<4800;i++){truth+=.01;e.add(truth+(i%2?1:-1));}
 assert.ok(Math.abs(e.offset-truth)<.5,`lag ${truth-e.offset}`);
});

test('recording zero waits for valid output timestamps instead of locking into the fallback',async()=>{
 const {outputClock}=await import('./media-clock.mjs');
 let calls=0;const context={sampleRate:48000,currentTime:5,baseLatency:0,outputLatency:0,
  getOutputTimestamp(){calls++;return calls<=4?{contextTime:0,performanceTime:0}:{contextTime:10,performanceTime:performance.now()-100};}};
 const clock=outputClock(context,{warmupMs:2});
 try{const ready=await clock.ready({readings:5,timeoutMs:2000});assert.equal(ready.mapping,'output-timestamp');assert.ok(ready.readings>=5);
  clock.anchor(performance.now());assert.equal(clock.diagnostics().mapping,'output-timestamp');}
 finally{clock.stop();}
});

test('the fallback is used only when no output timestamp arrives in time',async()=>{
 const {outputClock}=await import('./media-clock.mjs');
 const context={sampleRate:48000,currentTime:5,baseLatency:.01,outputLatency:.02,getOutputTimestamp:()=>({contextTime:0,performanceTime:0})};
 const clock=outputClock(context,{warmupMs:2});
 try{const ready=await clock.ready({readings:5,timeoutMs:50});assert.equal(ready.mapping,'current-time');clock.anchor(performance.now());assert.ok(Number.isFinite(clock.recordingMs()));}
 finally{clock.stop();}
});
