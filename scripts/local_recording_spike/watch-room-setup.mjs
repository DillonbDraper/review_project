// Bounded fixture workaround, recorded separately: a normal iframe reload after
// an existing Hologram navigation error. Never touches an active recorder.
import {writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {SpikeBrowser} from '../lib/spike_browser.mjs';
import {setTimeout as delay} from 'node:timers/promises';
const b=await SpikeBrowser.connect('chrome'),seen=new Set(),events=[],began=Date.now();
const root=resolve(process.env.LOCAL_RECORDING_OUTPUT);let last=0;
while(Date.now()-began<120000){
 for(const t of (await b.send('Target.getTargets')).targetInfos.filter(t=>t.type==='page'&&t.title==='Local recording lab')){
  const{sessionId}=await b.send('Target.attachToTarget',{targetId:t.targetId,flatten:true});
  try{
   const d=await b.evaluate({session:sessionId},`(()=>{const w=document.getElementById('workspace')?.contentWindow;if(!w||globalThis.LocalRecordingLab?.recorder.active)return null;return{path:w.location.pathname,errors:w.__labErrors||[],connected:w.document.getElementById('chat-panel')?.dataset.connected};})()`);
   if(d&&d.errors.some(e=>e.includes('invalid action target'))&&d.connected!=='true'&&!seen.has(t.targetId)&&events.length<2){
    seen.add(t.targetId);events.push({at:new Date().toISOString(),path:d.path,errors:d.errors,action:'normal workspace iframe reload'});
    await b.evaluate({session:sessionId},"document.getElementById('workspace').contentWindow.location.reload()");console.log('Fixture recovery: normal room reload');
    await writeFile(join(root,'setup-reloads.json'),JSON.stringify(events,null,2));
   }
  }catch{}
  try{await b.send('Target.detachFromTarget',{sessionId});}catch{/* The fixture may have closed its page after finishing. */}
 }
 await delay(250);
}
b.socket.close();
