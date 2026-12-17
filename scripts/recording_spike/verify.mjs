import assert from 'node:assert/strict';
import {until} from '../lib/spike_browser.mjs';
import {segments} from './timeline.mjs';

export async function verifyBookmarks(browser,journal,marks,apiURL){
  const evaluate=(tab,code)=>browser.evaluate(tab,code),checks=[];
  // Click real viewer links, wait for presentation, then read independent time
  // codes from the decoded MP4. Checking currentTime alone would be circular.
  const {targetId}=await browser.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await browser.send('Target.attachToTarget',{targetId,flatten:true});
  const preview={context:targetId,session:sessionId,browser};browser.tabs.push(preview);
  await browser.send('Page.enable',{},sessionId);
  await browser.send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false},sessionId);
  await browser.send('Page.navigate',{url:apiURL},sessionId);
  await until(()=>evaluate(preview,"document.querySelectorAll('#bookmarks button').length>0&&document.getElementById('recording').readyState>=2"),'recording viewer ready');
  const ids=await evaluate(preview,"[...document.querySelectorAll('#bookmarks button')].map(b=>b.id)");
  const sourceSegments=segments(journal);
  for(const id of ids){
    await evaluate(preview,`(()=>{const video=document.getElementById('recording');window.__seekDone=false;
      const target=Number(document.getElementById(${JSON.stringify(id)}).dataset.recordingMs)/1000;
      let seeked=false,presented=false;
      const done=()=>{window.__seekDone=seeked&&presented;};
      video.addEventListener('seeked',()=>{seeked=true;done();},{once:true});
      const frame=(_,meta)=>{if(Math.abs(meta.mediaTime-target)<.1){window.__seekMeta=meta;presented=true;done();}else video.requestVideoFrameCallback(frame);};
      video.requestVideoFrameCallback(frame);
    })()`);
    await browser.click(preview,id);await until(()=>evaluate(preview,'window.__seekDone'),'decoded bookmark frame');
    const measured=await evaluate(preview,`(()=>{
      const video=document.getElementById('recording'),canvas=document.createElement('canvas');canvas.width=960;canvas.height=360;
      const ctx=canvas.getContext('2d');ctx.drawImage(video,0,0);const data=ctx.getImageData(0,0,960,360).data;
      const decode=(x,y,cell)=>{let value=0;for(let bit=0;bit<20;bit++){const k=((y+8)*960+x+bit*cell+Math.floor(cell/2))*4;if(data[k]+data[k+1]+data[k+2]>384)value+=2**bit;}return value;};
      let red=0;for(let y=70;y<300;y++)for(let x=50;x<600;x++){const i=(y*960+x)*4;if(data[i]>180&&data[i+1]<85&&data[i+2]<85)red++;}
      return {event_ms:Number(document.getElementById(${JSON.stringify(id)}).dataset.eventMs),target_ms:Number(document.getElementById(${JSON.stringify(id)}).dataset.recordingMs),current_ms:video.currentTime*1000,
        presented_ms:__seekMeta.mediaTime*1000,host_camera_ms:decode(640,0,10)*10,guest_camera_ms:decode(640,180,10)*10,
        source_seconds:decode(0,0,16)/30,red_pixels:red};
    })()`);
    const s=sourceSegments.findLast(s=>s.start_frame/30<=measured.presented_ms/1000);
    const expected=s.source_seconds+(s.playing?measured.presented_ms/1000-s.start_frame/30:0);
    const result={id,...measured,host_error_ms:measured.host_camera_ms-measured.presented_ms,
      guest_error_ms:measured.guest_camera_ms-measured.presented_ms,source_error_ms:(measured.source_seconds-expected)*1000};
    checks.push(result);
    assert(Math.abs(result.current_ms-result.target_ms)<50,'bookmark seeks to requested recording time');
    assert(Math.abs(result.presented_ms-result.target_ms)<70,'decoded frame lands within two output frames');
    assert(Math.abs(result.host_error_ms)<=500,`host alignment: ${JSON.stringify(result)}`);
    assert(Math.abs(result.guest_error_ms)<=500,`guest alignment: ${JSON.stringify(result)}`);
    assert(Math.abs(result.source_error_ms)<=100,`source alignment: ${JSON.stringify(result)}`);
  }
  const originalInk=checks.find(c=>c.id==='message-'+marks.find(m=>m.body.startsWith('Discussing')).id);
  const revisedInk=checks.find(c=>c.id==='message-'+marks.find(m=>m.body.startsWith('Revisiting')).id);
  assert(revisedInk.red_pixels>originalInk.red_pixels+200,'decoded revisit includes the later, wider marker; original explanation retains its earlier geometry');
  return checks;
}
