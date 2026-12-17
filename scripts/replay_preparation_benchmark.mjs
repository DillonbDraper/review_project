// Worker-only preparation/memory measurement; does not establish browser rendering acceptance.
import {Worker} from 'node:worker_threads';
import {readFile,writeFile} from 'node:fs/promises';
const file=new Blob([await readFile('/tmp/review-replay-long.slp')]);
const bundle=new URL('../assets/vendor/slippi-player/worker.mjs',import.meta.url).href;
const code=`import {parentPort} from 'node:worker_threads';globalThis.self={postMessage:v=>parentPort.postMessage(v)};await import(${JSON.stringify(bundle)});parentPort.on('message',data=>self.onmessage({data}));`;
const report={kind:'Node worker; synthetic ten-minute replay; parsed result cloned to caller',node:process.version,bytes:file.size,runs:[]};
for(let run=0;run<4;run++){
 global.gc?.();const before=process.memoryUsage();const started=performance.now();
 const worker=new Worker(new URL('data:text/javascript,'+encodeURIComponent(code)));
 try{
  const result=await new Promise((resolve,reject)=>{worker.once('message',result=>{
   if(result.error)return reject(Error(result.error));
   resolve({elapsedMs:performance.now()-started,metadata:result.metadata,rssAtDelivery:process.memoryUsage().rss});
  });worker.once('error',reject);worker.postMessage({file});});
  await worker.terminate();global.gc?.();
  report.runs.push({...result,beforeRss:before.rss,afterGc:process.memoryUsage()});
 }finally{await worker.terminate();}
}
await writeFile('/tmp/replays-preparation-report.json',JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
