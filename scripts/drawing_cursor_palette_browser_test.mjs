// Local browser acceptance for the eraser cursor and palette dismissal.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {SpikeBrowser,until} from './lib/spike_browser.mjs';
const app=process.env.APP_URL||'http://localhost:4127';
assert.ok(['localhost','127.0.0.1'].includes(new URL(app).hostname));
const b=await SpikeBrowser.connect('chrome');
const report={date:new Date().toISOString(),browser:b.version,checks:[],result:'fail'};
const check=label=>{report.checks.push(label);console.log('PASS',label);};
const evaluate=(tab,expression)=>b.evaluate(tab,expression);
async function clickNode(tab,expression){
 const box=await evaluate(tab,`(()=>{const el=${expression};el.scrollIntoView({block:'center',behavior:'instant'});const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
 await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',...box},tab.session);
 await b.send('Input.dispatchMouseEvent',{type:'mousePressed',...box,button:'left',buttons:1,clickCount:1},tab.session);
 await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',...box,button:'left',buttons:0,clickCount:1},tab.session);
}
const cursor=tab=>evaluate(tab,"(()=>{const c=document.getElementById('drawing-canvas');const value=getComputedStyle(c).cursor;const encoded=value.match(/data:image\\/svg\\+xml,([^\"]+)/)?.[1];const svg=encoded?new DOMParser().parseFromString(decodeURIComponent(encoded),'image/svg+xml'):null;return {value,height:c.getBoundingClientRect().height,radius:Number(svg?.querySelector('circle')?.getAttribute('r')),cx:Number(svg?.querySelector('circle')?.getAttribute('cx'))}})()");
try{
 const tab=await b.open(app + "/watch",'ReviewProjectWeb.Hologram.WatchPage');
 await until(()=>evaluate(tab,"document.getElementById('room-panel')?.dataset.ready==='true'"),'workspace');
 await b.click(tab,'upload-replay');
 await until(()=>evaluate(tab,"document.getElementById('replay-dialog').open"),'replay dialog');
 await evaluate(tab,"(()=>{const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){this.id='cursor-test-file';document.body.append(this);HTMLInputElement.prototype.click=original;}else original.call(this);};})()");
 await b.click(tab,'choose-replay');
 await writeFile('/tmp/drawing-cursor-replay.slp',gunzipSync(await readFile('test/fixtures/slippi/doubles.slp.gz')));
 const {root}=await b.send('DOM.getDocument',{},tab.session);
 const {nodeId}=await b.send('DOM.querySelector',{nodeId:root.nodeId,selector:'#cursor-test-file'},tab.session);
 await b.send('DOM.setFileInputFiles',{nodeId,files:['/tmp/drawing-cursor-replay.slp']},tab.session);
 await until(()=>evaluate(tab,"globalThis.ReviewPlaybackNative?.read()?.ready&&document.getElementById('slippi-scene')"),'replay');
 await b.click(tab,'drawing-eraser');
 await until(()=>evaluate(tab,"document.getElementById('drawing-canvas')?.dataset.input==='true'"),'eraser ready');
 const initial=await cursor(tab);
 assert.match(initial.value,/data:image\/svg\+xml/);
 assert.ok(Math.abs(initial.radius*2-initial.height*24/720)<.001);
 assert.ok(initial.value.includes(`${initial.cx} ${initial.cx}`));
 check('eraser cursor is an outlined circle centered on the pointer with the eraser footprint');
 await b.send('Emulation.setDeviceMetricsOverride',{width:1080,height:900,deviceScaleFactor:2,mobile:false},tab.session);
 await until(async()=>Math.abs((await cursor(tab)).height-initial.height)>1,'resized content');
 const resized=await cursor(tab);
 assert.ok(Math.abs(resized.radius*2-resized.height*24/720)<.001);
 check('circular cursor follows content resizing and stays in CSS pixels at DPR 2');
 await clickNode(tab,"document.getElementById('drawing-color-toggle')");
 await until(()=>evaluate(tab,"document.getElementById('drawing-rgb-host').matches(':popover-open')&&!!document.getElementById('drawing-rgb-picker')?.shadowRoot"),'palette open');
 await clickNode(tab,"document.getElementById('drawing-rgb-picker').shadowRoot.querySelector('[part=saturation]')");
 assert.equal(await evaluate(tab,"document.getElementById('drawing-rgb-host').matches(':popover-open')"),true);
 check('clicking inside the palette Shadow DOM keeps it open');
 // At narrow widths the palette can cover Pencil. Undo stays outside the
 // popover and is a harmless outside click on this empty draft.
 await b.click(tab,'drawing-undo');
 await until(()=>evaluate(tab,"!document.getElementById('drawing-rgb-host').matches(':popover-open')"),'outside click closes palette');
 await b.click(tab,'drawing-pencil');
 assert.equal((await cursor(tab)).value,'crosshair');
 check('outside toolbar click closes the palette and selecting Pencil restores its cursor');
 await clickNode(tab,"document.getElementById('drawing-color-toggle')");
 await until(()=>evaluate(tab,"document.getElementById('drawing-rgb-host').matches(':popover-open')"),'palette reopened');
 await clickNode(tab,"document.getElementById('video-stage')");
 await until(()=>evaluate(tab,"!document.getElementById('drawing-rgb-host').matches(':popover-open')"),'outside stage click closes palette');
 check('clicking elsewhere on the stage also closes the palette');
 await b.navigate(tab,app + "/watch",'ReviewProjectWeb.Hologram.WatchPage');
 assert.equal(await evaluate(tab,"document.getElementById('drawing-rgb-picker')===null"),true);
 check('navigation releases picker resources without browser errors');
 report.errors=b.errors;assert.deepEqual(report.errors,[]);report.result='pass';
}catch(error){report.error=error.stack;report.errors=b.errors;throw error;}
finally{await writeFile('/tmp/drawing-cursor-palette-report.json',JSON.stringify(report,null,2));await b.close();}
