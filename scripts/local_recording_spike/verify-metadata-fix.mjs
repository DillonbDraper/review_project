// Reprocess preserved native recordings. Audio hashes stream from FFmpeg, so
// even the 30-minute PCM comparison does not accumulate decoded media in JS.
import assert from 'node:assert/strict';
import {openAsBlob} from 'node:fs';
import {mkdir,readFile,writeFile,open} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {ChunkSource,remuxWebM} from './mediabunny-remux.mjs';
import {command} from '../recording_spike/compose.mjs';
const output=process.env.LOCAL_RECORDING_OUTPUT;if(!output)throw Error('Set LOCAL_RECORDING_OUTPUT');await mkdir(output,{recursive:true});
const previous='tmp/local-recording-spike/mediabunny-20261129';
const read=async name=>JSON.parse(await readFile(join(previous,name),'utf8'));
const firefox=(await read('firefox-final/background.json')).cases[0];
const inputs=[['firefox',join(previous,'firefox-final/downloads',`native-${firefox.manifest.id}.webm`)],
  ['chrome-long',(await read('final-long/journal-integrity.json')).native.path],
  ['chrome-headed',(await read('headed-focus-final/journal-integrity.json')).native.path]];
const inspect=async file=>JSON.parse((await command('ffprobe',['-v','error','-show_streams','-show_packets','-show_data_hash','sha256',
  '-show_entries','stream=index,codec_type,codec_name,extradata_hash:packet=stream_index,pts_time,dts_time,data_hash,side_data_list','-of','json',file])).stdout);
const pcmHash=file=>new Promise((resolve,reject)=>{
  const hash=createHash('sha256');let bytes=0,stderr='';
  const child=spawn('ffmpeg',['-v','error','-i',file,'-vn','-ac','1','-ar','48000','-f','f32le','pipe:1']);
  child.stdout.on('data',chunk=>{hash.update(chunk);bytes+=chunk.length;});child.stderr.on('data',chunk=>{stderr+=chunk;});
  child.once('error',reject);child.once('exit',code=>code||stderr?reject(Error(stderr||'Decoder exited '+code)):resolve({samples:bytes/4,sha256:hash.digest('hex')}));
});
const report={date:new Date().toISOString(),result:'fail',scope:'New remux of preserved native recordings; complete packet/config/trim equality and streamed whole-audio PCM equality',cases:[]};
try{
  for(const [name,input] of inputs){
    const blob=await openAsBlob(input),count=Math.ceil(blob.size/1048576),source=await ChunkSource.open(count,async i=>blob.slice(i*1048576,(i+1)*1048576));
    const path=join(output,name+'.webm'),handle=await open(path,'w');let at=0,remux;const began=performance.now();
    try{remux=await remuxWebM(source,{write:async bytes=>{await handle.write(bytes,0,bytes.length,at);at+=bytes.length;},seek:async position=>{at=position;},truncate:async size=>handle.truncate(size)});}
    finally{await handle.close();}
    const entry={name,input,output:path,remux_ms:performance.now()-began,remux,tracks:[]};report.cases.push(entry);
    const before=await inspect(input),after=await inspect(path);assert.equal(before.streams.length,after.streams.length);
    for(const track of before.streams){
      const other=after.streams.find(t=>t.codec_type===track.codec_type);assert(other);assert.equal(other.codec_name,track.codec_name);assert.equal(other.extradata_hash,track.extradata_hash);
      const b=before.packets.filter(p=>p.stream_index===track.index),a=after.packets.filter(p=>p.stream_index===other.index);assert.equal(a.length,b.length);
      for(let i=0;i<a.length;i++){
        for(const field of ['pts_time','dts_time','data_hash'])assert.equal(a[i][field],b[i][field],name+' '+field+' packet '+i);
        assert.deepEqual(a[i].side_data_list,b[i].side_data_list,name+' packet trim metadata changed');
      }
      entry.tracks.push({type:track.codec_type,packets:a.length,all_packet_hashes_timestamps_configs_and_side_data_match:true});
    }
    entry.original_pcm=await pcmHash(input);entry.remuxed_pcm=await pcmHash(path);assert.deepEqual(entry.remuxed_pcm,entry.original_pcm,'Decoded PCM changed');
    entry.decoder=(await command('ffmpeg',['-v','error','-i',path,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(entry.decoder,'');
    entry.result='pass';console.log('PASS native metadata/PCM:',name);
  }
  report.result='pass';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(output,'native-metadata.json'),JSON.stringify(report,null,2));}
