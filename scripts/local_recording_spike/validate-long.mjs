// Independent packet/audio analysis of a finished synthetic continuous-source soak.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {command} from '../recording_spike/compose.mjs';
const output=process.env.LOCAL_RECORDING_OUTPUT;if(!output)throw Error('Set LOCAL_RECORDING_OUTPUT');
const soak=JSON.parse(await readFile(join(output,'soak.json'),'utf8'));assert(soak.download&&soak.continuous_source);
const report={date:new Date().toISOString(),result:'fail',scope:'Independent decoded audio and per-stream packet timing of the continuous-source soak'};
try{
  const {packets,streams}=JSON.parse((await command('ffprobe',['-v','error','-show_streams','-show_packets','-show_entries','stream=index,codec_type:packet=stream_index,pts_time,dts_time,flags','-of','json',soak.download.video])).stdout);
  report.streams=[];
  for(const index of [...new Set(packets.map(p=>p.stream_index))]){
    const stream=packets.filter(p=>p.stream_index===index),times=stream.map(p=>Number(p.dts_time)),gaps=times.slice(1).map((t,i)=>(t-times[i])*1000);
    const sorted=gaps.toSorted((a,b)=>a-b),invalid=gaps.filter(g=>g<=0).length;assert.equal(invalid,0,'Nonincreasing input timestamps');
    const type=streams.find(s=>s.index===index).codec_type;
    const measured={index,type,packets:stream.length,nonincreasing_dts:invalid,min_gap_ms:sorted[0],
      p95_gap_ms:sorted[Math.ceil(sorted.length*.95)-1],max_gap_ms:sorted.at(-1),keyframes:stream.filter(p=>p.flags?.includes('K')).length};
    report.streams.push(measured);
    if(type==='video'){
      measured.average_fps=stream.length/(soak.manifest.duration_ms/1000);
      assert(measured.average_fps>25,'Encoded recording fell below 25 fps');
      assert(measured.max_gap_ms<1000,'Unexpected video gap during ordinary background capture');
    }
  }
  const frequencies=[220,440,660,770,880,990];report.audio=[];
  for(const [label,time] of [['mixed',30],['silent hidden',soak.requested_seconds*.65],['restored',soak.requested_seconds*.9]]){
    const {stdout}=await command('ffmpeg',['-v','error','-ss',String(time),'-i',soak.download.video,'-t','0.6','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true});
    const pcm=new Float32Array(stdout.buffer.slice(stdout.byteOffset,stdout.byteOffset+stdout.byteLength));let power=0;
    for(const value of pcm)power+=value*value;const amplitudes={};
    for(const frequency of frequencies){let real=0,imaginary=0;
      for(let i=0;i<pcm.length;i++){const a=2*Math.PI*frequency*i/48000;real+=pcm[i]*Math.cos(a);imaginary+=pcm[i]*Math.sin(a);}
      amplitudes[frequency]=2*Math.hypot(real,imaginary)/pcm.length;
    }
    const rms=Math.sqrt(power/pcm.length);report.audio.push({label,at_seconds:time,rms,amplitudes});
    if(label==='silent hidden')assert(rms<.001,'Hidden silent phase was not silent');
    else assert(frequencies.every(f=>amplitudes[f]>.001),'Missing source/participant tone');
  }
  report.decoder=(await command('ffmpeg',['-v','error','-i',soak.download.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;
  assert.equal(report.decoder.trim(),'');report.result='pass';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(output,'independent-validation.json'),JSON.stringify(report,null,2));}
console.log('Independent long validation:',report.result);
