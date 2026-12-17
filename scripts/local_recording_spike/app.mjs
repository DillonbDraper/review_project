import {LocalStore} from './storage.mjs';
import {LiveRecorder,observeRoom,candidates} from './recorder.mjs';
import {bookmarkTarget} from './bookmarks.mjs';
import {displayAdapter} from './source-adapters.mjs';
import {workspaceCapture} from './workspace-capture.mjs';
import {workspaceSwitchingSource} from './switching-source.mjs';
import {windowCapture} from './window-capture.mjs';
import {recordingQuality} from './recording-quality.mjs';
import {loopbackInput} from './loopback-input.mjs';
const $=id=>document.getElementById(id),store=await new LocalStore().open();
let currentURL,previewManifest;
const recorder=new LiveRecorder({frame:$('workspace'),canvas:$('recording-canvas'),store,onChange:update});
globalThis.LocalRecordingLab={store,recorder};
const loopback=loopbackInput(navigator.mediaDevices,globalThis.__labNativeGUM||navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices));
addEventListener('pagehide',()=>loopback.close());
function attach(){
  if(recorder.active)recorder.stop('workspace-navigated');
  const win=$('workspace').contentWindow;
  win.__localObserved||=observeRoom(win,(type,payload)=>recorder.event(type,payload));recorder.observed=win.__localObserved;
}
$('workspace').addEventListener('load',attach);
if($('workspace').contentDocument?.readyState==='complete')attach();
const formats=candidates.map(mime=>({mime,supported:MediaRecorder.isTypeSupported(mime)}));
LocalRecordingLab.formats=formats;
for(const {mime,supported} of formats){const option=document.createElement('option');option.value=mime;option.textContent=mime+(supported?'':' · unavailable');option.disabled=!supported;$('recording-format').append(option);}
$('recording-format').value=formats.find(f=>f.supported)?.mime||'';
function update(){
  const m=recorder.meta,active=recorder.active;
  $('record-local').disabled=active||recorder.starting;$('stop-local').disabled=!active;
  $('save-local').disabled=!recorder.exported;$('save-bookmarks').disabled=!recorder.exported;$('preview-current').disabled=!recorder.exported;
  $('record-status').textContent=active?'Recording · saving chunks locally'+(document.hidden?' · background capture active':''):m?`${m.status} · ${m.chunks} saved chunks`:'Ready. Share a local video in the workspace, then record.';
  $('record-error').textContent=recorder.error||'';
  $('record-metrics').replaceChildren();
  if(m)for(const [label,value] of [['Saved',(m.bytes/1e6).toFixed(2)+' MB'],['Elapsed',((active?recorder.elapsed():m.duration_ms||0)/1000).toFixed(1)+' s'],['Largest pending write',(m.stats.pending_peak_bytes/1e6).toFixed(2)+' MB'],['Bookmarks',m.bookmarks.length]]){
    const div=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value;div.append(dt,dd);$('record-metrics').append(div);
  }
}
const act=fn=>async()=>{try{await fn();update();}catch(error){$('record-error').textContent=error.message;}};
const controlledURL=new URL('/__local_recording/controlled-media.html',location.href);controlledURL.hostname='127.0.0.1';
$('controlled-source').src=controlledURL.href;
LocalRecordingLab.controlled=(command,value)=>$('controlled-source').contentWindow.postMessage({command,value},controlledURL.origin);
addEventListener('message',e=>{if(e.origin===controlledURL.origin&&e.source===$('controlled-source').contentWindow&&e.data?.controlled)LocalRecordingLab.controlledState=e.data;});
$('play-controlled').addEventListener('click',()=>LocalRecordingLab.controlled('play'));
$('refresh-loopback').addEventListener('click',act(async()=>{
  const options=await loopback.list();$('loopback-input').replaceChildren();
    const empty=document.createElement('option');empty.value='';empty.textContent='Choose an OS playback loopback input';$('loopback-input').append(empty);
    for(const d of options.filter(d=>d.kind==='audioinput')){const option=document.createElement('option');option.value=d.deviceId;option.textContent=d.label||d.deviceId;$('loopback-input').append(option);}
}));
$('capture-window').addEventListener('click',act(async()=>{
  if(recorder.active)throw Error('Stop recording before choosing capture');
  const deviceId=$('loopback-input').value;if(!deviceId)throw Error('Choose an OS playback loopback input first');
  recorder.sourceOverride?.close();recorder.sourceOverride=null;
  let display;
  try{display=await windowCapture($('workspace'),{frameRate:recorder.researchOptions?.captureFps??recordingQuality(recorder.researchOptions).fps,probeFixtureBarcode:recorder.researchOptions?.deliveryProbe===true,detectChanges:recorder.researchOptions?.frameDriven===true,layout:recorder.researchOptions?.captureLayout??'compact',onProgress:stage=>LocalRecordingLab.captureProgress=stage,onEnded:()=>recorder.stop('capture-ended'),audioProvider:()=>loopback.take(deviceId)});}
  finally{loopback.close();}
  recorder.sourceOverride=workspaceSwitchingSource($('workspace'),{display,displayAll:recorder.researchOptions?.nativeAllSources===true});recorder.sourceOverride.stream=display.stream;recorder.sourceOverride.settings=display.settings;
  LocalRecordingLab.windowCapture=display;LocalRecordingLab.captureSettings=display.settings;
}));
$('capture-workspace').addEventListener('click',act(async()=>{
  if(recorder.active)throw Error('Stop recording before choosing another source');
  recorder.sourceOverride?.close();recorder.sourceOverride=null;
  const display=await workspaceCapture($('workspace'),{frameRate:recordingQuality(recorder.researchOptions).fps,onEnded:()=>recorder.stop('capture-ended')});
  recorder.sourceOverride=workspaceSwitchingSource($('workspace'),{display});
  recorder.sourceOverride.stream=display.stream;recorder.sourceOverride.settings=display.settings;
  LocalRecordingLab.captureSettings=display.settings;
}));
$('capture-controlled').addEventListener('click',act(async()=>{
  if(recorder.active)throw Error('Stop recording before choosing another source');
  recorder.sourceOverride?.close();
  const region=$('controlled-region'),priorStyle=region.getAttribute('style');
  region.style.cssText='position:fixed;top:16px;right:16px;width:640px;height:360px;z-index:1000;background:black';
  try{
    recorder.sourceOverride=await displayAdapter(region,{onEnded:()=>recorder.stop('capture-ended')});
    const close=recorder.sourceOverride.close;
    recorder.sourceOverride.close=()=>{close();region.setAttribute('style',priorStyle);};
  }catch(error){region.setAttribute('style',priorStyle);throw error;}
  LocalRecordingLab.captureSettings=recorder.sourceOverride.settings;
}));
$('end-controlled').addEventListener('click',()=>{
  recorder.sourceOverride?.stream.getVideoTracks()[0].stop();
  if(recorder.active)recorder.stop('capture-ended');else{recorder.sourceOverride?.close();recorder.sourceOverride=null;}
});
$('test-host').addEventListener('click',act(async()=>{
  if(recorder.active)throw Error('Stop recording before changing the workspace');
  const fixture=await fetch('/__local_recording/fixture.json').then(r=>r.json());$('workspace').src='/users/log-in/'+fixture.login_token;
}));
$('record-local').addEventListener('click',act(async()=>{
  if(recorder.starting)return;recorder.starting=true;recorder.exported=null;recorder.error=null;update();
  try{await recorder.start({mime:$('recording-format').value});}finally{recorder.starting=false;update();}
}));
$('stop-local').addEventListener('click',act(()=>recorder.stop()));
function download(file,name){const url=URL.createObjectURL(file),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}
$('save-local').addEventListener('click',()=>download(recorder.exported.file,recorder.exported.manifest.export.name));
$('save-bookmarks').addEventListener('click',()=>download(new Blob([JSON.stringify(recorder.exported.manifest,null,2)],{type:'application/json'}),`review-${recorder.meta.id}.json`));
function open(file,manifest){
  if(file.size!==manifest.export.bytes)throw Error('The video size does not match these bookmarks');
  if(currentURL)URL.revokeObjectURL(currentURL);currentURL=URL.createObjectURL(file);
  $('local-preview').src=currentURL;previewManifest=manifest;LocalRecordingLab.previewManifest=manifest;
  $('preview-status').textContent=`${manifest.status} · ${(manifest.duration_ms/1000).toFixed(1)} s · ${manifest.mime}`;
  $('local-bookmarks').replaceChildren();
  for(const mark of manifest.bookmarks){
    const li=document.createElement('li'),span=document.createElement('span'),button=document.createElement('button');
    span.textContent=mark.label;button.id='local-bookmark-'+mark.id;
    const target=bookmarkTarget(mark,manifest);
    button.dataset.recordingMs=mark.recording_ms;
    if(target!==null)button.dataset.targetMs=target;
    button.disabled=target===null;
    button.textContent=`${(mark.recording_ms/1000).toFixed(2)} s · ${mark.kind.replaceAll('_',' ')}`;
    if(target===null){span.textContent+=' · Recording position unavailable';button.title=mark.seek_unavailable_reason==='media_not_recovered'?'This bookmark was saved, but its media was not recovered.':'This bookmark has no available recording target.';}
    else if(mark.seek_status==='clamped_to_end')button.title='Opens the final available frame; the original event timestamp is preserved.';
    button.addEventListener('click',()=>{if(target===null)return;LocalRecordingLab.lastSeekStarted=performance.now();const video=$('local-preview');video.pause();video.currentTime=Math.min(target/1000,Math.max(0,video.duration-.0001));});
    li.append(span,button);$('local-bookmarks').append(li);
  }
}
LocalRecordingLab.open=open;
$('preview-current').addEventListener('click',act(()=>open(recorder.exported.file,recorder.exported.manifest)));
$('open-recording').addEventListener('change',act(async()=>{
  const files=[...$('open-recording').files],json=files.find(f=>f.name.endsWith('.json')),video=files.find(f=>/\.(mp4|webm)$/.test(f.name));
  if(!json||!video)throw Error('Select both the video and its JSON bookmarks');open(video,JSON.parse(await json.text()));
}));
async function refresh(){
  $('saved-recordings').replaceChildren();for(const m of (await store.list()).reverse()){
    const option=document.createElement('option');option.value=m.id;option.textContent=`${m.started_at} · ${m.status} · ${(m.bytes/1e6).toFixed(1)} MB`;$('saved-recordings').append(option);
  }
}
$('refresh-local').addEventListener('click',act(refresh));
$('recover-local').addEventListener('click',act(async()=>{
  const id=$('saved-recordings').value,m=await store.get(id);
  if(recorder.active&&recorder.meta.id===id)throw Error('Stop the active recording before opening it');
  recorder.exported=await store.finalize(id,{interrupted:m.status!=='complete'});recorder.meta=recorder.exported.manifest;
  open(recorder.exported.file,recorder.exported.manifest);await refresh();
}));
await refresh();update();
