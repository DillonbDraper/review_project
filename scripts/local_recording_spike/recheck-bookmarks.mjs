// Reopen an already exported artifact and retain per-bookmark diagnostics even
// if a later seek fails. Does not alter the recording or the original report.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,reopen,evaluate,verifyBookmarks,output} from './harness.mjs';
const input=process.env.RECHECK_INPUT_REPORT;if(!input)throw Error('Set RECHECK_INPUT_REPORT');
const original=JSON.parse(await readFile(input,'utf8'));assert(original.download);
const browser=await connect(),report={date:new Date().toISOString(),browser:browser.version,input_report:input,result:'fail',checks:[]};
report.seek_reset='Before each bookmark, seek to a different position so requestVideoFrameCallback measures a new presentation even for adjacent bookmarks with identical targets.';
try{
  const fresh=await reopen(browser,original.download);
  const ids=await evaluate(fresh,`(()=>{window.__rows=[...document.getElementById('local-bookmarks').children];
    return __rows.map(r=>r.querySelector('button').id);})()`);
  for(const id of ids){
    console.log('Seek',id);
    await evaluate(fresh,`document.getElementById('local-bookmarks').replaceChildren(__rows.find(r=>r.querySelector('button').id===${JSON.stringify(id)}))`);
    await evaluate(fresh,`(async()=>{
      const v=document.getElementById('local-preview'),target=Number(document.querySelector('#local-bookmarks button').dataset.targetMs)/1000;
      if(Math.abs(v.currentTime-target)<.15){
        const reset=target>.5?target-.5:target+.5;
        await new Promise(resolve=>{v.addEventListener('seeked',resolve,{once:true});v.currentTime=reset;});
      }
    })()`);
    try{report.checks.push(...await verifyBookmarks(fresh));}
    catch(error){
      report.failed_bookmark=id;report.media_state=await evaluate(fresh,`(()=>{const v=document.getElementById('local-preview');return {
        time:v.currentTime,duration:v.duration,paused:v.paused,ended:v.ended,seeking:v.seeking,ready:v.readyState,
        error:v.error?.message,seekDone:window.__seekDone,frame:window.__seekMeta,quality:v.getVideoPlaybackQuality()};})()`);
      throw error;
    }
  }
  for(const c of report.checks){
    assert(Math.abs(c.encoded_recording_ms-c.event_ms)<150,'Recorded frame missed its event');
    const b=original.manifest.bookmarks.find(b=>'local-bookmark-'+b.id===c.id);
    assert(Math.abs(c.source_seconds-b.source_seconds)<.5,'Recorded source is stale');
  }
  report.result='pass';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(output,process.env.RECHECK_OUTPUT_NAME||'bookmark-recheck.json'),JSON.stringify(report,null,2));await browser.close();}
console.log('Bookmark recheck:',report.result);
