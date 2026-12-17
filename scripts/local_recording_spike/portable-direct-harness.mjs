import assert from'node:assert/strict';import{writeFile,mkdir,copyFile}from'node:fs/promises';import{join,resolve}from'node:path';
import{connect,createRoom,guest,devices,start,stop,download,reopen,verifyBookmarks,cleanup,evaluate,room,until,delay,clickRoom,output}from'./harness.mjs';
import{selectLocal,selectReplay}from'./source-controls.mjs';
const root=resolve('tmp/local-recording-spike/firefox-modest-20261130/firefox-server');await mkdir(output,{recursive:true});await copyFile(join(root,'fixture.mp4'),join(output,'fixture.mp4'));
const b=await connect(),r={date:new Date().toISOString(),browser:b.version,mode:'mixed',participants:5,result:'running',quality_failures:[],phases:[],scope:'Direct local-file/Slippi capture in a five-person call; remote participants in a separate browser',guest_source_playback_qualified:process.env.RECORDING_SKIP_GUEST_SOURCE_READY!=='1'};let host,guests=[],distraction;
const save=()=>writeFile(join(output,'portable-direct.json'),JSON.stringify(r,null,2));
async function phase(name,seconds,{hidden=false}={}){
 await b.activate(hidden?{context:distraction,browser:b}:host);await until(()=>evaluate(host,`document.hidden===${hidden}`),'visibility');
 await evaluate(host,`LocalRecordingLab.recorder.bookmark('probe',${JSON.stringify(name)})`);
 const samples=[];for(let i=0;i<seconds;i++){samples.push(await evaluate(host,'({at:LocalRecordingLab.recorder.elapsed(),frames:LocalRecordingLab.recorder.meta.stats.frames,active:LocalRecordingLab.recorder.active,source:LocalRecordingLab.recorder.lastSource?.frame_index,tiles:document.getElementById("workspace").contentDocument.querySelectorAll(".conference-tile[data-video=true]").length})'));assert(samples.at(-1).active);assert.equal(samples.at(-1).tiles,5);await delay(1000);}
 const a=samples[0],z=samples.at(-1),fps=(z.frames-a.frames)*1000/(z.at-a.at);r.phases.push({name,seconds,hidden,fps,samples});if(fps<=24)r.quality_failures.push(name+': '+fps+' fps <= 24');console.log(name,fps.toFixed(2));await save();
}
try{
 const f=await createRoom(b);host=f.host;for(let i=1;i<5;i++)guests.push(await guest(b,f.invitation,i));await devices(host,guests);
 distraction=(await b.send('browsingContext.create',{type:'tab',userContext:host.browserContextId})).context;
 await clickRoom(host,'video-play-pause');await start(host,guests);await phase('local A',6);
 await selectLocal(host,join(root,'local-b.mp4'));await phase('local B',6);
 await selectReplay(host,'FodPlatforms',output);await phase('singles A',6);await phase('singles hidden',90,{hidden:true});
 await b.activate(host);await selectReplay(host,'unranked_game1',output);await phase('singles B',2);
 await selectLocal(host,join(root,'fixture.mp4'));await phase('local restored',6);
 r.manifest=await stop(host);r.download=await download(host);r.bookmark_checks=await verifyBookmarks(await reopen(b,r.download));assert.equal(r.manifest.status,'complete');r.result=r.quality_failures.length?'quality-fail':'pass';
}catch(e){r.result='fail';r.error=e.stack;console.error(e.stack);process.exitCode=1;if(host)try{if(await evaluate(host,'LocalRecordingLab.recorder.active')){r.manifest=await evaluate(host,"LocalRecordingLab.recorder.stop('test-error')");r.download=await download(host);}}catch(e){r.preservation_error=e.stack;}}
finally{await save();if(distraction)await b.send('browsingContext.close',{context:distraction});await cleanup(b,host,guests);}console.log(r.result);if(r.result!=='pass')process.exitCode=1;
