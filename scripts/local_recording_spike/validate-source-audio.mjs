import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {command} from '../recording_spike/compose.mjs';
import {tonePeak} from './audio-tone.mjs';
const input=process.env.SOURCE_REPORT;if(!input)throw Error('Set SOURCE_REPORT');
const r=JSON.parse(await readFile(input)),out={result:'fail',video:r.download.video};
out.decoder=(await command('ffmpeg',['-v','error','-i',r.download.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;
out.tones=[];
for(const at of [3,20,Math.max(3,r.manifest.duration_ms/1000-5)]){
 const{stdout}=await command('ffmpeg',['-v','error','-ss',String(at),'-i',r.download.video,'-t','0.6','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true});
 const samples=new Float32Array(stdout.buffer.slice(stdout.byteOffset,stdout.byteOffset+stdout.byteLength));
 // Independent RTP audio clocks can drift slightly. Search the existing narrow
 // pilot band, preserving amplitude and duplicate-voice thresholds.
 const tone=f=>tonePeak(samples,f).amplitude;
 out.tones.push({at,source220:tone(220),host440:tone(440),guest660:tone(660),guest770:tone(770),guest880:tone(880),guest990:tone(990),rms:Math.sqrt(samples.reduce((n,x)=>n+x*x,0)/samples.length)});
}
try{
 assert.equal(out.decoder,'');
 if(r.mode==='display')assert(out.tones.every(t=>t.source220>.008),'Missing captured source audio');
 if(r.participants>1){
  assert(out.tones.every(t=>t.host440>.006),'Missing host');
  for(const key of ['guest660','guest770','guest880','guest990'].slice(0,r.participants-1))
   assert(out.tones.every(t=>t[key]>.006&&t[key]<.019),'Missing or doubled guest voice: '+key);
 }
 if(r.mode==='slippi'&&r.participants===1)assert(out.tones.every(t=>t.rms<1e-5),'Replay-only recording should be silent');
 out.result='pass';
}catch(e){out.error=e.stack;process.exitCode=1;}
await writeFile(input.replace(/\.json$/,'-audio-validation.json'),JSON.stringify(out,null,2));console.log(JSON.stringify(out,null,2));
