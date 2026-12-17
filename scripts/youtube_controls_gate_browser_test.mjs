// Real media gate. Never substitute mocked SDK results for these measurements.
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {writeFile} from 'node:fs/promises';
import {SpikeBrowser, until} from './lib/spike_browser.mjs';
const app = process.env.APP_URL || 'https://localhost:4441';
const browsers = [], tabs = [];
let providerProbe;
let hostContext;
const report = {date: new Date().toISOString(), result: 'fail', checks: [], measurements: [],
  scope: process.env.NATIVE_ONLY ? 'native_controls' : 'native_controls_and_five_participant_timing',
  coverage: 'Five browser tabs on one machine. Separate devices/networks, Edge and Safari remain release gates.'};
const samples = () => Promise.all(tabs.map(t => t.browser.sample(t)));
const traces = () => Promise.all(tabs.map(t => t.browser.evaluate(t, 'document.getElementById("sync-player")?.syncTrace?.()')));
const check = name => { report.checks.push(name); console.log(`PASS ${name}`); };
async function observeProvider(tab) {
  const session = await tab.browser.mediaSession(tab);
  const evaluate = async expression => {
    const result = await tab.browser.send('Runtime.evaluate', {expression, returnByValue:true}, session);
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const installed = await evaluate(`(() => {
    const video = document.querySelector('video');
    if (!video) return false;
    window.__reviewNativeEvidence = [];
    const record = event => window.__reviewNativeEvidence.push({type:event.type, trusted:event.isTrusted,
      key:event.key, target:event.target?.className?.baseVal ?? event.target?.className,
      position:video.currentTime, paused:video.paused, now:performance.now()});
    for (const name of ['keydown','keyup','mousedown','mouseup','click']) document.addEventListener(name,record,true);
    for (const name of ['seeking','seeked','play','pause','waiting','playing']) video.addEventListener(name,record);
    return true;
  })()`);
  assert.equal(installed,true,'instrument the actual YouTube frame for input/media evidence');
  const snapshot = () => evaluate('window.__reviewNativeEvidence');
  snapshot.evaluate = evaluate;
  return snapshot;
}
const key = async (tab, value, code, keyCode) => {
  await tab.browser.send('Input.dispatchKeyEvent', {type:'keyDown', key:value, code, windowsVirtualKeyCode:keyCode}, tab.session);
  await tab.browser.send('Input.dispatchKeyEvent', {type:'keyUp', key:value, code, windowsVirtualKeyCode:keyCode}, tab.session);
};
async function nativePlayPause(tab) {
  await tab.browser.activate(tab);
  const frame = await tab.browser.evaluate(tab, `(async () => {
    const f = document.querySelector('#sync-player iframe');
    f.scrollIntoView({block:'center',behavior:'instant'});
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const r=f.getBoundingClientRect();return {x:r.x,y:r.y};
  })()`);
  const button = await providerProbe.evaluate(`(() => {
    // YouTube can serve either its desktop or compact embed controls even in
    // a desktop browser. Inspect the actual native button; never guess a point.
    const b=document.querySelector('.ytp-play-button,.player-control-play-pause-icon');
    if (!b) return {missing:true, buttons:[...document.querySelectorAll('button,[role="button"]')].map(e=>({label:e.getAttribute('aria-label'),class:e.className}))};
    const r=b.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2,width:r.width,height:r.height,label:b.getAttribute('aria-label')};
  })()`);
  report.nativeLayout=button;
  assert.ok(button.width>0&&button.height>0,'native play/pause button has a visible layout box');
  report.nativeClicks ??= [];
  report.nativeClicks.push({frame,button});
  const box = {x:frame.x+button.x,y:frame.y+button.y};
  for (const type of ['mouseMoved','mousePressed','mouseReleased']) {
    await tab.browser.send('Input.dispatchMouseEvent', {type, ...box, ...(type === 'mouseMoved' ? {} : {button:'left',clickCount:1})}, tab.session);
  }
}
async function stable() {
  let since;
  await until(async () => {
    const rows = await samples();
    if (!rows.every(s=>s?.state==='playing' && !s.error && Math.abs(s.drift)<=0.5)) { since=undefined; return false; }
    since ??= Date.now();
    return Date.now()-since>=2000;
  }, 'settled playback within 0.5 seconds', 40_000);
}
async function measure(name) {
  const rows = [];
  const started = Date.now();
  while (Date.now()-started < 60_000) {
    const values = await samples();
    assert.ok(values.every(s=>s.state==='playing' && !s.error), 'all participants play throughout measurement');
    rows.push(values);
    await delay(500);
  }
  const p95 = a=>a.sort((a,b)=>a-b)[Math.ceil(a.length*0.95)-1];
  const drift=p95(rows.flatMap(r=>r.map(s=>Math.abs(s.drift))));
  const spread=p95(rows.map(r=>Math.max(...r.map(s=>s.position))-Math.min(...r.map(s=>s.position))));
  const corrections=rows.at(-1).map((s,i)=>s.corrections-rows[0][i].corrections);
  const rtt=rows[0].map((_,i)=>({min:Math.min(...rows.map(r=>r[i].rtt_ms)),max:Math.max(...rows.map(r=>r[i].rtt_ms))}));
  report.measurements.push({name, seconds:(Date.now()-started)/1000, drift_p95:drift, spread_p95:spread, corrections, rtt, rows});
  assert.ok(drift<=0.5, `p95 timeline drift ${drift}`);
  assert.ok(spread<=0.5, `p95 participant spread ${spread}`);
  assert.ok(corrections.every(n=>n<=8), 'no recurring correction loop');
  check(name);
}
try {
  const chrome=await SpikeBrowser.connect('chrome'); browsers.push(chrome);
  const firefox=await SpikeBrowser.connect('firefox'); browsers.push(firefox);
  report.browsers=browsers.map(b=>({kind:b.kind, version:b.version}));
  const {browserContextId}=await chrome.send('Target.createBrowserContext');
  hostContext=browserContextId;
  const host=await chrome.open(`${app}/dev/spikes/youtube-sync?native_controls=1&tight_sync=1`, undefined, browserContextId); tabs.push(host);
  await chrome.click(host,'sync-create');
  await until(async()=>{ const s=await chrome.sample(host); if(s?.error) throw new Error(s.error); return s?.ready && s.role==='host'; },'real YouTube player ready',45_000);
  assert.equal((await chrome.sample(host)).native_controls,true);
  const invite=await chrome.evaluate(host,'document.getElementById("sync-invite").href');
  const guest=await firefox.open(`${invite}?tight_sync=1`); tabs.push(guest);
  await firefox.click(guest,'sync-join');
  await until(async()=>(await firefox.sample(guest))?.ready,'guest player ready');
  await chrome.click(host,'sync-enable'); await chrome.click(host,'sync-play');
  await until(async()=>(await chrome.sample(host))?.state==='playing','host first frame');
  await firefox.click(guest,'sync-enable'); await stable();
  providerProbe=await observeProvider(host);
  await delay(1500);
  let before=await chrome.sample(host);
  await nativePlayPause(host);
  await until(async()=>(await samples()).every(s=>!s.playing && s.state==='paused'),'native pause shared');
  assert.equal((await chrome.sample(host)).native_commands,before.native_commands+1);
  check('native pause produces one shared command');
  before=await chrome.sample(host); await delay(1500);
  await key(host,'ArrowRight','ArrowRight',39);
  await until(async()=>{ const s=await samples(); return s[0].position >= before.position+4 && s.every(v=>!v.playing && Math.abs(v.position-s[0].position)<0.5) && s[0].native_commands===before.native_commands+1; },'paused native seek shared');
  check('native paused seek');
  before=await chrome.sample(host);
  await delay(1500); await nativePlayPause(host); await stable();
  assert.equal((await chrome.sample(host)).native_commands,before.native_commands+1);
  check('native play');
  before=await chrome.sample(host); await delay(1500);
  await key(host,'ArrowRight','ArrowRight',39);
  await stable();
  assert.ok((await chrome.sample(host)).native_commands>before.native_commands,'native playing seek published');
  check('native playing seek');
  await delay(1500);
  before=await chrome.sample(host);
  for(let i=0;i<4;i++) await key(host,'ArrowRight','ArrowRight',39);
  await stable();
  const scrubbed=await chrome.sample(host);
  assert.ok(scrubbed.native_commands>before.native_commands && scrubbed.native_commands<=before.native_commands+2,
    'repeated scrubbing publishes coalesced native intent');
  assert.ok(scrubbed.position>before.position+20,'scrubbing moves the actual position');
  check('repeated native scrubbing');
  await chrome.click(host,'sync-pause');
  await until(async()=>(await samples()).every(s=>!s.playing),'shared bar after native controls');
  await chrome.click(host,'sync-play'); await stable(); check('switch between control surfaces');
  if (!process.env.NATIVE_ONLY) {
  for(const browser of [chrome,chrome,firefox]) {
    const tab=await browser.open(`${invite}?tight_sync=1`); tabs.push(tab);
    await browser.click(tab,'sync-join');
    await until(async()=>(await browser.sample(tab))?.ready,'late player ready');
    await browser.click(tab,'sync-enable');
    await until(async()=>(await browser.sample(tab))?.state==='playing','late participant first frame before switching tabs');
  }
  await stable(); await measure('five participants, settled playback');
  await firefox.setInput(guest,'sync-lag','250');
  await until(async()=>{
    const s=await firefox.sample(guest);
    return s.injected_one_way_delay_ms===250 && s.rtt_ms>=450;
  },'a delayed snapshot round trip is observed before measurement');
  await stable(); await measure('five participants, guest with 250ms each-way delay');
  }
  assert.ok(browsers.every(b=>b.errors.length===0),'no uncaught application errors');
  report.result='pass';
} catch(error) {
  report.failure=error.stack; process.exitCode=1;
  try { report.last=await samples(); report.traces=await traces(); } catch {}
  console.error(error);
} finally {
  try { report.traces=await traces(); } catch {}
  if (providerProbe) try { report.providerEvents=await providerProbe(); } catch {}
  report.diagnostics=browsers.map(b=>({kind:b.kind, errors:b.errors, diagnostics:b.diagnostics}));
  await writeFile(process.env.REPORT_PATH || '/tmp/review-video-controls-gate.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify({result:report.result,checks:report.checks,failure:report.failure}));
  if (hostContext) try { await browsers[0].send('Target.disposeBrowserContext',{browserContextId:hostContext}); } catch {}
  for(const b of browsers) await b.close();
}
