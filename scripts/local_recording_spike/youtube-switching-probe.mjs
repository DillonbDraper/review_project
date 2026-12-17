// Actual three-provider UI/room matrix, official YouTube embeds. NO recorder,
// tab capture, screenshots or audiovisual export is ever started here.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {join,resolve} from 'node:path';
import {connect,createRoom,guest,devices,cleanup,evaluate,room,until,delay,clickRoom,setFiles,fillRoom,output} from './harness.mjs';
const root=resolve('tmp/local-recording-spike/switching-20261129/server');await mkdir(output,{recursive:true});await copyFile(join(root,'fixture.mp4'),join(output,'fixture.mp4'));
const b=await connect(),r={date:new Date().toISOString(),browser:b.version,result:'running',scope:'Real local-file/YouTube/Slippi selections through room controls; official embed state only. Recording/capture never started.',transitions:[],phases:[]};let host,guests=[];
const sequence=[['local','a'],['local','b'],['youtube','M7lc1UVf-VE'],['youtube','aqz-KE-bpKQ'],['slippi','unranked_game1'],['slippi','FodPlatforms'],['youtube','M7lc1UVf-VE'],['local','a'],['slippi','unranked_game1'],['local','b']];
const save=()=>writeFile(join(output,'youtube-switching.json'),JSON.stringify(r,null,2));
async function file(kind,path){
 await clickRoom(host,kind==='local'?'share-video':'upload-replay');
 await until(()=>room(host,`document.getElementById('${kind==='local'?'share-video-dialog':'replay-dialog'}')?.open`),'file modal open');
 await room(host,"document.getElementById('probe-file')?.remove()");
 await room(host,"(()=>{const old=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){document.getElementById('probe-file')?.remove();this.id='probe-file';document.body.append(this);HTMLInputElement.prototype.click=old;}else old.call(this);};})()");
 await clickRoom(host,kind==='local'?'choose-share':'choose-replay');await until(()=>room(host,"!!document.getElementById('probe-file')"),'probe file input');await setFiles(host,'probe-file',[path],true);
}
async function select(kind,value){
 const previous=await room(host,'ReviewPlaybackNative.read()?.video_id');
 if(kind==='youtube'){
  await clickRoom(host,'open-switch-video');await until(()=>room(host,"document.getElementById('switch-video-dialog')?.open"),'YouTube modal');
  await fillRoom(host,'switch-video-source','https://www.youtube.com/watch?v='+value);await clickRoom(host,'switch-video-submit');
 }else if(kind==='local')await file(kind,join(root,value==='a'?'fixture.mp4':'local-b.mp4'));
 else{const path=join(output,value+'.slp');await writeFile(path,gunzipSync(await readFile('test/fixtures/slippi/'+value+'.slp.gz')));await file(kind,path);}
 await until(()=>room(host,`(()=>{const s=ReviewPlaybackNative.read();return s?.video_id&&s.video_id!==${JSON.stringify(previous)}&&(s.ready||s.error);})()`),'new provider ready',60000);
 const sample=await room(host,'ReviewPlaybackNative.read()');assert(!sample.error,JSON.stringify(sample));
 await until(()=>evaluate(guests[0],`ReviewPlaybackNative.read()?.ready&&ReviewPlaybackNative.read().video_id===${JSON.stringify(sample.video_id)}`),'guest follows source',60000);
 if(await evaluate(guests[0],"!!document.getElementById('video-enable')&&!document.getElementById('video-enable').disabled"))await b.click(guests[0],'video-enable');
 await clickRoom(host,'video-play-pause');
}
const callStats=()=>room(host,"(async()=>{const s=(await Promise.all(__recordingFixture.peers.filter(p=>p.connectionState==='connected').map(p=>p.getStats()))).flatMap(s=>[...s.values()]);return{video:s.filter(s=>s.type==='inbound-rtp'&&s.kind==='video').reduce((n,s)=>n+(s.framesDecoded||0),0),audio:s.filter(s=>s.type==='inbound-rtp'&&s.kind==='audio').reduce((n,s)=>n+(s.bytesReceived||0),0)};})()");
try{
 const f=await createRoom(b);host=f.host;guests=[await guest(b,f.invitation,1)];await devices(host,guests);await clickRoom(host,'video-play-pause');
 for(const[index,[kind,value]]of sequence.entries()){
  const start=Date.now();if(index)await select(kind,value);
  await until(()=>room(host,'ReviewPlaybackNative.read()?.state===1&&ReviewPlaybackNative.read().position>.5'),'host playing',45000);
  const before=await callStats();await delay(1500);const sample=await room(host,'ReviewPlaybackNative.read()'),follower=await evaluate(guests[0],'ReviewPlaybackNative.read()'),after=await callStats();
  assert(sample.ready&&sample.state===1);assert(follower.ready&&follower.state===1);assert(after.video>before.video&&after.audio>before.audio,'Call media stalled');
  assert.equal(await evaluate(host,'LocalRecordingLab.recorder.active'),false,'YouTube probe must not record');
  r.phases.push({index,kind,value,host:sample,guest:follower,reported_spread_s:Math.abs(sample.position-follower.position),call_before:before,call_after:after});
  if(index)r.transitions.push({from:sequence[index-1][0],to:kind,wall_ms:Date.now()-start,result:'pass'});
  console.log(index,kind,value,'pass');await save();
 }
 assert.equal(new Set(r.transitions.map(t=>t.from+'->'+t.to)).size,9);r.result='playback-matrix-pass';r.recorder_active=false;
}catch(e){r.result='fail';r.error=e.stack;console.error(e.stack);process.exitCode=1;if(host)r.failure_sample=await room(host,'ReviewPlaybackNative.read()').catch(()=>null);}
finally{await save();await cleanup(b,host,guests);}
console.log(r.result);
