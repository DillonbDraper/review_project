// Rerender/remeasure retained synthetic inputs without replaying the live room.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {cpus,totalmem,availableParallelism} from 'node:os';
import {SpikeBrowser,until} from '../lib/spike_browser.mjs';
import {installRecordingFixture} from './browser_fixture.mjs';
import {compose,verifyAudio} from './compose.mjs';
import {verifyBookmarks} from './verify.mjs';
import {bookmarks} from './timeline.mjs';

const root=resolve(process.env.RECORDING_OUTPUT||'tmp/recording-spike/run-20261128');
const read=name=>readFile(join(root,name+'.json'),'utf8').then(JSON.parse);
const [fixture,journal,media,report]=await Promise.all(['fixture','journal','media','report'].map(read));
report.hardware={cpu:cpus()[0]?.model,available_parallelism:availableParallelism(),system_memory_bytes:totalmem(),node:process.version};
process.env.CHROME_DEBUG_URL||='http://127.0.0.1:9246';
const browser=await SpikeBrowser.connect('chrome');
try{
  const marks=bookmarks(journal);
  if(!process.argv.includes('--verify-only')){
    const {targetId}=await browser.send('Target.createTarget',{url:fixture.api});
    const {sessionId}=await browser.send('Target.attachToTarget',{targetId,flatten:true});
    const tab={context:targetId,session:sessionId,browser};browser.tabs.push(tab);
    await until(()=>browser.evaluate(tab,"document.readyState==='complete'"),'render context');
    await browser.evaluate(tab,`(${installRecordingFixture.toString()})()`);
    report.composition=await compose(root,journal,media,model=>browser.evaluate(tab,`__recordingFixture.renderOverlay(${JSON.stringify(model)})`));
    report.audio_checks=await verifyAudio(root,marks);
    assert(report.audio_checks[0].source_220hz>.005);
    assert(report.audio_checks[1].source_220hz<.001);
    assert(report.audio_checks.every(a=>a.host_440hz>.002&&a.guest_660hz>.002));
  }
  report.bookmark_checks=await verifyBookmarks(browser,journal,marks,fixture.api);
  if(!process.argv.includes('--verify-only')){report.result='pass';delete report.error;}
  console.log(JSON.stringify(report.bookmark_checks,null,2));
}catch(error){report.result='fail';report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(root,'report.json'),JSON.stringify(report,null,2));await browser.close();}
