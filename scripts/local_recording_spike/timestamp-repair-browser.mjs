// Owned, loopback-only readback server and disposable headless browsers. Serves
// the existing research lab, with a blank workspace: no application/DB needed.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {openSync,createReadStream} from 'node:fs';
import {readFile,writeFile,mkdir,stat} from 'node:fs/promises';
import {join,resolve,extname} from 'node:path';
import {once} from 'node:events';
import {createServer as createSocketServer} from 'node:net';

const [reportPath,folder]=process.argv.slice(2),root=resolve(folder),sourceRoot=resolve('scripts/local_recording_spike');
await mkdir(root,{recursive:true});
const exported=JSON.parse(await readFile(reportPath,'utf8'));assert.equal(exported.result,'pass');
const kinds=(process.env.TIMESTAMP_REPAIR_BROWSERS||'firefox,chrome').split(',');
assert(kinds.every(k=>['firefox','chrome'].includes(k)));
const originalReadback=process.env.TIMESTAMP_REPAIR_READBACK_INPUT==='original';
const owned=[],out={date:new Date().toISOString(),result:'running',readback_input:originalReadback?'original':'repaired',scope:'Fresh-file bookmark seeks and actual in-browser repair, existing research lab; disposable headless browsers, no hardware benchmark.',browsers:[]};
const save=()=>writeFile(join(root,'browser-report.json'),JSON.stringify(out,null,2));
const server=createServer(async(req,res)=>{
  if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Readback workspace</title>');return;}
  const prefix='/__local_recording/',url=new URL(req.url,'http://localhost');
  let name=url.pathname.slice(prefix.length);if(!name)name='index.html';
  const path=resolve(sourceRoot,name),type={'.html':'text/html','.mjs':'text/javascript','.css':'text/css'}[extname(path)];
  if(!url.pathname.startsWith(prefix)||!path.startsWith(sourceRoot+'/')||name.includes('node_modules')||!type){res.writeHead(404);res.end();return;}
  try{const s=await stat(path);if(!s.isFile())throw Error('Not a file');res.setHeader('Content-Type',type);res.setHeader('Content-Length',s.size);res.setHeader('Cache-Control','no-store');createReadStream(path).pipe(res);}
  catch{res.writeHead(404);res.end();}
});
await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});
process.env.LOCAL_RECORDING_APP=`http://localhost:${server.address().port}`;
process.env.LOCAL_RECORDING_OUTPUT=root;
const {connect,reopen,verifyBookmarks,evaluate,until}=await import('./harness.mjs');
const launch=(kind,cmd,args)=>{const fd=openSync(join(root,kind+'.log'),'wx',0o600),child=spawn(cmd,args,{detached:true,stdio:['ignore',fd,fd]});owned.push(child);return child;};
const closeTab=async(browser,tab)=>{
  await browser.send(browser.kind==='firefox'?'browsingContext.close':'Target.closeTarget',browser.kind==='firefox'?{context:tab.context}:{targetId:tab.context});
  browser.tabs=browser.tabs.filter(t=>t!==tab);
  if(browser.kind==='firefox')await browser.send('browser.removeUserContext',{userContext:tab.browserContextId});
};
try{
  for(const kind of kinds){
    const profile=join(root,kind+'-profile');await mkdir(profile,{recursive:true});
    const port=await new Promise((yes,no)=>{const socket=createSocketServer();socket.once('error',no);socket.listen(0,'127.0.0.1',()=>{const p=socket.address().port;socket.close(()=>yes(p));});});
    if(kind==='firefox'){
      await writeFile(join(profile,'user.js'),'user_pref("media.autoplay.default", 0);\nuser_pref("media.autoplay.block-webaudio", false);\n');
      launch(kind,'firefox',['--headless','--no-remote','--profile',profile,'--remote-debugging-port',String(port),'about:blank']);
      process.env.FIREFOX_DEBUG_URL=`ws://127.0.0.1:${port}/session`;
    }else{
      launch(kind,'google-chrome',['--headless=new','--user-data-dir='+profile,'--remote-debugging-port='+port,'--no-first-run','--no-default-browser-check','--autoplay-policy=no-user-gesture-required','about:blank']);
      process.env.CHROME_DEBUG_URL=`http://127.0.0.1:${port}`;
    }
    // Poll the HTTP endpoint before starting a WebSocket session.
    await until(async()=>{try{return(await fetch(`http://127.0.0.1:${port}/${kind==='chrome'?'json/version':''}`)).status<500;}catch{return false;}},kind+' debugger ready',30000);
    process.env.RECORDING_BROWSER=kind;const browser=await connect();
    const row={kind,version:browser.version,cases:[]};out.browsers.push(row);await save();
    try{
      if(process.env.TIMESTAMP_REPAIR_EQUIVALENCE_ONLY==='1'){
        const {compareOriginalSeeks}=await import('./timestamp-repair-seek-equivalence.mjs');row.equivalence=[];
        for(const item of exported.cases.filter(c=>process.env.TIMESTAMP_REPAIR_CASES?.split(',').includes(c.label))){
          row.equivalence.push(await compareOriginalSeeks(browser,item));await save();
          console.log(kind,item.label,'equivalence',row.equivalence.at(-1).result);
        }
        row.browser_remux={result:'skipped'};continue;
      }
      // Chrome's historical recording already fails pixel/clock quality. Its
      // no-op packet/decode check belongs to the file experiment, not a claim
      // that timestamp repair fixes its unrelated saved-content failures.
      for(const item of exported.cases.filter(c=>c.label!=='chrome-control'&&(!process.env.TIMESTAMP_REPAIR_CASES||process.env.TIMESTAMP_REPAIR_CASES.split(',').includes(c.label)))){
        const result={label:item.label,result:'running'};row.cases.push(result);await save();let tab;
        try{
          const selected=originalReadback?{video:item.original_video,manifest:item.original_manifest}:{video:item.video,manifest:item.manifest};
          tab=await reopen(browser,selected);
          await evaluate(tab,`(()=>{
            const v=document.getElementById('local-preview');window.__repairSeekTrace=[];
            const log=data=>{__repairSeekTrace.push({at:performance.now(),current_ms:v.currentTime*1000,ready:v.readyState,...data});if(__repairSeekTrace.length>512)__repairSeekTrace.shift();};
            for(const type of ['seeking','seeked','loadeddata','error','waiting'])v.addEventListener(type,()=>log({type}));
            document.getElementById('local-bookmarks').addEventListener('click',e=>{const b=e.target.closest('button');if(b)log({type:'click',id:b.id,target_ms:Number(b.dataset.targetMs)});},true);
            const original=v.requestVideoFrameCallback.bind(v);v.requestVideoFrameCallback=callback=>original((now,meta)=>{log({type:'presented',media_ms:meta.mediaTime*1000});callback(now,meta);});
          })()`);
          result.bookmark_checks=await verifyBookmarks(tab);
          result.manifest=await evaluate(tab,'LocalRecordingLab.previewManifest');
          const expected=JSON.parse(await readFile(selected.manifest,'utf8'));
          assert.deepEqual(result.manifest,expected);delete result.manifest;
          const disabled=await evaluate(tab,"[...document.querySelectorAll('#local-bookmarks button:disabled')].map(b=>b.id)");
          assert.equal(result.bookmark_checks.length,expected.bookmarks.filter(b=>b.seek_status!=='unavailable').length);
          assert.equal(disabled.length,item.unavailable_bookmarks);result.unavailable_bookmarks_retained=disabled.length;
          for(const mark of result.bookmark_checks){const original=expected.bookmarks.find(b=>'local-bookmark-'+b.id===mark.id);
            assert.equal(mark.event_ms,original.recording_ms);assert.equal(mark.target_ms,original.seek_ms);}
          result.max_event_frame_error_ms=Math.max(...result.bookmark_checks.map(b=>Math.abs(b.encoded_recording_ms-b.event_ms)));
          result.result='pass';console.log(kind,item.label,'PASS',result.bookmark_checks.length,'bookmark seeks');
        }catch(e){result.result='fail';result.error=e.stack;
          if(tab)result.diagnostics=await evaluate(tab,`(()=>{const v=document.getElementById('local-preview');return{trace:window.__repairSeekTrace,current_ms:v.currentTime*1000,ready:v.readyState,seeking:v.seeking,paused:v.paused,done:window.__seekDone,frame:window.__seekMeta,error:v.error?.message};})()`).catch(error=>({error:error.message}));
          console.error(kind,item.label,e.stack);}
        finally{if(tab)await closeTab(browser,tab);await save();}
      }
      // Exercise the shared repair code in each browser, beyond reopening Node
      // exports. It reads the original file in bounded slices and writes OPFS.
      if(process.env.TIMESTAMP_REPAIR_SKIP_BROWSER_REMUX==='1'){row.browser_remux={result:'skipped'};continue;}
      const item=exported.cases.find(c=>c.label==='firefox-webcam-free');
      const tab=await reopen(browser,{video:item.original_video,manifest:item.original_manifest});
      try{
        const began=performance.now();
        row.browser_remux=await evaluate(tab,`(async()=>{
          const {remuxWebM}=await import('./mediabunny-remux.mjs'),files=[...document.getElementById('open-recording').files];
          const source=files.find(f=>f.name.endsWith('.webm')),manifest=JSON.parse(await files.find(f=>f.name.endsWith('.json')).text());
          const dir=await navigator.storage.getDirectory(),handle=await dir.getFileHandle('bounded-repaired.webm',{create:true}),writer=await handle.createWritable();
          let result;try{result=await remuxWebM({size:source.size,read:async(at,n)=>new Uint8Array(await source.slice(at,at+n).arrayBuffer())},writer,{timestampPolicy:'bounded-video-ms-v1'});await writer.close();}
          catch(e){await writer.abort();throw e;}
          const file=await handle.getFile();manifest.export={...manifest.export,bytes:file.size,timestamp_repair:result.timestamp_repair};
          LocalRecordingLab.open(file,manifest);return result;
        })()`);
        row.browser_remux.wall_ms=performance.now()-began;
        assert.deepEqual(row.browser_remux.timestamp_repair,item.remux.timestamp_repair);
        await until(()=>evaluate(tab,"document.getElementById('local-preview').readyState>=2"),'browser-repaired file ready');
        row.browser_remux.bookmark_checks=await verifyBookmarks(tab);
        assert.equal(row.browser_remux.bookmark_checks.length,item.bookmark_count);
        row.browser_remux.result='pass';console.log(kind,'in-browser remux PASS',row.browser_remux.wall_ms,'ms');
      }finally{await closeTab(browser,tab);}
    }catch(e){row.error=e.stack;console.error(kind,e.stack);}
    finally{await browser.close();await save();}
  }
  out.result=out.browsers.length===kinds.length&&out.browsers.every(b=>!b.error&&b.cases.every(c=>c.result==='pass')&&(!b.equivalence||b.equivalence.length>0&&b.equivalence.every(c=>c.result==='pass'))&&['pass','skipped'].includes(b.browser_remux?.result))?'pass':'fail';
}catch(e){out.result='fail';out.error=e.stack;console.error(e.stack);}
finally{
  for(const child of owned){if(child.exitCode!==null||child.signalCode!==null)continue;
    const exited=once(child,'exit');try{process.kill(-child.pid,'SIGTERM');await exited;}catch{}}
  server.closeAllConnections();await new Promise(yes=>server.close(yes));out.owned_processes_stopped=true;await save();
}
if(out.result!=='pass')process.exitCode=1;
