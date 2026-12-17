import assert from'node:assert/strict';import{readFile,writeFile}from'node:fs/promises';import{command}from'../recording_spike/compose.mjs';
import{tonePeak as tone}from'./audio-tone.mjs';
const path=process.env.SOURCE_REPORT,r=JSON.parse(await readFile(path)),out={date:new Date().toISOString(),result:'fail',
 scope:'Owned fixture barcodes and source/voice tones in actual exported frames. Tone search permits +/-1% sample-clock drift; amplitude floors unchanged.',checks:[]};
try{
 for(const phase of r.phases){
  const mark=r.manifest.bookmarks.find(b=>b.kind==='probe'&&b.label===phase.name),at=mark.recording_ms/1000+1;
  const raw=(await command('ffmpeg',['-v','error','-ss',String(at),'-i',r.download.video,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{binary:true})).stdout;
  const code=(x,y,cell)=>{let n=0;for(let b=0;b<20;b++){const k=(y*1280+x+b*cell)*3;if(raw[k]+raw[k+1]+raw[k+2]>384)n+=2**b;}return n;};
  const playing=phase.name!=='paused',source=code(12,12,24)/30,expected=mark.source_seconds+(playing?1:0);
  const pcm=(await command('ffmpeg',['-v','error','-ss',String(at),'-i',r.download.video,'-t','0.6','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true})).stdout;
  const samples=new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength));
  const row={phase:phase.name,at_s:at,source_s:source,expected_source_s:expected,source_error_s:source-expected,source220:tone(samples,220),host440:tone(samples,440),guest660:tone(samples,660)};out.checks.push(row);
  assert(Math.abs(row.source_error_s)<.5,'Captured source counter is stale or missing: '+JSON.stringify(row));
  assert(playing?row.source220.amplitude>.008:row.source220.amplitude<.001,'Incorrect source play/pause sound');
  assert(row.host440.amplitude>.006&&row.guest660.amplitude>.006&&row.guest660.amplitude<.022,'Missing or doubled voice');
 }
 out.original_narrow_probe_rechecks=[];
 for(const at of [3,20,r.manifest.duration_ms/1000-5]){
  const pcm=(await command('ffmpeg',['-v','error','-ss',String(at),'-i',r.download.video,'-t','0.6','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true})).stdout;
  const s=new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength)),row={at_s:at,source220:tone(s,220),host440:tone(s,440),guest660:tone(s,660)};out.original_narrow_probe_rechecks.push(row);
  assert(row.source220.amplitude>.008&&row.host440.amplitude>.006&&row.guest660.amplitude>.006&&row.guest660.amplitude<.022,'Original probe lacks source/voice after frequency search');
 }
 out.result='pass';
}catch(e){out.error=e.stack;process.exitCode=1;}
await writeFile(path.replace(/\.json$/,'-source-validation.json'),JSON.stringify(out,null,2));console.log(JSON.stringify(out,null,2));
