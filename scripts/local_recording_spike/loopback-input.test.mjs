import {test} from 'node:test';import assert from 'node:assert/strict';import{loopbackInput}from'./loopback-input.mjs';
const fixture=()=>{const track={readyState:'live',getSettings:()=>({deviceId:'selected'}),stop(){this.readyState='ended';}};return {track,stream:{getTracks:()=>[track],getAudioTracks:()=>[track]}};};
test('already granted device labels require no throwaway input acquisition',async()=>{
 let captures=0;const devices=[{kind:'audioinput',label:'Loopback',deviceId:'selected'}],f=fixture();
 const input=loopbackInput({enumerateDevices:async()=>devices},async c=>{captures++;assert.equal(c.audio.deviceId.exact,'selected');return f.stream;});
 assert.deepEqual(await input.list(),devices);assert.equal(captures,0);assert.equal(await input.take('selected'),f.stream);assert.equal(captures,1);input.close();assert.equal(f.track.readyState,'live');
});
test('permission probe transfers its existing stream only to the explicitly selected matching device',async()=>{
 const f=fixture();let captures=0,listed=0;
 const input=loopbackInput({enumerateDevices:async()=>[{kind:'audioinput',deviceId:'selected',label:listed++?'Loopback':''}]},async()=>{captures++;return f.stream;});
 await input.list();assert.equal(captures,1);assert.equal(await input.take('selected'),f.stream);assert.equal(captures,1);input.close();assert.equal(f.track.readyState,'live');
});
test('a different device stays explicit, closes the probe after acquisition, and never silently substitutes it',async()=>{
 const f=fixture();let listed=0,captured=0;
 const input=loopbackInput({enumerateDevices:async()=>[{kind:'audioinput',label:listed++?'Loopback':''}]},async c=>{if(!captured++)return f.stream;assert.equal(f.track.readyState,'live');assert.equal(c.audio.deviceId.exact,'different');throw Error('Device denied');});
 await input.list();await assert.rejects(()=>input.take('different'),/Device denied/);assert.equal(f.track.readyState,'ended');await assert.rejects(()=>input.take(''),/Choose/);
});
test('closing device selection releases a permission probe that was never transferred',async()=>{
 const f=fixture();let listed=0;const input=loopbackInput({enumerateDevices:async()=>[{kind:'audioinput',label:listed++?'Loopback':''}]},async()=>f.stream);await input.list();input.close();input.close();assert.equal(f.track.readyState,'ended');
});
