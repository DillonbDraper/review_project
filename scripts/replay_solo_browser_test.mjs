// Real native worker/renderer: solo playback, replacement, and long-replay memory.
// REPLAY_BROWSER=firefox FIREFOX_DEBUG_URL=ws://127.0.0.1:9448/session
// Chrome/Edge use their own CDP endpoint through CHROME_DEBUG_URL.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {SpikeBrowser,until} from './lib/spike_browser.mjs';
import {selectSourceFile} from './lib/source_picker.mjs';
const app=process.env.APP_URL||'http://localhost:4127';
assert.ok(['localhost','127.0.0.1'].includes(new URL(app).hostname));
const kind=process.env.REPLAY_BROWSER||'chrome',browser=await SpikeBrowser.connect(kind);
const report={date:new Date().toISOString(),browser:browser.version,kind,result:'fail',preparations:[]};
const sample=tab=>browser.evaluate(tab,`({...ReviewPlaybackNative.read(),paths:document.querySelectorAll('#slippi-scene path[d]').length,heap:performance.memory?.usedJSHeapSize,status:document.getElementById('switch-video-form')?.textContent})`);
async function choose(tab,name){
 const path=name.startsWith('/')?name:`/tmp/review-solo-${name}.slp`;
 if(!name.startsWith('/'))await writeFile(path,gunzipSync(await readFile(`test/fixtures/slippi/${name}.slp.gz`)));
 await selectSourceFile(tab,path);
}
try{
 const context=kind==='firefox'?undefined:(await browser.send('Target.createBrowserContext')).browserContextId;
 const tab=await browser.open(app + "/watch",'ReviewProjectWeb.Hologram.WatchPage',context);
 await until(()=>browser.evaluate(tab,"document.getElementById('room-panel')?.dataset.ready==='true'"),'workspace');
 for(const name of ['synthetic-rollback-characters','doubles','FodPlatforms',...(process.env.LONG_REPLAY==='1'?['/tmp/review-replay-long.slp','doubles','/tmp/review-replay-long.slp','doubles']:[])]){
  const old=(await sample(tab)).video_id,at=performance.now();await choose(tab,name);
  await until(async()=>{const s=await sample(tab);if(s.error)throw Error(s.error);return s.ready&&s.video_id!==old&&s.paths>0;},'prepared local replay',35000);
  if(kind!=='firefox')await browser.send('HeapProfiler.collectGarbage',{},tab.session);
  const current=await sample(tab);report.preparations.push({name,elapsedMs:performance.now()-at,...current});
  assert.equal(current.position,0);assert.equal(current.state,2);
  assert.ok(await browser.evaluate(tab,"document.querySelector('#video-time') && !document.getElementById('video-seek').disabled"));
  assert.equal(await browser.evaluate(tab,"!!document.getElementById('video-volume')||!!document.getElementById('video-enable')"),false);
 }
 assert.equal(await browser.evaluate(tab,"performance.getEntriesByType('resource').some(r=>/\\/rooms\\/.*replay/.test(r.name))"),false);
 const selected=(await sample(tab)).video_id;await choose(tab,'incomplete');
 await until(()=>browser.evaluate(tab,"document.getElementById('switch-video-form').textContent.includes('complete')"),'invalid feedback');
 assert.equal((await sample(tab)).video_id,selected);await browser.evaluate(tab,"document.querySelector('#switch-video-dialog .dialog-close').click()");
 await browser.click(tab,'video-play-pause');await until(async()=>(await sample(tab)).state===1,'solo playback');
 await browser.click(tab,'video-play-pause');await until(async()=>(await sample(tab)).state===2,'solo pause');
 assert.deepEqual(browser.errors,[]);report.result='pass';
}catch(error){report.error=error.stack;report.errors=browser.errors;throw error;}
finally{await writeFile(process.env.REPLAY_REPORT||`/tmp/replays-solo-${kind}-report.json`,JSON.stringify(report,null,2));await browser.close();}
