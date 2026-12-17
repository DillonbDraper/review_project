// Actual application mixer/export path, with an explicit mono research option.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,createRoom,guest,devices,start,stop,download,reopen,verifyBookmarks,cleanup,evaluate,room,until,delay,clickRoom,chat,output} from './harness.mjs';
import {command} from '../recording_spike/compose.mjs';
import {qualityPilot} from './quality-pilot.mjs';
const participants=Number(process.env.AUDIO_APP_PARTICIPANTS||5);assert([2,5].includes(participants));
const voices=[440,660,770,880,990].slice(0,participants);
const b=await connect(),r={date:new Date().toISOString(),browser:b.version,result:'running',participants,cameras:false,
 scope:'Firefox recorder with Chrome guests: actual WebRTC voice inputs plus host local-file audio, full recording/export/reopen/bookmarks, explicit mono mode. Guest source delivery, physical speech/devices and cameras unqualified.',phases:[],audio:[]};let host,guests=[];
const save=()=>writeFile(join(output,'audio-mono-app.json'),JSON.stringify(r,null,2));
async function phase(label,seconds,source){
 const begin=await evaluate(host,'LocalRecordingLab.recorder.elapsed()');await evaluate(host,`LocalRecordingLab.recorder.bookmark('probe',${JSON.stringify(label)})`);
 await delay(seconds*1000);r.phases.push({label,begin_ms:begin,end_ms:await evaluate(host,'LocalRecordingLab.recorder.elapsed()'),source});await save();
}
try{
 const f=await createRoom(b);host=f.host;for(let i=1;i<participants;i++)guests.push(await guest(b,f.invitation,i));
 await devices(host,guests,{cameras:false});
 await evaluate(host,'LocalRecordingLab.recorder.researchOptions={audioChannels:1}');
 r.audio_setup=await room(host,'({host_context_sample_rate:__recordingFixture.audio?.sampleRate,host_tracks:__recordingFixture.streams.flatMap(s=>s.getAudioTracks().map(t=>t.getSettings()))})');
 await clickRoom(host,'video-play-pause');await until(()=>room(host,'ReviewPlaybackNative.read().state===1'),'local playback');
 await start(host,guests,'video/webm;codecs=vp8,opus');await phase(`${participants} voices plus source`,8,true);
 await clickRoom(host,'video-play-pause');await until(()=>room(host,'ReviewPlaybackNative.read().state===2'),'paused');
 await chat(host,guests[0],'Mono discussion recording');await phase(`${participants} voices while source paused`,5,false);
 await room(host,"(()=>{const e=document.getElementById('video-seek');e.value=1;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()");await delay(700);
 await clickRoom(host,'video-play-pause');await phase('backward seek and resumed source',6,true);
 r.manifest=await stop(host);r.download=await download(host);r.bookmarks=await verifyBookmarks(await reopen(b,r.download));
 assert.equal(r.manifest.audio_channels,1);
 const streams=JSON.parse((await command('ffprobe',['-v','error','-show_streams','-of','json',r.download.video])).stdout).streams;
 r.streams=streams;assert.equal(streams.find(s=>s.codec_type==='audio').channels,1);
 for(const p of r.phases){
  const at=p.begin_ms/1000+2,pcm=(await command('ffmpeg',['-v','error','-ss',String(at),'-i',r.download.video,'-t','0.75','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true})).stdout;
  const samples=new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength)),pilots=Object.fromEntries([220,440,660,770,880,990].map(f=>[f,qualityPilot(samples,f)]));r.audio.push({label:p.label,at_s:at,pilots});
  assert(voices.every(f=>pilots[f].amplitude>.006&&pilots[f].amplitude<.022),'Missing/doubled mono discussion voice');
  assert(p.source?pilots[220].amplitude>.008:pilots[220].amplitude<.001,'Source audio play/pause mismatch');
 }
 assert(r.bookmarks.length>=4);r.result='pass';
}catch(e){r.result='fail';r.error=e.stack;console.error(e.stack);process.exitCode=1;
 if(host)r.recorder_diagnostics=await evaluate(host,"({active:LocalRecordingLab.recorder.active,context:LocalRecordingLab.recorder.context?.state,sample_rate:LocalRecordingLab.recorder.context?.sampleRate,meta:LocalRecordingLab.recorder.meta,recorder:LocalRecordingLab.recorder.recorder?.state,error:document.getElementById('record-error').textContent,disabled:document.getElementById('record-local').disabled,errors:globalThis.__labErrors})").catch(e=>({error:e.message}));
 if(host)r.call_diagnostics=await room(host,"(async()=>({peers:await Promise.all(__recordingFixture.peers.map(async p=>({connection:p.connectionState,ice:p.iceConnectionState,senders:p.getSenders().map(s=>({kind:s.track?.kind,ready:s.track?.readyState,enabled:s.track?.enabled})),stats:[...(await p.getStats()).values()].filter(s=>s.type==='inbound-rtp'||s.type==='outbound-rtp')}))),error:document.querySelector('#conference-error')?.textContent}))()").catch(e=>({error:e.message}));
 if(host)try{if(await evaluate(host,'LocalRecordingLab.recorder.active')){r.manifest=await evaluate(host,"LocalRecordingLab.recorder.stop('test-error')");r.download=await download(host);}}catch(e){r.preservation_error=e.stack;}}
finally{
 r.cleanup='Parent runner terminates its dedicated browser processes after this report is saved.';await save();
 // Firefox BiDi teardown can stall independently of completed media checks.
 // The parent owns both entire browser process groups and stops them next.
 b.socket.close();if(b.guestBrowser)b.guestBrowser.socket.close();
}
console.log(r.result);process.exit(process.exitCode||0);
