// Preserve a deliberately stopped diagnostic run; never labels it a passing soak.
import{writeFile,readFile}from'node:fs/promises';import{join}from'node:path';
import{connect,evaluate,download,reopen,verifyBookmarks,output}from'./harness.mjs';
import{command}from'../recording_spike/compose.mjs';
const b=await connect(),target=(await b.send('Target.getTargets')).targetInfos.find(t=>t.title==='Local recording lab');
const{sessionId}=await b.send('Target.attachToTarget',{targetId:target.targetId,flatten:true});const host={browser:b,session:sessionId,context:target.targetId};
const r={date:new Date().toISOString(),result:'diagnostic-run-stopped-for-performance',reason:'Progressively slow SVG image capture; not a passing 30 fps soak'};
r.manifest=await evaluate(host,"(async()=>{LocalRecordingLab.recorder.bookmark('system','Diagnostic test stopped to investigate capture performance');return await LocalRecordingLab.recorder.stop('performance-investigation');})()");
r.download=await download(host);r.bookmark_checks=await verifyBookmarks(await reopen(b,r.download));
r.decoder=(await command('ffmpeg',['-v','error','-i',r.download.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;
await writeFile(join(output,'preserved-diagnostic.json'),JSON.stringify(r,null,2));console.log({status:r.manifest.status,duration:r.manifest.duration_ms,bytes:r.manifest.bytes,decoder:r.decoder});await b.close();
