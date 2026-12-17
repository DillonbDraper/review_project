// Independent regression comparison. Retains the original strict bookmark gate:
// this answers whether repair changes Chrome's returned frames, including when
// the original capture has a gap larger than that gate's 150 ms tolerance.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {reopen,evaluate} from './harness.mjs';
export async function compareOriginalSeeks(browser,item){
  assert.equal(browser.kind,'chrome');
  const manifest=JSON.parse(await readFile(item.manifest,'utf8')),tabs=[];
  const result={label:item.label,result:'running',checks:[]};
  try{
    tabs.push(await reopen(browser,{video:item.original_video,manifest:item.original_manifest}));
    tabs.push(await reopen(browser,{video:item.video,manifest:item.manifest}));
    for(const mark of manifest.bookmarks.filter(b=>b.seek_status!=='unavailable')){
      const frames=[];
      for(const tab of tabs){
        await browser.activate(tab);
        frames.push(await evaluate(tab,`(async()=>{
          const v=document.getElementById('local-preview');v.scrollIntoView({block:'center'});v.pause();
          const target=${JSON.stringify(mark.seek_ms/1000)};
          const seek=at=>new Promise((yes,no)=>{
            let presented,seeked=false,callback;
            const timer=setTimeout(()=>{v.cancelVideoFrameCallback(callback);v.removeEventListener('seeked',done);no(Error('Equivalence seek timed out'));},10000);
            const done=()=>{seeked=true;finish();};
            const finish=()=>{if(presented&&seeked){clearTimeout(timer);yes(presented);}};
            v.addEventListener('seeked',done,{once:true});
            callback=v.requestVideoFrameCallback((now,meta)=>{presented={media_ms:meta.mediaTime*1000};finish();});v.currentTime=at;
          });
          // A fixed half-second preroll can equal the preceding bookmark's
          // currentTime. That is a no-op and need not present another frame.
          const away=[target-1,target+1,target-2,target+2].find(at=>at>=0&&at<v.duration&&Math.abs(v.currentTime-at)>.5);
          if(away===undefined)throw Error('No distinct preroll available');
          await seek(away);
          const presented=await seek(target);
          const canvas=document.createElement('canvas');canvas.width=v.videoWidth;canvas.height=v.videoHeight;
          const ctx=canvas.getContext('2d');ctx.drawImage(v,0,0);
          const hash=await crypto.subtle.digest('SHA-256',ctx.getImageData(0,0,canvas.width,canvas.height).data);
          return{...presented,rgba_sha256:[...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join(''),current_ms:v.currentTime*1000};
        })()`));
      }
      const check={id:mark.id,event_ms:mark.recording_ms,target_ms:mark.seek_ms,original:frames[0],repaired:frames[1]};
      result.checks.push(check);
      assert.equal(frames[1].rgba_sha256,frames[0].rgba_sha256,'Repair changed the frame returned for an unchanged bookmark');
      assert(Math.abs(frames[1].media_ms-frames[0].media_ms)<=1.001,'Repair changed a seek frame timestamp beyond its bound');
    }
    result.existing_gap_targets=result.checks.filter(c=>Math.abs(c.original.media_ms-c.target_ms)>150).map(c=>({id:c.id,target_ms:c.target_ms,original_frame_ms:c.original.media_ms,repaired_frame_ms:c.repaired.media_ms}));
    result.result='pass';
  }catch(e){result.result='fail';result.error=e.stack;}
  finally{
    for(const tab of tabs){await browser.send('Target.closeTarget',{targetId:tab.context});browser.tabs=browser.tabs.filter(t=>t!==tab);}
  }
  return result;
}
