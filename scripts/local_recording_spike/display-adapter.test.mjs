import{test}from'node:test';import assert from'node:assert/strict';import{displayAdapter}from'./source-adapters.mjs';
async function fixture(fn,{audio=true,cropError=false}={}){
 const saved=new Map(),replace=(k,v)=>{saved.set(k,Object.getOwnPropertyDescriptor(globalThis,k));Object.defineProperty(globalThis,k,{value:v,configurable:true,writable:true});};
 const calls=[],track=kind=>({kind,readyState:'live',muted:false,stop(){this.readyState='ended';},addEventListener(){},getSettings:()=>({displaySurface:'browser'}),async cropTo(target){calls.push(target);if(cropError)throw Error('Wrong tab');}}),video=track('video'),voice=track('audio');
 const stream={getTracks:()=>audio?[video,voice]:[video],getVideoTracks:()=>[video],getAudioTracks:()=>audio?[voice]:[]};
 replace('navigator',{mediaDevices:{getDisplayMedia:async()=>stream}});replace('CropTarget',{});replace('BrowserCaptureMediaStreamTrack',class{cropTo(){}});
 replace('document',{createElement:()=>({readyState:4,play:async()=>{},srcObject:null})});
 const element={ownerDocument:{defaultView:{CropTarget:{fromElement:async el=>{assert.equal(el,element);return 'child-frame-target';}}}}};
 try{await fn({element,stream,video,voice,calls});}finally{for(const[k,v]of saved)if(v)Object.defineProperty(globalThis,k,v);else delete globalThis[k];}
}
test('required source audio rejects video-only capture and releases owned tracks',async()=>fixture(async f=>{
 await assert.rejects(()=>displayAdapter(f.element,{requireAudio:true}),/requires shared tab audio/);assert(f.stream.getTracks().every(t=>t.readyState==='ended'));
},{audio:false}));
test('nested source region uses its own CropTarget realm and preserves reported context',async()=>fixture(async f=>{
 const a=await displayAdapter(f.element,{requireAudio:true,id:'workspace-test',readSource:()=>({ready:true,position:12,video_id:'source-a'})});
 assert.deepEqual(f.calls,['child-frame-target']);assert.equal(a.id,'workspace-test');assert.equal((await a.snapshot()).position,12);
 f.video.muted=true;const shot=await a.snapshot();assert.equal(shot.image,null);assert.equal(shot.capture_unavailable,true);
 f.voice.readyState='ended';await assert.rejects(()=>a.snapshot(),/tab audio ended/);a.close();assert(f.stream.getTracks().every(t=>t.readyState==='ended'));
}));
test('crop rejection releases every acquired track',async()=>fixture(async f=>{
 await assert.rejects(()=>displayAdapter(f.element),/Wrong tab/);assert(f.stream.getTracks().every(t=>t.readyState==='ended'));
},{cropError:true}));
