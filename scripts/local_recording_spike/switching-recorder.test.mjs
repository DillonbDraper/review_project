import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LiveRecorder} from './recorder.mjs';
import {sourceVisits} from './switching-source.mjs';

test('leaving a direct video removes its source-audio branch while discussion keeps its destination',()=>{
 const saved=globalThis.document;globalThis.document={addEventListener(){}};
 try{
  let video={name:'A'},connected=0;const nodes=[];
  const node=()=>{const n={destinations:new Set(),connect(d){this.destinations.add(d);return d;},disconnect(d){if(d)this.destinations.delete(d);else this.destinations.clear();},gain:{value:0}};nodes.push(n);return n;};
  const r=new LiveRecorder({frame:{contentWindow:{document:{querySelectorAll:()=>[],querySelector:()=>video}}}});
  r.observed={streams:new Set(),peers:new Set()};r.adapter={kind:'switching_direct'};r.destination={discussion:true};
  r.context={destination:{speakers:true},createGain:node,createMediaElementSource(){connected++;return node();}};
  r.syncAudio();const oldGain=r.sourceGain;assert(oldGain.destinations.has(r.destination));
  video=null;r.syncAudio();assert.equal(oldGain.destinations.size,0);assert.equal(r.sourceGain,null);assert(r.destination.discussion);
  video={name:'B'};r.syncAudio();assert.equal(connected,2);assert(r.sourceGain.destinations.has(r.destination));
 }finally{globalThis.document=saved;}
});

test('bookmarks during source loading never inherit the previous replay position/frame',()=>{
 const saved=globalThis.document;globalThis.document={addEventListener(){}};
 try{
  let sample={video_id:'slippi_replay:a',ready:true,position:5,frame_index:300};
  const r=new LiveRecorder({frame:{contentWindow:{ReviewPlaybackNative:{read:()=>sample}}}});
  r.recorder={state:'recording'};r.started=performance.now();r.meta={bookmarks:[],source_visits:[]};r.observeVisit=sourceVisits(r.meta.source_visits);
  r.lastSource={frame_index:300};r.bookmark('chat','old');sample={video_id:'youtube-b',ready:false,position:0};r.bookmark('chat','loading');
  const loading=r.meta.bookmarks.at(-1);assert.equal(loading.source_seconds,null);assert.equal(loading.source_frame_index,null);assert.equal(loading.source_id,'youtube-b');
  sample={video_id:'slippi_replay:a',ready:true,position:1,frame_index:60};r.bookmark('chat','return');
  assert.notEqual(r.meta.bookmarks[0].source_visit_id,r.meta.bookmarks[2].source_visit_id);assert.equal(r.meta.bookmarks[2].source_frame_index,60);
 }finally{globalThis.document=saved;}
});
