import {test} from 'node:test';
import assert from 'node:assert/strict';
import {syncDisplayAudio} from './display-audio-router.mjs';
const track=id=>({id,kind:'audio',readyState:'live',muted:false,enabled:true});
test('tab mix preserves playback and adds only the local mic; unavailable audio falls back to remote tracks',()=>{
 const local=track('local'),remote=track('remote'),tab=track('tab'),playback={muted:false,volume:1,srcObject:{getAudioTracks:()=>[remote]}};
 const connected=[],removed=[],roles={};
 const r={adapter:{kind:'controlled_display',audioTracks:[tab]},observed:{streams:[{getAudioTracks:()=>[local]}],peers:[{connectionState:'connected',getSenders:()=>[{track:local}],getReceivers:()=>[{track:remote}]}]},
  frame:{contentDocument:{querySelectorAll:()=>[playback]}},inputs:new Map(),connectInput(t,role){connected.push(t.id);roles[t.id]=role;this.inputs.set(t.id,{node:{disconnect:()=>removed.push(t.id)},gain:{disconnect(){}}});},syncAudio(){throw Error('Unexpected legacy routing');}};
 syncDisplayAudio(r);assert.deepEqual([...r.inputs.keys()].sort(),['local','tab']);assert.equal(playback.muted,false);
 tab.muted=true;syncDisplayAudio(r);assert(r.inputs.has('remote'));assert.equal(playback.muted,false);
 tab.muted=false;syncDisplayAudio(r);assert(!r.inputs.has('remote'));assert(removed.includes('remote'));
 r.adapter.audioTracks=[];syncDisplayAudio(r);assert.deepEqual([...r.inputs.keys()].sort(),['local','remote']);
 assert.deepEqual(roles,{local:'voice',tab:'program',remote:'voice'});
});
