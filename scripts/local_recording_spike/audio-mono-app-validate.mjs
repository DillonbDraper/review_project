// Audio qualification is independent of retained video/bookmark driver gates.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {command} from '../recording_spike/compose.mjs';
import {qualityPilot} from './quality-pilot.mjs';
const path=process.argv[2],r=JSON.parse(await readFile(path,'utf8'));
const out={result:'fail',scope:'Saved mono audio only; original full-app driver verdict is retained separately.',driver_result:r.result,driver_error:r.error,checks:[]};
try{
 assert(r.download?.video);out.streams=JSON.parse((await command('ffprobe',['-v','error','-show_streams','-of','json',r.download.video])).stdout).streams;
 assert.equal(out.streams.find(s=>s.codec_type==='audio').channels,1);
 for(const p of r.phases){
  const at=p.begin_ms/1000+2,pcm=(await command('ffmpeg',['-v','error','-ss',String(at),'-i',r.download.video,'-t','0.75','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true})).stdout;
  const samples=new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength));assert(samples.length>24000);
  const pilots=Object.fromEntries([220,440,660,770,880,990].map(f=>[f,qualityPilot(samples,f)]));out.checks.push({label:p.label,at_s:at,pilots});
  assert([440,660,770,880,990].slice(0,r.participants).every(f=>pilots[f].amplitude>.006&&pilots[f].amplitude<.022));
  assert(p.source?pilots[220].amplitude>.008:pilots[220].amplitude<.001);
 }
 out.result='pass';
}catch(e){out.error=e.stack;process.exitCode=1;console.error(e.stack);}
await writeFile(path.replace(/\.json$/,'-audio-validation.json'),JSON.stringify(out,null,2));console.log(out.result);
