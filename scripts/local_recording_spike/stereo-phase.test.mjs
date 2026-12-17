import {test} from 'node:test';import assert from 'node:assert/strict';import {stereoPilot} from './stereo-phase.mjs';
const tone=(f,n,shift=0,amp=.012)=>Float32Array.from({length:n},(_,i)=>amp*Math.sin(2*Math.PI*f*(i-shift)/48000));
test('identical channels fold to mono without loss',()=>{
 const l=tone(440,48000),r=stereoPilot(l,l.slice(),440);assert(Math.abs(r.mono_ratio-1)<.01);assert(Math.abs(r.phase_difference_degrees)<1);assert(Math.abs(r.left-.012)<.0005);
});
test('a whole-sample interchannel slip is measured as phase and mono loss',()=>{
 // The archived failure: 44 samples at 440 Hz is about 145 degrees.
 const r=stereoPilot(tone(440,48000),tone(440,48000,44),440);
 assert(Math.abs(Math.abs(r.phase_difference_degrees)-145.2)<1.5,String(r.phase_difference_degrees));assert(r.mono_ratio<.33&&r.mono_ratio>.27);
 assert(Math.abs(Math.abs(r.interchannel_delay_ms)-44/48)<.02);
});
test('neighbouring pilots do not leak into each other',()=>{
 const other=tone(550,48000),l=tone(440,48000).map((v,i)=>v+other[i]),r=stereoPilot(l,l.slice(),660);assert(r.left<.0005);
});
