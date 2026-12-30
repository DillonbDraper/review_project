// Measures the real compiled-Elixir/native boundary, not a JavaScript model stub.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {until} from './lib/spike_browser.mjs';
import {drawingBrowser} from './lib/drawing_browser.mjs';
const app=process.env.APP_URL||'http://localhost:4127';
assert.ok(['localhost','127.0.0.1'].includes(new URL(app).hostname));
const b=await drawingBrowser(),report={date:new Date().toISOString(),browser:b.version,scope:'local development Hologram, solo replay, no conferencing; normal input latency assertion and synthetic maximum-point stress measurements',consoleCapture:'in-page errors; CDP profiler log streaming disabled',result:'fail',gestures:[]};
const evaluate=(tab,expression)=>b.evaluate(tab,expression);
async function gesture(tab,total,coalesced){
 await b.click(tab,'drawing-pencil');
 await until(()=>evaluate(tab,"document.getElementById('drawing-canvas')?.dataset.input==='true'"),'drawing');
 await evaluate(tab,"document.getElementById('drawing-canvas').scrollIntoView({block:'center',behavior:'instant'})");
 const bounds=await evaluate(tab,"(()=>{const r=document.getElementById('drawing-canvas').getBoundingClientRect();return {left:r.left,top:r.top,width:r.width,height:r.height}})()");
 await b.send('Input.dispatchMouseEvent',{type:'mousePressed',x:bounds.left+bounds.width*.25,y:bounds.top+bounds.height*.45,button:'left',buttons:1,clickCount:1},tab.session);
 await evaluate(tab,`(()=>{window.__drawingPerf={times:[],frames:[],last:performance.now(),index:1,total:${total},coalesced:${coalesced},bounds:${JSON.stringify(bounds)}}})()`);
 while(await evaluate(tab,'__drawingPerf.index<__drawingPerf.total')){
  await evaluate(tab,`(async()=>{const s=__drawingPerf,c=document.getElementById('drawing-canvas');for(let step=0;step<60&&s.index<s.total;step++){
    await new Promise(requestAnimationFrame);const frame=performance.now();s.frames.push(frame-s.last);s.last=frame;
    const samples=[];for(let j=0;j<s.coalesced&&s.index<s.total;j++,s.index++)samples.push(new PointerEvent('pointermove',{pointerId:1,buttons:1,clientX:s.bounds.left+s.bounds.width*(.25+.5*s.index/s.total),clientY:s.bounds.top+s.bounds.height*(.45+.08*Math.sin(s.index*.015))}));
    const event=samples.at(-1);Object.defineProperty(event,'getCoalescedEvents',{value:()=>samples});
    const start=performance.now();c.dispatchEvent(event);s.times.push(performance.now()-start);
  }})()`);
 }
 await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:bounds.left+bounds.width*.75,y:bounds.top+bounds.height*.45,button:'left',buttons:0,clickCount:1},tab.session);
 const values=await evaluate(tab,"(()=>{const s=__drawingPerf;const percentile=(values,p)=>[...values].sort((a,b)=>a-b)[Math.min(values.length-1,Math.ceil(values.length*p)-1)];return {p95InputMs:percentile(s.times,.95),maxInputMs:Math.max(...s.times),p95FrameMs:percentile(s.frames,.95),events:s.times.length}})()");
 const result={points:total,coalescedPerEvent:coalesced,...values};report.gestures.push(result);console.log(JSON.stringify(result));
 await b.click(tab,'drawing-discard');
 await until(()=>evaluate(tab,"!document.getElementById('drawing-canvas')"),'discarded drawing');
}
try{
 const tab=await b.open(app + "/watch",'ReviewProjectWeb.Hologram.WatchPage');
 await until(()=>evaluate(tab,"document.getElementById('room-panel')?.dataset.ready==='true'"),'workspace');
 await b.click(tab,'upload-replay');await until(()=>evaluate(tab,"document.getElementById('replay-dialog').open"),'chooser');
 await evaluate(tab,"(()=>{const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){this.id='perf-replay-file';document.body.append(this);HTMLInputElement.prototype.click=original;}else original.call(this);};})()");
 await b.click(tab,'choose-replay');await writeFile('/tmp/drawing-perf.slp',gunzipSync(await readFile('test/fixtures/slippi/doubles.slp.gz')));
 const {root}=await b.send('DOM.getDocument',{},tab.session);const {nodeId}=await b.send('DOM.querySelector',{nodeId:root.nodeId,selector:'#perf-replay-file'},tab.session);
 await b.send('DOM.setFileInputFiles',{nodeId,files:['/tmp/drawing-perf.slp']},tab.session);
 await until(()=>evaluate(tab,"globalThis.ReviewPlaybackNative?.read()?.ready"),'replay');
 await gesture(tab,240,1);await gesture(tab,20_000,64);
 assert.ok(report.gestures[0].p95InputMs<16.7,'normal pointer handling should fit a 60Hz frame');
 report.errors=await b.drawingErrors();assert.deepEqual(report.errors,[]);report.result='pass';
}catch(error){report.error=error.stack;report.errors=await b.drawingErrors().catch(()=>b.errors);throw error;}
finally{await writeFile('/tmp/drawing-elixir-benchmark-report.json',JSON.stringify(report,null,2));await b.close();}
