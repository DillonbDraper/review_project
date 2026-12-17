// No capture-permission automation flags. A companion restricted XTest script
// interacts with the native picker on the spike's private display only.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,page,evaluate,until,delay,download,reopen,verifyBookmarks,output} from './harness.mjs';
const single=process.env.MANUAL_PICKER_CASE;
const b=await connect(),r={date:new Date().toISOString(),browser:b.version,result:'running',checks:[]};
const save=()=>writeFile(join(output,'manual-picker.json'),JSON.stringify(r,null,2));
try{
 const t=await page(b,{lab:true,persistent:true});const{windowId}=await b.send('Browser.getWindowForTarget',{targetId:t.context});
 await b.send('Browser.setWindowBounds',{windowId,bounds:{width:1600,height:1200}});await b.activate(t);
 r.activation=await evaluate(t,'({active:navigator.userActivation.isActive,ever:navigator.userActivation.hasBeenActive})');
 if(single!=='allow'){
 await b.click(t,'capture-controlled');r.step='cancel native picker';await save();console.log('NATIVE PICKER: cancel');
 await until(()=>evaluate(t,"!!document.getElementById('record-error').textContent"),'native picker cancelled',120000);
 r.cancellation=await evaluate(t,"document.getElementById('record-error').textContent");assert.equal(await evaluate(t,'!!LocalRecordingLab.recorder.sourceOverride'),false);r.checks.push('native cancellation leaves no recording/capture');
 }
 await evaluate(t,"document.getElementById('record-error').textContent=''");await b.click(t,'play-controlled');
 await b.click(t,'capture-controlled');r.step='select current tab with audio in native picker';await save();console.log('NATIVE PICKER: select this tab + audio');
 await until(()=>evaluate(t,'!!LocalRecordingLab.recorder.sourceOverride'),'native tab selected',120000);
 r.capture=await evaluate(t,"({settings:LocalRecordingLab.recorder.sourceOverride.settings,audio:LocalRecordingLab.recorder.sourceOverride.audioTracks.map(t=>t.getSettings())})");assert.equal(r.capture.audio.length,1);
 await b.click(t,'record-local');await until(()=>evaluate(t,'LocalRecordingLab.recorder.active'),'record starts');await delay(1800);
 await evaluate(t,"LocalRecordingLab.recorder.bookmark('probe','Native picker capture')");await delay(1600);
 if(process.env.MANUAL_PICKER_NATIVE_STOP==='1'){r.step='stop sharing from Chrome UI';await save();console.log('NATIVE SHARING: stop from Chrome UI');}else await b.click(t,'end-controlled');
 await until(()=>evaluate(t,'!!LocalRecordingLab.recorder.exported'),'finalized',120000);
 r.stop_reason=await evaluate(t,'LocalRecordingLab.recorder.meta.stop_reason');
 const saved=await download(t);r.video=saved.video;r.manifest=saved.manifest;r.bookmarks=await verifyBookmarks(await reopen(b,saved));r.result='pass';r.step='done';
}catch(e){r.result='fail';r.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{await save();await b.close();}
