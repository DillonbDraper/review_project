import assert from 'node:assert/strict';
import{writeFile}from'node:fs/promises';import{join}from'node:path';
import{connect,createRoom,guest,devices,start,stop,download,reopen,verifyBookmarks,cleanup,evaluate,room,until,delay,output}from'./harness.mjs';
import{command}from'../recording_spike/compose.mjs';
const pulse=process.env.DISPLAY_PULSE==='1';
const b=await connect(),r={date:new Date().toISOString(),browser:b.version,mode:'display',participants:2,result:'fail',routing:'complete tab audio plus local microphone',fixture:pulse?'owned AV pulse':'owned continuous tone'};let host,guests=[],distraction;
try{
 const f=await createRoom(b);host=f.host;guests=[await guest(b,f.invitation,1)];await devices(host,guests);
 const{windowId}=await b.send('Browser.getWindowForTarget',{targetId:host.context});await b.send('Browser.setWindowBounds',{windowId,bounds:{width:1600,height:1200}});
 await b.click(host,'play-controlled');await b.click(host,'capture-controlled');
 await until(()=>evaluate(host,'!!LocalRecordingLab.recorder.sourceOverride'),'controlled capture');
 await start(host,guests);await delay(3000);
 r.playback=await room(host,"[...document.querySelectorAll('#conference-audio audio')].map(a=>({muted:a.muted,paused:a.paused,volume:a.volume,ready:a.readyState}))");
 assert(r.playback.length>0&&r.playback.every(a=>!a.muted&&!a.paused&&a.volume>0),'The host lost conference playback');
 r.inputs=await evaluate(host,'LocalRecordingLab.recorder.inputs.size');assert.equal(r.inputs,2,'Remote tracks must not be mixed again alongside the tab mix');
 if(pulse){
   distraction=(await b.send('Target.createTarget',{url:'about:blank',...(host.browserContextId?{browserContextId:host.browserContextId}:{})})).targetId;
   await b.send('Target.activateTarget',{targetId:distraction});r.background=[];
   for(let i=0;i<24;i++){r.background.push(await evaluate(host,'({focus:document.hasFocus(),frames:LocalRecordingLab.recorder.meta.stats.frames})'));await delay(1000);}
   assert(r.background.every(x=>!x.focus),'Capture tab retained focus');assert(r.background.at(-1).frames-r.background[0].frames>400,'Capture stopped advancing');
   await b.send('Target.closeTarget',{targetId:distraction});distraction=null;await b.activate(host);
 }
 await evaluate(host,"LocalRecordingLab.recorder.bookmark('probe','Conference playback remains audible')");await delay(2000);
 r.manifest=await stop(host);r.download=await download(host);r.bookmark_checks=await verifyBookmarks(await reopen(b,r.download));
 const{stdout}=await command('ffmpeg',['-v','error','-ss','3','-i',r.download.video,'-t','0.6','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true});
 const s=new Float32Array(stdout.buffer.slice(stdout.byteOffset,stdout.byteOffset+stdout.byteLength)),tone=f=>{let a=0,c=0;for(let i=0;i<s.length;i++){const t=2*Math.PI*f*i/48000;a+=s[i]*Math.cos(t);c+=s[i]*Math.sin(t);}return 2*Math.hypot(a,c)/s.length;};
 r.tones={source220:tone(220),host440:tone(440),guest660:tone(660)};
 assert((pulse||r.tones.source220>.006)&&r.tones.host440>.006&&r.tones.guest660>.006&&r.tones.guest660<.022,'Missing or duplicated audio: '+JSON.stringify(r.tones));
 r.decoder=(await command('ffmpeg',['-v','error','-i',r.download.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(r.decoder,'');
 r.result='pass';
}catch(e){r.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{await writeFile(join(output,'display-audible.json'),JSON.stringify(r,null,2));if(distraction)await b.send('Target.closeTarget',{targetId:distraction});await cleanup(b,host,guests);}
console.log(r.result,r.tones);
