// Re-export retained recordings; never recapture or change the historical gates.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,open} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {command} from '../recording_spike/compose.mjs';
import {remuxRecordingFile} from './timestamp-repair-files.mjs';

const [configPath,folder]=process.argv.slice(2),root=resolve(folder);
const cases=JSON.parse(await readFile(configPath,'utf8'));
await mkdir(root,{recursive:true});
const report={date:new Date().toISOString(),result:'running',policy:'bounded-video-ms-v1',max_allowed_shift_ms:2,cases:[]};
const save=()=>writeFile(join(root,'report.json'),JSON.stringify(report,null,2));
const digest=async file=>{const handle=await open(file),hash=createHash('sha256');
  try{for await(const chunk of handle.createReadStream({autoClose:false}))hash.update(chunk);return hash.digest('hex');}
  finally{await handle.close();}};
const probe=async file=>JSON.parse((await command('ffprobe',['-v','error','-show_streams','-show_format','-show_packets','-show_data_hash','sha256',
  '-show_entries','format=duration:stream=index,codec_name,codec_type,width,height,channels,extradata_hash:packet=stream_index,pts_time,dts_time,data_hash,side_data_list','-of','json',file])).stdout);
const strict=async file=>{
  try{const r=await command('ffmpeg',['-v','error','-i',file,'-map','0:v:0','-map','0:a:0','-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-']);return{pass:r.stderr.trim()==='',stderr:r.stderr};}
  catch(e){return{pass:false,error:e.message};}
};
const decodedHashes=async(file,repairOutputClock)=>{
  const video=await command('ffmpeg',['-v','error','-i',file,'-map','0:v:0',
    ...(repairOutputClock?['-vf','setpts=N/(30*TB)']:[]),'-c:v','rawvideo','-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','framehash','-hash','sha256','-']);
  assert.equal(video.stderr.trim(),'');
  const frames=video.stdout.split('\n').filter(line=>line&&!line.startsWith('#')).map(line=>line.split(',').slice(-2).map(x=>x.trim()).join(','));
  const audio=await command('ffmpeg',['-v','error','-i',file,'-map','0:a:0','-c:a','pcm_f32le','-f','hash','-hash','sha256','-']);
  assert.equal(audio.stderr.trim(),'');return{frames,audio:audio.stdout.trim()};
};
for(const entry of cases){
  const item={label:entry.label,result:'running',source_report:resolve(entry.sourceReport)};report.cases.push(item);await save();
  try{
    const previous=JSON.parse(await readFile(entry.sourceReport,'utf8')),manifest=previous.manifest||previous.download.meta;
    const input=entry.inputFile||previous.download.video,output=join(root,entry.label+'.webm');
    item.original_video=resolve(input);item.original_manifest=previous.download.manifest;item.video=output;
    const originalHash=await digest(input),before=await probe(input);
    let baseline;
    if(entry.inputFile){
      // Native capture contains container tags the existing remuxer omits.
      // Compare those against a preserve-only control, and report the loss
      // separately from decoder configuration and timestamp repair.
      item.preserve_control=join(root,entry.label+'-preserve.webm');
      await remuxRecordingFile(input,item.preserve_control);
      baseline=await probe(item.preserve_control);
    }
    item.before_strict_decode=await strict(input);
    const began=performance.now(),cpu=process.cpuUsage();
    item.remux=await remuxRecordingFile(input,output,{timestampPolicy:report.policy,maxShiftMs:report.max_allowed_shift_ms});
    const used=process.cpuUsage(cpu);item.remux_wall_ms=performance.now()-began;item.remux_cpu_ms=(used.user+used.system)/1000;
    const after=await probe(output);
    const decoderTracks=p=>p.streams.map(t=>Object.fromEntries(['index','codec_name','codec_type','width','height','channels','extradata_hash'].filter(k=>k in t).map(k=>[k,t[k]])));
    assert.deepEqual(decoderTracks(after),decoderTracks(before),'Decoder configuration changed');
    assert.deepEqual(after.streams,(baseline||before).streams,'Timestamp repair changed track metadata beyond existing remux behavior');
    if(baseline)item.native_container_tags={before:before.streams.map(t=>t.tags||{}),after:after.streams.map(t=>t.tags||{}),same_as_preserve_only_control:true};
    item.tracks=[];item.adjustments=[];
    for(const track of before.streams){
      const b=before.packets.filter(p=>p.stream_index===track.index),a=after.packets.filter(p=>p.stream_index===track.index);
      assert.equal(a.length,b.length,'Encoded frame/sample count changed');
      let equal=0;
      for(let i=0;i<a.length;i++){
        const old=b[i],actual=a[i];assert.equal(actual.data_hash,old.data_hash,'Encoded payload changed');
        assert.deepEqual(actual.side_data_list,old.side_data_list,'Packet side data changed');
        if(i&&b[i].dts_time===b[i-1].dts_time)equal++;
        const shift=Math.round((Number(actual.pts_time)-Number(old.pts_time))*1000000)/1000;
        assert.equal(actual.pts_time,actual.dts_time,'Unexpected presentation/decode reordering');
        if(track.codec_type==='audio')assert.deepEqual(actual,old,'Audio packet or timing changed');
        else if(shift){assert(shift>0&&shift<=2);assert.equal(old.pts_time,b[i-1].pts_time,'A distinct native timestamp moved');
          item.adjustments.push({packet:i,from_ms:Number(old.pts_time)*1000,to_ms:Number(actual.pts_time)*1000,shift_ms:shift});}
        if(i)assert(Number(actual.dts_time)>Number(a[i-1].dts_time),'Export timestamps must strictly increase');
      }
      assert.equal(a.at(-1).pts_time,b.at(-1).pts_time,'Final native timestamp changed');
      item.tracks.push({type:track.codec_type,packets:a.length,before_equal_timestamps:equal,after_equal_timestamps:0,
        payloads_and_side_data_unchanged:true,final_timestamp_unchanged:true,audio_timestamps_unchanged:track.codec_type==='audio'?true:undefined});
    }
    assert.equal(item.adjustments.length,item.remux.timestamp_repair.repaired_packets);
    item.after_strict_decode=await strict(output);assert(item.after_strict_decode.pass,'Strict unchanged-clock decode failed');
    console.log(entry.label,'remuxed',item.adjustments.length,'adjustments; comparing all decoded frames/audio');await save();
    const original=await decodedHashes(input,true),repaired=await decodedHashes(output,false);
    assert.deepEqual(repaired,original,'Decoded pixels or audio samples changed');
    item.decoded={video_frames:repaired.frames.length,all_frame_hashes_identical:true,audio_pcm_sha256:repaired.audio,
      all_audio_samples_identical:true,comparison:'Only original discarded framehash output gets setpts; repaired file decodes on its own native clock.'};
    assert.equal(originalHash,await digest(input),'Original recording was modified');item.original_file_unchanged=true;
    item.manifest=join(root,entry.label+'.json');
    const sidecar=structuredClone(manifest);
    sidecar.export={...sidecar.export,bytes:item.remux.bytes,name:entry.label+'.webm',timestamp_repair:item.remux.timestamp_repair};
    assert.deepEqual(sidecar.bookmarks,manifest.bookmarks);item.bookmark_events_and_targets_unchanged=true;
    item.bookmark_count=manifest.bookmarks.length;item.unavailable_bookmarks=manifest.bookmarks.filter(b=>b.seek_status==='unavailable').length;
    await writeFile(item.manifest,JSON.stringify(sidecar,null,2),{flag:'wx'});
    item.result='pass';console.log(entry.label,'PASS',item.decoded.video_frames,'decoded frames');
  }catch(e){item.result='fail';item.error=e.stack;console.error(entry.label,e.stack);}
  await save();
}
report.result=report.cases.every(c=>c.result==='pass')?'pass':'fail';await save();
if(report.result!=='pass')process.exitCode=1;
