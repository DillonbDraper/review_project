import {test} from 'node:test';
import assert from 'node:assert/strict';
import {switchingSource,sourceVisits} from './switching-source.mjs';

test('all nine type transitions retain tab audio and release replaced direct renderers',async()=>{
  let sample;const released=[],created=[],display={audioTracks:['tab'],snapshot:async()=>({image:'embedded'}),close(){released.push('display');}};
  const adapter=switchingSource({read:()=>sample,display,create:async s=>{
    const id=s.video_id;created.push(id);return {snapshot:async()=>({image:id}),close:()=>released.push(id)};
  }});
  const kinds=['local_file','slippi_replay','embedded'];let n=0;
  for(const from of kinds)for(const to of kinds)for(const kind of [from,to]){
    sample={video_id:kind==='embedded'?'youtube-'+(++n):kind+':'+(++n),ready:true};
    const shot=await adapter.snapshot();assert.equal(shot.source_id,sample.video_id);assert(shot.image);assert.deepEqual(adapter.audioTracks,['tab']);
  }
  adapter.close();assert.equal(released.length,created.length+1);assert.equal(released.at(-1),'display');
});
test('late preparation cannot publish a replaced source or leak its renderer',async()=>{
  let sample={video_id:'slippi_replay:a',ready:true},resolve;const released=[];
  const adapter=switchingSource({read:()=>sample,create:()=>new Promise(r=>resolve=r)});
  const pending=adapter.snapshot();sample={video_id:'local_file:b',ready:true};
  resolve({snapshot:async()=>({image:'old'}),close:()=>released.push('old')});
  const shot=await pending;assert.equal(shot.image,null);assert.equal(shot.source_id,'local_file:b');assert.deepEqual(released,['old']);
});
test('same-ID reset during an asynchronous render rejects the stale frame',async()=>{
  const sample={video_id:'slippi_replay:a',ready:true};let resolve,closed=0;
  const adapter=switchingSource({read:()=>sample,create:async()=>({snapshot:()=>new Promise(r=>resolve=r),close:()=>closed++})});
  const pending=adapter.snapshot();await Promise.resolve();adapter.invalidate();resolve({image:'old'});
  assert.equal((await pending).image,null);assert.equal(closed,1);
});
test('unavailable and denied embedded sources preserve the recording and permit later recovery',async()=>{
  let sample={video_id:'youtube-a',ready:true};const adapter=switchingSource({read:()=>sample,create:async()=>({snapshot:async()=>({image:'local'})})});
  assert.match((await adapter.snapshot()).unavailable_reason,/not selected/);
  sample={video_id:'local_file:b',ready:false,error:'load failed'};assert.equal((await adapter.snapshot()).image,null);
  sample={video_id:'local_file:b',ready:true};assert.equal((await adapter.snapshot()).image,'local');
});
test('capture ending remains fatal rather than masquerading as a successful source switch',async()=>{
  const adapter=switchingSource({read:()=>({video_id:'youtube-a',ready:true}),display:{snapshot:async()=>{throw Error('Screen sharing ended');}}});
  await assert.rejects(()=>adapter.snapshot(),/Screen sharing ended/);
});
test('a failed renderer backs off without delaying a newly selected source',async()=>{
 let now=0,calls=0,sample={video_id:'local_file:a',ready:true};
 const adapter=switchingSource({read:()=>sample,clock:()=>now,create:async()=>{calls++;throw Error('load failed');}});
 await adapter.snapshot();now=100;await adapter.snapshot();assert.equal(calls,1);
 now=501;await adapter.snapshot();assert.equal(calls,2);
 sample={video_id:'local_file:b',ready:true};await adapter.snapshot();assert.equal(calls,3);
});
test('visits distinguish returning content and loading bookmarks without inheriting old frames',()=>{
  const visits=[],observe=sourceVisits(visits),a={video_id:'youtube-a'};
  assert.equal(observe(0,a).id,'visit-1');assert.equal(observe(10,a).id,'visit-1');
  observe(20,null);observe(30,{video_id:'slippi_replay:b'});assert.equal(observe(40,a).id,'visit-4');
  assert.equal(visits[0].ended_ms,20);assert.equal(visits[1].source_id,null);assert.equal(visits[2].source_kind,'slippi_replay');
});

test('native-only capture uses the validated display for every type without direct renderer initialization',async()=>{
 let sample,created=0,closed=0;const audio={id:'loopback'},display={audioTracks:[audio],snapshot:async()=>({image:'validated crop',position:3}),close:()=>closed++};
 const adapter=switchingSource({read:()=>sample,display,displayAll:true,create:async()=>{created++;throw Error('Unexpected direct renderer');}});
 for(const video_id of ['local_file:a','slippi_replay:b','youtube-a','local_file:c']){
  sample={video_id,ready:true,frame_index:180};const shot=await adapter.snapshot();assert.equal(shot.image,'validated crop');assert.equal(shot.source_id,video_id);assert.equal(shot.capture_unavailable,false);
 }
 assert.equal(created,0);assert.deepEqual(adapter.audioTracks,[audio]);
 sample={video_id:'youtube-a',ready:false};assert.equal((await adapter.snapshot()).image,null);
 sample.ready=true;display.snapshot=async()=>({image:null,capture_unavailable:true});assert.equal((await adapter.snapshot()).image,null);
 display.snapshot=async()=>{throw Error('Window sharing ended');};await assert.rejects(()=>adapter.snapshot(),/sharing ended/);
 adapter.close();adapter.close();assert.equal(closed,1);
 assert.throws(()=>switchingSource({read:()=>sample,displayAll:true}),/selected display/);
});
