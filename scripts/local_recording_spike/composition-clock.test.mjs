import {test} from 'node:test';import assert from 'node:assert/strict';import {LiveRecorder} from './recorder.mjs';
import {deliveryCadence,decodeBarcodeRow} from './delivery-probe.mjs';
const P=LiveRecorder.prototype;
const fake=(over={})=>{const r={active:true,frameDriven:true,quality:{fps:30},meta:{stats:{}},lastSource:{source_kind:'embedded'},paints:[],painting:null,repaint:null,
 async paint(now,reason){this.paints.push(reason);await this.gate?.();},error:null,stop(){},...over};
 for(const name of ['sourceDriving','clockTick','onSourceFrame','runPaint'])r[name]=P[name];return r;};
test('display frames never drive a local-file source',()=>{
 const local=fake({lastSource:{source_kind:'local_file'}});local.onSourceFrame({changed:true});assert.equal(local.lastSourceFrameAt,undefined);assert.equal(local.painting,null);
});
test('delivered embedded frames drive composition and suppress the free-running clock',async()=>{
 const r=fake();r.onSourceFrame();await r.painting;assert.deepEqual(r.paints,['source']);
 assert.equal(r.clockTick(r.lastSourceFrameAt+10),undefined);assert.deepEqual(r.paints,['source']);
});
test('the worker clock resumes when delivery stops, for non-embedded sources, and when not frame-driven',async()=>{
 const stale=fake();stale.lastSourceFrameAt=0;await stale.clockTick(1000);assert.deepEqual(stale.paints,['clock']);
 const local=fake({lastSource:{source_kind:'local_file'}});local.onSourceFrame();await local.clockTick(local.lastSourceFrameAt+1);assert.deepEqual(local.paints,['clock']);
 const off=fake({frameDriven:false});off.onSourceFrame();await off.clockTick(off.lastSourceFrameAt+1);assert.deepEqual(off.paints,['clock']);
});
test('arrivals during a composite coalesce into a single follow-up paint',async()=>{
 let release;const r=fake({gate:()=>r.paints.length===1?new Promise(y=>release=y):null});
 r.onSourceFrame();r.onSourceFrame();r.onSourceFrame();release();await r.painting;
 assert.deepEqual(r.paints,['source','source']);assert.equal(r.meta.stats.coalesced_paints,2);
});
test('delivery cadence counts distinct fixture pictures and skipped counter values',()=>{
 const rows=[[0,1,true,10],[33,2,true,11],[66,3,false,11],[100,4,true,13],[133,5,true,14],[1500,6,true,99]];
 const c=deliveryCadence(rows,0,1000,{presented:r=>r[1]});
 assert.equal(c.callbacks,5);assert.equal(c.distinct_per_second,4);assert.equal(c.skipped_source_pictures,1);assert(Math.abs(c.presented_per_second-30.075)<.01);
});
test('barcode rows decode the fixture counter at cell centres',()=>{
 const data=new Uint8ClampedArray(480*4);for(const bit of [0,2,19])data.fill(255,(12+bit*24)*4,(12+bit*24)*4+3);
 assert.equal(decodeBarcodeRow(data),1+4+2**19);
});
test('repeated pictures neither compose nor suppress the fallback clock',async()=>{
 const r=fake();r.onSourceFrame({changed:false});assert.equal(r.lastSourceFrameAt,undefined);assert.equal(r.painting,null);
 await r.clockTick(1000);assert.deepEqual(r.paints,['clock']);
});
test('a new picture inside the rate cap defers one composite to the spacing boundary',async()=>{
 const r=fake({lastPaintBegan:performance.now()});r.onSourceFrame({changed:true});r.onSourceFrame({changed:true});
 assert.equal(r.painting,null);assert(r.deferredPaint);
 await new Promise(y=>setTimeout(y,45));await r.painting;assert.deepEqual(r.paints,['source']);
});
