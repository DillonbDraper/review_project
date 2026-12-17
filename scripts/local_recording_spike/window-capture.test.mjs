import{test}from'node:test';import assert from'node:assert/strict';import{windowCapture}from'./window-capture.mjs';
async function fixture(fn,{denied=false}={}){
 const saved=new Map(),replace=(key,value)=>{saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});};
 const tags=[],track=()=>({readyState:'live',stop(){this.readyState='ended';},addEventListener(){},getSettings:()=>({width:1280,height:720})}),video=track(),voice=track();
 const stream={getVideoTracks:()=>[video],getAudioTracks:()=>[],getTracks:()=>[video]},audio={getAudioTracks:()=>[voice],getTracks:()=>[voice]};
 const element=()=>({style:{},append(){},remove(){this.removed=true;}}),region={scrollIntoView(){},getBoundingClientRect:()=>({left:20,top:30,right:620,bottom:370,width:600,height:340})};
 const doc={getElementById:()=>region,createElement:element,body:{append:e=>tags.push(e)}};
 const win={document:doc,scrollX:3,scrollY:5,scrollTo(x,y){this.restored=[x,y];},top:{outerWidth:1280,outerHeight:720},getComputedStyle:()=>({visibility:'visible'})};
 const frame={contentWindow:win,contentDocument:doc,style:{},getAttribute:()=> 'original',setAttribute(name,value){this.restored=value;},removeAttribute(){}};
 replace('navigator',{mediaDevices:{getDisplayMedia:async()=>{if(denied)throw Error('Permission denied');return stream;}}});
 replace('document',{createElement:kind=>kind==='video'?{muted:false,readyState:4,videoWidth:1280,videoHeight:720,play:async()=>{}}:{width:1,height:1,getContext:()=>({drawImage(){},getImageData:()=>({data:new Uint8ClampedArray(4)})})}});
 replace('MediaStream',class{constructor(tracks){this.tracks=tracks;}});
 try{await fn({frame,win,tags,video,voice,audio,doc});}finally{for(const[k,v]of saved)if(v)Object.defineProperty(globalThis,k,v);else delete globalThis[k];}
}
test('native capture cancellation restores layout and removes all calibration tags',()=>fixture(async f=>{
 await assert.rejects(()=>windowCapture(f.frame,{audioProvider:async()=>f.audio}),/Permission denied/);assert.equal(f.frame.restored,'original');assert.deepEqual(f.win.restored,[3,5]);assert(f.tags.every(t=>t.removed));
},{denied:true}));
test('denied loopback releases an already granted native capture',()=>fixture(async f=>{
 await assert.rejects(()=>windowCapture(f.frame,{audioProvider:async()=>{throw Error('Audio denied');}}),/Audio denied/);assert.equal(f.video.readyState,'ended');assert(f.tags.every(t=>t.removed));
}));
test('Firefox video-only sharing gets explicit loopback audio and close releases both',()=>fixture(async f=>{
 const a=await windowCapture(f.frame,{audioProvider:async()=>f.audio});assert.deepEqual(a.audioTracks,[f.voice]);assert.equal(a.settings.native_audio_tracks,0);
 f.video.readyState='ended';await assert.rejects(()=>a.snapshot(),/Window sharing ended/);a.close();assert.equal(f.voice.readyState,'ended');assert.equal(f.frame.restored,'original');assert(f.tags.every(t=>t.removed));
}));
