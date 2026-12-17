import {test} from 'node:test';import assert from 'node:assert/strict';import {sourceCadence} from './source-cadence.mjs';
const times=Array.from({length:90},(_,i)=>i*1000/30);
test('a 30-fps recording clock cannot hide source pictures updating at only 12 fps',()=>{
 const r=sourceCadence(times,times.map(t=>Math.floor(t*12/1000)),0,3000);assert.equal(r.frames,90);assert.equal(r.distinct_source_fps,12);
});
test('moving pictures retain their cadence through a source clock loop',()=>{
 const r=sourceCadence(times,times.map((_,i)=>i%30),0,3000);assert.equal(r.distinct_source_fps,30);
});
test('only source pictures inside the measured phase contribute',()=>{
 const r=sourceCadence(times,times.map((_,i)=>i),1000,2000);assert.equal(r.frames,30);assert.equal(r.distinct_source_fps,30);
});
