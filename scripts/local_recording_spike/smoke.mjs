import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,createRoom,guest,devices,start,stop,chat,download,reopen,verifyBookmarks,cleanup,clickRoom,room,evaluate,until,delay,output} from './harness.mjs';
import {probe,verifyAudio} from '../recording_spike/compose.mjs';
const browser=await connect(),report={date:new Date().toISOString(),browser:browser.version,result:'fail'};
let host,guests=[];
try{
  const fixture=await createRoom(browser);host=fixture.host;guests=[await guest(browser,fixture.invitation,1)];
  await devices(host,guests);await start(host,guests);
  await clickRoom(host,'video-play-pause');await chat(host,guests[0],'Opening local browser recording.');await delay(2000);
  await clickRoom(host,'drawing-pencil');
  await until(()=>room(host,"document.getElementById('drawing-canvas')?.dataset.input==='true'"),'drawing ready');
  // Real pointer input is required to own native canvas pointer capture.
  const box=await evaluate(host,"(()=>{const f=document.getElementById('workspace');f.scrollIntoView({block:'start',behavior:'instant'});const c=f.contentDocument.getElementById('drawing-canvas');c.scrollIntoView({block:'center',behavior:'instant'});const r=c.getBoundingClientRect(),b=f.getBoundingClientRect();return {x:b.x+r.x+r.width*.25,y:b.y+r.y+r.height*.35,w:r.width,h:r.height};})()");
  await browser.send('Input.dispatchMouseEvent',{type:'mousePressed',x:box.x,y:box.y,button:'left',buttons:1,clickCount:1},host.session);
  for(let i=1;i<=8;i++)await browser.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:box.x+box.w*.04*i,y:box.y+box.h*.025*i,button:'left',buttons:1},host.session);
  await browser.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:box.x+box.w*.32,y:box.y+box.h*.2,button:'left',buttons:0,clickCount:1},host.session);
  await chat(host,guests[0],'Discussing the paused drawing.');await delay(2000);await clickRoom(host,'drawing-save');
  await delay(700);await clickRoom(host,'video-play-pause');await delay(1500);
  await room(host,"(()=>{const e=document.getElementById('video-seek');e.value=1;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await delay(700);await chat(host,null,'After seeking backwards.');await delay(1200);
  report.manifest=await stop(host);assert.equal(report.manifest.status,'complete',report.manifest.error);
  const saved=await download(host);report.download={video:saved.video,manifest:saved.manifest};report.probe=await probe(saved.video);
  const fresh=await reopen(browser,saved);report.bookmark_checks=await verifyBookmarks(fresh);
  report.duration=await evaluate(fresh,"document.getElementById('local-preview').duration");assert(Number.isFinite(report.duration));
  assert(report.bookmark_checks.length>=4);report.result='pass';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(output,'smoke.json'),JSON.stringify(report,null,2));await cleanup(browser,host,guests);}
console.log('Local recording smoke:',report.result);
