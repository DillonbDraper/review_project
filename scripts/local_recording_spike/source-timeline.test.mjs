import {test} from 'node:test';import assert from 'node:assert/strict';import{sourceTimeline}from'./source-timeline.mjs';
const sample=(position,fields={})=>({video_id:'youtube-a',ready:true,state:1,playback_rate:1,position,...fields});
test('source time remains independent through pauses, backward seeks and video switches',()=>{
 const take=sourceTimeline();assert.equal(take(0,sample(30)).reason,'source');assert.equal(take(500,sample(30.5)),null);
 assert.equal(take(1000,sample(31,{state:2})).reason,'state');assert.equal(take(5000,sample(31,{state:2})),null);
 const seek=take(5100,sample(5,{state:2}));assert.equal(seek.reason,'position-discontinuity');assert.equal(seek.position,5);assert.equal(seek.recording_ms,5100);
 assert.equal(take(5200,sample(0,{video_id:'youtube-b'})).reason,'source');
});
test('records rate/mute/unavailable/error transitions without projecting unavailable source time',()=>{
 const take=sourceTimeline();take(0,sample(0));assert.equal(take(1000,sample(1,{playback_rate:2})).reason,'state');
 assert.equal(take(1500,sample(2,{playback_rate:2})),null);assert.equal(take(1600,sample(2.2,{playback_rate:2,muted:true})).reason,'state');
 const lost=take(2000,{video_id:'youtube-a',ready:false,error:'unavailable'});assert.equal(lost.position,null);assert.equal(lost.ready,false);assert.equal(lost.reason,'state');
 assert.equal(take(2500,sample(3)).reason,'state');assert.equal(take(2400,sample(3)),null);
});
test('steady playback creates sparse checkpoints rather than one entry per frame',()=>{
 const take=sourceTimeline(),entries=[];for(let at=0;at<=30000;at+=250){const e=take(at,sample(at/1000));if(e)entries.push(e);}
 assert.deepEqual(entries.map(e=>e.recording_ms),[0,10000,20000,30000]);
});
