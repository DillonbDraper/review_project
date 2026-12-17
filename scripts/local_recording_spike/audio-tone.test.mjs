import{test}from'node:test';import assert from'node:assert/strict';import{tonePeak}from'./audio-tone.mjs';
const sine=(f,amplitude=.02)=>Float32Array.from({length:28800},(_,i)=>amplitude*Math.sin(2*Math.PI*f*i/48000));
test('finds the shifted remote pilot without lowering its amplitude floor',()=>{
 const p=tonePeak(sine(664.6),660);assert(Math.abs(p.frequency-664.6)<.2);assert(p.amplitude>.019);
});
test('source pilot search does not mistake host microphone harmonics for source sound',()=>{
 const p=tonePeak(sine(440),220);assert(p.amplitude<.001);
});
test('silent blocks remain silent',()=>{assert.equal(tonePeak(new Float32Array(28800),220).amplitude,0);});
