// Read-only companion to a running long source-harness capture.
import {SpikeBrowser} from '../lib/spike_browser.mjs';
import {writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
const b=await SpikeBrowser.connect('chrome'),root=resolve(process.env.LOCAL_RECORDING_OUTPUT),samples=[];
const deadline=Date.now()+35*60*1000;let session,wasActive=false;
try{
 while(Date.now()<deadline){
  if(!session){const t=(await b.send('Target.getTargets')).targetInfos.find(t=>t.title==='Local recording lab');if(t)session=(await b.send('Target.attachToTarget',{targetId:t.targetId,flatten:true})).sessionId;}
  if(session){
   const sample=await b.evaluate({session},`(()=>{const r=globalThis.LocalRecordingLab?.recorder;if(!r?.active)return null;return{at:r.elapsed(),frames:r.meta.stats.frames,refs:r.meta.source_samples.length,pending:r.pending,heap:performance.memory?.usedJSHeapSize,source_frame:r.lastSource?.frame_index,source_kind:r.meta.source_kind,tiles:document.getElementById('workspace').contentDocument.querySelectorAll('.conference-tile[data-video=true]').length};})()`);
   if(sample){wasActive=true;sample.dom=await b.send('Memory.getDOMCounters',{},session);samples.push(sample);await writeFile(join(root,'soak-memory.json'),JSON.stringify(samples,null,2));console.log(Math.round(sample.at/1000)+'s',sample.refs+' refs',Math.round(sample.heap/1e6)+' MB JS',sample.dom.documents+' documents');}
   else if(wasActive)break;
  }
  await delay(30000);
 }
}catch(e){await writeFile(join(root,'soak-memory-error.json'),JSON.stringify({error:e.stack}));}
finally{b.socket.close();}
