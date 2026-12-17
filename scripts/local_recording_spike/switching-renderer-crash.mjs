import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {connect,createRoom,devices,start,page,evaluate,room,until,delay,clickRoom,setFiles,download,reopen,verifyBookmarks,output} from './harness.mjs';
import {command} from '../recording_spike/compose.mjs';
const root=resolve('tmp/local-recording-spike/switching-20261129/server');await mkdir(output,{recursive:true});await copyFile(join(root,'fixture.mp4'),join(output,'fixture.mp4'));
assert.equal(process.env.PERSISTENT_HOST,'1');assert.equal(process.env.CHROME_DEBUG_URL,'http://127.0.0.1:9280','Only the dedicated switching test browser may be crashed');
const b=await connect(),r={date:new Date().toISOString(),result:'fail',scope:'Actual CDP Page.crash of the isolated test renderer immediately after a local-file handoff; single synthetic host, persistent IndexedDB prefix recovery. Browser/OS process crash not tested here.'};let host;
try{
 ({host}=await createRoom(b));await devices(host,[]);await clickRoom(host,'video-play-pause');await start(host,[]);
 await evaluate(host,"LocalRecordingLab.recorder.bookmark('probe','Durable bookmark before source switch')");
 await until(()=>evaluate(host,'LocalRecordingLab.recorder.meta.chunks>=3'),'durable original source');
 const old=await room(host,'ReviewPlaybackNative.read().video_id');await clickRoom(host,'share-video');await until(()=>room(host,"document.getElementById('share-video-dialog')?.open"),'share dialog');
 await room(host,"(()=>{const old=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){this.id='crash-file';document.body.append(this);HTMLInputElement.prototype.click=old;}else old.call(this);};})()");
 await clickRoom(host,'choose-share');await until(()=>room(host,"!!document.getElementById('crash-file')"),'crash source chooser');await setFiles(host,'crash-file',[join(root,'local-b.mp4')],true);
 await until(()=>room(host,`ReviewPlaybackNative.read()?.ready&&ReviewPlaybackNative.read().video_id!==${JSON.stringify(old)}`),'replacement ready');await clickRoom(host,'video-play-pause');
 // Preserve a real receipt timestamp independently of the next media chunk.
 r.before=await evaluate(host,"(async()=>{const r=LocalRecordingLab.recorder;r.bookmark('probe','Handoff immediately before renderer crash');await LocalRecordingLab.store.save(r.meta);return r.meta;})()");
 r.crash_requested_at=new Date().toISOString();void b.send('Page.crash',{},host.session).catch(()=>{});await delay(500);
 const recovered=await page(b,{lab:true,persistent:true});
 r.persisted=await evaluate(recovered,`LocalRecordingLab.store.get(${JSON.stringify(r.before.id)})`);assert.equal(r.persisted.status,'recording');
 await evaluate(recovered,`(async()=>{const r=LocalRecordingLab.recorder;r.exported=await LocalRecordingLab.store.finalize(${JSON.stringify(r.before.id)},{interrupted:true});r.meta=r.exported.manifest;r.onChange();})()`);
 r.download=await download(recovered);r.manifest=r.download.meta;r.bookmark_checks=await verifyBookmarks(await reopen(b,r.download));assert.equal(r.manifest.status,'recovered');
 r.decoder=(await command('ffmpeg',['-v','error','-i',r.download.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(r.decoder.trim(),'');
 const mark=r.manifest.bookmarks.find(m=>m.label==='Handoff immediately before renderer crash');assert(mark);assert.equal(mark.source_id,r.before.bookmarks.at(-1).source_id);assert.equal(mark.recording_ms,r.before.bookmarks.at(-1).recording_ms);
 r.result='pass';
}catch(e){r.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{await writeFile(join(output,'renderer-crash.json'),JSON.stringify(r,null,2));await b.close();}
console.log(r.result);
