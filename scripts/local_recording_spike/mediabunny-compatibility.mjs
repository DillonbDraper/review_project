// Characterize remux-only behavior independently of browser capture. In
// particular, encoded packet equality does not prove identical decoded trim.
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile,open} from 'node:fs/promises';
import {join} from 'node:path';
import {ChunkSource,remuxWebM} from './mediabunny-remux.mjs';
import {ChunkSource as LegacySource,remuxWebM as legacyRemux} from './remux.mjs';
import {command} from '../recording_spike/compose.mjs';

const root=process.env.LOCAL_RECORDING_OUTPUT;if(!root)throw Error('Set LOCAL_RECORDING_OUTPUT');
await mkdir(root,{recursive:true});const report={date:new Date().toISOString(),library:'mediabunny@1.66.5',result:'fail',cases:[]};
async function remuxFile(bytes,path,fn=remuxWebM,Source=ChunkSource){
  const chunks=[];for(let at=0;at<bytes.length;at+=997)chunks.push(new Blob([bytes.subarray(at,at+997)]));
  const source=await Source.open(chunks.length,async index=>chunks[index]),handle=await open(path,'w');let offset=0;
  try{return await fn(source,{write:async bytes=>{await handle.write(bytes,0,bytes.length,offset);offset+=bytes.length;},
    seek:async at=>{offset=at;},truncate:async length=>handle.truncate(length)});}finally{await handle.close();}
}
const inspect=async path=>JSON.parse((await command('ffprobe',['-v','error','-show_packets','-show_data_hash','sha256',
  '-show_entries','packet=stream_index,pts_time,dts_time,data_hash,side_data_list','-of','json',path])).stdout).packets;
try{
  for(const [codec,audio,offset=0] of [['libvpx',true],['libvpx-vp9',true],['libvpx-vp9',false],['libvpx',true,.137]]){
    const name=codec+(audio?'-opus':'-silent')+(offset?'-delayed':''),input=join(root,name+'.webm');
    await command('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=96x64:rate=30:duration=2',
      ...(audio?[...(offset?['-itsoffset',String(offset)]:[]),'-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=2']:[]),
      '-c:v',codec,'-deadline','realtime','-g','15',...(audio?['-c:a','libopus']:[]),'-cluster_time_limit','500','-live','1',input]);
    const bytes=await readFile(input),before=await inspect(input);
    for(const cut of [0,1,7,91,1024,Math.floor(bytes.length/3)]){
      const body=bytes.subarray(0,bytes.length-cut),output=join(root,`${name}-cut-${cut}.webm`),reference=join(root,`${name}-reference-${cut}.webm`);
      const stats=await remuxFile(body,output);await remuxFile(body,reference,legacyRemux,LegacySource);
      const after=await inspect(output),expected=await inspect(reference),entry={name,cut_bytes:cut,stats,streams:[]};
      report.cases.push(entry);
      for(const index of [...new Set(before.map(p=>p.stream_index))]){
        const b=before.filter(p=>p.stream_index===index),a=after.filter(p=>p.stream_index===index),e=expected.filter(p=>p.stream_index===index);
        assert.equal(a.length,e.length,'Must retain every complete packet found by the separate reference parser');
        let sideDataDifferences=0;
        for(let i=0;i<a.length;i++){
          assert.equal(a[i].data_hash,b[i].data_hash);assert.equal(a[i].pts_time,b[i].pts_time);assert.equal(a[i].dts_time,b[i].dts_time);
          if(JSON.stringify(a[i].side_data_list)!==JSON.stringify(b[i].side_data_list))sideDataDifferences++;
        }
        entry.streams.push({index,packets:a.length,all_complete_packets_retained:true,hashes_and_timestamps_match:true,side_data_differences:sideDataDifferences});
        assert.equal(sideDataDifferences,0,'Packet trimming metadata must match the source');
      }
      entry.decoder=(await command('ffmpeg',['-v','error','-i',output,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;
      assert.equal(entry.decoder.trim(),'');
      if(!cut&&audio){
        const decoded=async path=>(await command('ffmpeg',['-v','error','-i',path,'-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true})).stdout;
        const beforePcm=await decoded(input),afterPcm=await decoded(output);
        entry.decoded_audio_samples={original:beforePcm.byteLength/4,remuxed:afterPcm.byteLength/4};
        entry.decoded_pcm_identical=beforePcm.equals(afterPcm);
        assert(entry.decoded_pcm_identical,'Decoded audio must match sample for sample');
      }
    }
  }
  report.result='pass';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(root,'compatibility.json'),JSON.stringify(report,null,2));}
console.log('Mediabunny compatibility:',report.result);
