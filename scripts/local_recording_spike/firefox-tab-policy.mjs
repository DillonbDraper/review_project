// Qualify what happens when the selected native capture window changes tabs.
import assert from 'node:assert/strict';
import {mkdir,copyFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {command} from '../recording_spike/compose.mjs';
import {selectOwnedEmbed,restoreOwned} from './source-controls.mjs';
import {connect,createRoom,devices,start,stop,download,reopen,verifyBookmarks,cleanup,evaluate,until,delay,clickRoom,output,app} from './harness.mjs';
const root=resolve('tmp/local-recording-spike/firefox-modest-20261130/firefox-server');
await mkdir(output,{recursive:true});await copyFile(join(root,'fixture.mp4'),join(output,'fixture.mp4'));
const b=await connect(),r={date:new Date().toISOString(),result:'running',scope:'Native capture of one Firefox window; same-window tab change must either retain the selected source or export an unavailable panel, never another tab'};
let host,distraction;
const state=()=>evaluate(host,'({hidden:document.hidden,active:LocalRecordingLab.recorder.active,unavailable:LocalRecordingLab.recorder.lastSource?.capture_unavailable,frames:LocalRecordingLab.recorder.meta.stats.frames,at:LocalRecordingLab.recorder.elapsed()})');
try{
 ({host}=await createRoom(b));await devices(host,[]);
 await b.send('permissions.setPermission',{descriptor:{name:'microphone'},state:'granted',origin:app,userContext:host.browserContextId});
 await b.click(host,'refresh-loopback');await until(()=>evaluate(host,"[...document.getElementById('loopback-input').options].some(o=>o.textContent.includes('Recording_Research_Loopback'))"),'loopback');
 await evaluate(host,"document.getElementById('loopback-input').value=[...document.getElementById('loopback-input').options].find(o=>o.textContent.includes('Recording_Research_Loopback')).value");
 await b.click(host,'capture-window');console.log('Waiting for native Firefox picker');
 await until(()=>evaluate(host,'!!LocalRecordingLab.recorder.sourceOverride'),'native capture selection',240000);
 await until(()=>evaluate(host,'(async()=>!!(await LocalRecordingLab.windowCapture.snapshot()).image)()'),'calibration');
 // A local/replay source uses direct adapters even with native capture present.
 // Use the owned cross-origin embed to exercise the actual window fallback.
 await selectOwnedEmbed(host,'a',app);await start(host,[]);await delay(3000);
 r.before=await state();assert(!r.before.unavailable);await evaluate(host,"LocalRecordingLab.recorder.bookmark('probe','Before tab change')");
 distraction=(await b.send('browsingContext.create',{type:'tab',userContext:host.browserContextId})).context;
 await b.send('browsingContext.navigate',{context:distraction,url:'data:text/html,<title>Owned unrelated tab</title><body style="background:rgb(20,230,80)">UNRELATED TAB MUST NOT ENTER RECORDING</body>',wait:'complete'});
 await b.activate({context:distraction,browser:b});await delay(2500);r.other_tab=await state();assert(r.other_tab.hidden&&r.other_tab.active);
 r.policy=r.other_tab.unavailable?'dedicated capture window required; same-window replacement shows unavailable':'browser retained the originally selected source';
 await evaluate(host,"LocalRecordingLab.recorder.bookmark('probe','During other tab')");
 r.other_tab_end=await state();await b.activate(host);await until(()=>evaluate(host,'!LocalRecordingLab.recorder.lastSource?.capture_unavailable'),'source restored');await delay(1500);
 r.restored=await state();assert(r.restored.active&&!r.restored.hidden&&!r.restored.unavailable);await evaluate(host,"LocalRecordingLab.recorder.bookmark('probe','After tab restoration')");
 r.manifest=await stop(host);r.download=await download(host);r.bookmark_checks=await verifyBookmarks(await reopen(b,r.download));
 r.source_checks=r.bookmark_checks.map(c=>{const mark=r.manifest.bookmarks.find(m=>'local-bookmark-'+m.id===c.id);return{label:mark.label,expected_seconds:mark.source_seconds,saved_seconds:c.source_seconds,error_seconds:c.source_seconds-mark.source_seconds};});
 if(!r.other_tab.unavailable)assert(r.source_checks.every(c=>Math.abs(c.error_seconds)<.5),'Original source did not advance during the other tab');
 if(r.other_tab.unavailable){
  const raw=(await command('ffmpeg',['-v','error','-ss',String(r.other_tab.at/1000),'-i',r.download.video,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{binary:true})).stdout;
  assert.equal(raw.length,1280*720*3);
  let unrelated=0,samples=0;for(let y=40;y<480;y+=20)for(let x=20;x<930;x+=20){const k=(y*1280+x)*3;samples++;if(Math.abs(raw[k]-20)<45&&Math.abs(raw[k+1]-230)<45&&Math.abs(raw[k+2]-80)<45)unrelated++;}
  r.exported_other_tab={samples,unrelated_green_pixels:unrelated};assert.equal(unrelated,0,'The unrelated tab entered the saved source region');
 }
 r.result='pass';
}catch(e){r.result='fail';r.error=e.stack;console.error(e.stack);process.exitCode=1;if(host)try{if(await evaluate(host,'LocalRecordingLab.recorder.active')){r.manifest=await evaluate(host,"LocalRecordingLab.recorder.stop('test-error')");r.download=await download(host);}}catch(e){r.preservation_error=e.stack;}}
finally{await writeFile(join(output,'firefox-tab-policy.json'),JSON.stringify(r,null,2));if(distraction)await b.send('browsingContext.close',{context:distraction}).catch(()=>{});if(host)await restoreOwned(host).catch(()=>{});await cleanup(b,host,[]);}
console.log(r.result,r.policy||'');
