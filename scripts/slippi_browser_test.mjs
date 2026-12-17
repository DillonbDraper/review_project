// Real room UI and native renderer, with public Project Slippi fixtures.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {setTimeout as delay} from 'node:timers/promises';
import {SpikeBrowser,until} from './lib/spike_browser.mjs';
const app=process.env.APP_URL||'http://localhost:4123';
const chrome=await SpikeBrowser.connect('chrome');
const report={date:new Date().toISOString(),browser:chrome.version,result:'fail',checks:[],samples:[]};
const check=label=>{report.checks.push(label);console.log('PASS',label);};
const sample=t=>chrome.evaluate(t,`(()=>{const p=ReviewPlaybackNative.read(),panel=document.getElementById('video-panel');return {...p,controller:panel.dataset.controller==='true',frame:Number(document.querySelector('.slippi-player')?.dataset.frame),paths:document.querySelectorAll('#slippi-scene path[d]').length,status:document.getElementById('replay-status')?.textContent};})()`);
const connected=(t,n)=>until(()=>chrome.evaluate(t,`document.querySelectorAll('#room-participants .participant-chip[data-connected=true]').length===${n}`),'room participants');
async function seek(t,value){
 await until(()=>chrome.evaluate(t,"!document.getElementById('video-seek').disabled"),'seek control enabled');
 await chrome.evaluate(t,`(()=>{const e=document.getElementById('video-seek');e.value=${value};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await delay(50);
 await chrome.evaluate(t,`(()=>{const e=document.getElementById('video-seek');e.value=${value};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
}

async function choose(t,name){
 await chrome.click(t,'upload-replay');
 await until(()=>chrome.evaluate(t,"document.getElementById('replay-dialog').open"),'replay dialog');
 await chrome.evaluate(t,`(()=>{const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){this.id='spike-replay-file';document.getElementById(this.id)?.remove();document.body.append(this);HTMLInputElement.prototype.click=original;}else original.call(this);};})()`);
 await chrome.click(t,'choose-replay');
 const {root}=await chrome.send('DOM.getDocument',{},t.session);
 const {nodeId}=await chrome.send('DOM.querySelector',{nodeId:root.nodeId,selector:'#spike-replay-file'},t.session);
 const path=`/tmp/review-slippi-${name}.slp`;
 await writeFile(path,gunzipSync(await readFile(`test/fixtures/slippi/${name}.slp.gz`)));
 await chrome.send('DOM.setFileInputFiles',{nodeId,files:[path]},t.session);
}
try {
 const {browserContextId}=await chrome.send('Target.createBrowserContext');
 const host=await chrome.open(app,'ReviewProjectWeb.Hologram.WatchPage',browserContextId);
 const fixture=JSON.parse(await readFile('/tmp/review-slippi-fixture.json','utf8'));
 await chrome.send('Page.navigate',{url:app+'/users/log-in/'+fixture.login_token},host.session);
 await until(()=>chrome.evaluate(host,"document.querySelector('#confirmation_form button,#login_form button')&&globalThis.liveSocket?.isConnected()"),'login');
 await chrome.evaluate(host,"document.querySelector('#confirmation_form button,#login_form button').id='spike-login'");
 await chrome.click(host,'spike-login');
 await until(()=>chrome.evaluate(host,"document.getElementById('account-email')&&document.getElementById('room-panel')?.dataset.ready==='true'"),'workspace');
 await chrome.click(host,'open-create-room');await chrome.setInput(host,'room-title','Slippi integration spike');await chrome.setInput(host,'host-name','Replay host');await chrome.click(host,'create-room-submit');
 await until(()=>chrome.evaluate(host,"document.getElementById('invitation-dialog')?.open"),'invitation');
 const invitation=await chrome.evaluate(host,"document.getElementById('invitation-link').value");await chrome.click(host,'close-invitation');
 const roomURL=invitation.split('#')[0];
 const {browserContextId:guestContext}=await chrome.send('Target.createBrowserContext');
 const guest=await chrome.open(invitation,'ReviewProjectWeb.Hologram.RoomPage',guestContext);
 await until(()=>chrome.evaluate(guest,"document.getElementById('join-room-dialog')?.open"),'guest form');
 await chrome.setInput(guest,'guest-name','Replay guest');await chrome.click(guest,'join-room-submit');
 await connected(host,2);await connected(guest,2);
 assert.equal(await chrome.evaluate(guest,"document.getElementById('upload-replay').disabled"),true);
 check('separate replay path and follower authority');
 await choose(host,'doubles');
 await until(async()=>{const s=await sample(host);if(s.error)throw Error(s.error);return s.ready&&s.paths>0;},'host rendered replay',60_000);
 await until(async()=>{const s=await sample(guest);return s.ready&&s.paths>0;},'guest rendered replay',60_000);
 assert.equal(await chrome.evaluate(host,"document.getElementById('video-volume')===null"),true);
 const selected=await sample(host);assert.equal(selected.state,2);assert.equal(selected.position,0);
 check('doubles upload, paused publication, SVG character rendering and silent controls');
 await chrome.click(guest,'video-enable');await chrome.click(host,'video-play-pause');
 await until(async()=>{const values=await Promise.all([host,guest].map(sample));return values.every(s=>s.state===1&&s.position>1);},'shared play');
 for(let i=0;i<20;i++) {report.samples.push(await Promise.all([host,guest].map(sample)));await delay(250);}
 const spread=report.samples.map(values=>Math.abs(values[0].position-values[1].position)).sort((a,b)=>a-b);
 report.p95Spread=spread[Math.ceil(spread.length*.95)-1];assert.ok(report.p95Spread<=.5);
 check('shared playback with p95 participant spread at most 0.5 seconds');
 await chrome.click(host,'video-play-pause');await until(async()=>(await Promise.all([host,guest].map(sample))).every(s=>s.state===2),'shared pause');
 await seek(host,30);await until(async()=>(await Promise.all([host,guest].map(sample))).every(s=>Math.abs(s.position-30)<.2),'paused seek');
 assert.ok(Math.abs((await sample(guest)).frame-1800)<=1);check('shared pause and paused frame-aligned seek');
 await chrome.send('Page.reload',{},guest.session);
 await until(()=>chrome.evaluate(guest,"document.getElementById('room-panel')?.dataset.ready==='true'"),'guest reload');
 await until(async()=>{const s=await sample(guest);return s.ready&&s.paths>0;},'reloaded replay');
 if(await chrome.evaluate(guest,"!!document.getElementById('video-enable')"))await chrome.click(guest,'video-enable');
 await until(async()=>Math.abs((await sample(guest)).position-30)<.2,'rejoin seek');check('guest reload fetches replay and recovers paused position');
 await choose(host,'incomplete');await until(()=>chrome.evaluate(host,"document.getElementById('replay-status').textContent.includes('complete')||document.getElementById('replay-status').textContent.includes('Unexpected')"),'invalid replay feedback');
 assert.equal((await sample(host)).video_id,selected.video_id);await chrome.click(host,'close-replay');check('incomplete selection preserves previous replay');
 await choose(host,'FodPlatforms');await until(async()=>{const s=await sample(host);return s.ready&&s.video_id!==selected.video_id&&s.paths>0;},'Fountain replacement',60_000);
 await until(async()=>{const s=await sample(guest);return s.ready&&s.video_id!==selected.video_id&&s.paths>0;},'guest Fountain',60_000);
 await seek(host,18);await until(async()=>(await Promise.all([host,guest].map(sample))).every(s=>Math.abs(s.position-18)<.2),'Fountain seek');check('Fountain platform replay renders on both participants');
 await chrome.send('Target.closeTarget',{targetId:host.context});
 await until(async()=>(await sample(guest)).controller,'guest handoff',20_000);
 await chrome.click(guest,'video-play-pause');await until(async()=>(await sample(guest)).state===1,'guest controls retained server replay');check('replay survives uploader departure and guest handoff');
 await seek(guest,(await sample(guest)).duration-.1);await until(async()=>(await sample(guest)).state===0,'end of replay');
 await until(()=>chrome.evaluate(guest,"!document.getElementById('video-panel').hasAttribute('data-playing')"),'shared end');
 await chrome.click(guest,'video-play-pause');await until(async()=>{const s=await sample(guest);return s.state===1&&s.position<3;},'replay from zero');check('end stops and Replay restarts from zero');
 await chrome.send('Page.captureScreenshot',{format:'png'},guest.session).then(async r=>writeFile('/tmp/slippi-spike.png',Buffer.from(r.data,'base64')));
 report.errors=chrome.errors;assert.deepEqual(chrome.errors,[]);report.result='pass';
} catch(error) {report.last=await Promise.all(chrome.tabs.map(async t=>{try{return await sample(t);}catch{return null;}}));report.error=error.stack;report.errors=chrome.errors;throw error;}
finally {await writeFile('/tmp/slippi-browser-report.json',JSON.stringify(report,null,2));await chrome.close();}
