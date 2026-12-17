// Independent verification against the native MediaRecorder bytes, before any
// remuxer touches them. Only the test driver uses FFprobe/FFmpeg.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {connect,page,evaluate,until,output,app} from './harness.mjs';
import {command} from '../recording_spike/compose.mjs';

assert.equal(process.env.PERSISTENT_HOST,'1');
const input=process.env.INTEGRITY_INPUT_REPORT||join(output,'soak.json');
const sourceReport=JSON.parse(await readFile(input,'utf8'));
const selected=process.env.INTEGRITY_CASE_INDEX===undefined?null:sourceReport.cases[Number(process.env.INTEGRITY_CASE_INDEX)];
const original=selected?{manifest:selected.manifest,download:{video:selected.video}}:sourceReport;
assert(original.manifest&&original.download);
const browser=await connect(),report={date:new Date().toISOString(),input_report:input,result:'fail',
  scope:'Native committed MediaRecorder bytes versus Mediabunny export; per-track encoded packet hashes, PTS, DTS and Opus metadata'};
try{
  let host;
  if(browser.kind!=='firefox')host=await page(browser,{lab:true,persistent:true});
  else{
    // Each Firefox harness page has its own isolated container. Find the saved
    // journal only within this dedicated test profile's existing containers.
    const contexts=(await browser.send('browser.getUserContexts')).userContexts;
    contexts.sort((a,b)=>Number(b.userContext===sourceReport.user_context)-Number(a.userContext===sourceReport.user_context));
    for(const {userContext} of contexts){
      const {context}=await browser.send('browsingContext.create',{type:'tab',userContext});
      const candidate={browser,context};browser.tabs.push(candidate);
      await browser.send('browsingContext.navigate',{context,url:app+'/__local_recording/',wait:'complete'});
      await until(()=>evaluate(candidate,'!!globalThis.LocalRecordingLab'),'journal reader ready');
      if(await evaluate(candidate,`!!(await LocalRecordingLab.store.get(${JSON.stringify(original.manifest.id)}))`)){
        host=candidate;report.user_context=userContext;break;
      }
      await browser.send('browsingContext.close',{context});
    }
    assert(host,'Native journal not found in the dedicated Firefox containers');
  }
  const folder=browser.kind==='firefox'&&process.env.FIREFOX_DOWNLOAD_DIR?resolve(process.env.FIREFOX_DOWNLOAD_DIR):join(output,browser.kind==='firefox'?'downloads':'native-journal');await mkdir(folder,{recursive:true});
  if(browser.kind!=='firefox')await browser.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:folder});
  const name=`native-${original.manifest.id}.webm`,path=join(folder,name);
  report.native=await evaluate(host,`(async()=>{
    const store=LocalRecordingLab.store,meta=await store.get(${JSON.stringify(original.manifest.id)});
    if(!meta?.chunks)throw Error('Native journal not available in the persistent test profile');
    const dir=await navigator.storage.getDirectory(),handle=await dir.getFileHandle(${JSON.stringify(name)},{create:true}),writer=await handle.createWritable();
    let bytes=0;
    try{
      for(let i=0;i<meta.chunks;i++){
        const blob=await store.chunk(meta.id,i);if(!blob||blob.size>8*1024*1024)throw Error('Missing or oversized native chunk');
        const data=await blob.arrayBuffer();await writer.write(data);bytes+=data.byteLength;
      }
      await writer.close();
    }catch(error){await writer.abort();throw error;}
    const a=document.createElement('a');a.href=URL.createObjectURL(await handle.getFile());a.download=${JSON.stringify(name)};a.click();
    return {chunks:meta.chunks,bytes};
  })()`);
  await until(async()=>{try{return (await stat(path)).size===report.native.bytes;}catch{return false;}},'native journal download',60000);
  const inspect=async file=>JSON.parse((await command('ffprobe',['-v','error','-show_streams','-show_packets','-show_data_hash','sha256',
    '-show_entries','stream=index,codec_name,codec_type,extradata_hash:packet=stream_index,pts_time,dts_time,data_hash,side_data_list','-of','json',file])).stdout);
  const before=await inspect(path),after=await inspect(original.download.video);report.tracks=[];
  assert.equal(after.streams.length,before.streams.length,'No native track may disappear');
  for(const track of before.streams){
    const other=after.streams.find(t=>t.codec_type===track.codec_type&&t.codec_name===track.codec_name);assert(other);
    const b=before.packets.filter(p=>p.stream_index===track.index),a=after.packets.filter(p=>p.stream_index===other.index);
    assert.equal(a.length,b.length,'No complete native packet may disappear');
    let sideDataDifferences=0;
    for(let i=0;i<a.length;i++){
      assert.equal(a[i].data_hash,b[i].data_hash,'Encoded packet bytes changed');
      assert.equal(a[i].pts_time,b[i].pts_time,'Native PTS changed');assert.equal(a[i].dts_time,b[i].dts_time,'Native DTS changed');
      if(JSON.stringify(a[i].side_data_list)!==JSON.stringify(b[i].side_data_list))sideDataDifferences++;
    }
    report.tracks.push({type:track.codec_type,codec:track.codec_name,packets:a.length,all_packet_hashes_match:true,
      all_pts_and_dts_match:true,side_data_differences:sideDataDifferences,
      decoder_config_hash_matches:track.extradata_hash===other.extradata_hash});
    assert.equal(sideDataDifferences,0,'Native packet side data changed');
    assert.equal(track.extradata_hash,other.extradata_hash,'Native decoder configuration changed');
  }
  report.native.path=path;report.result='pass';
}catch(error){report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(output,'journal-integrity.json'),JSON.stringify(report,null,2));await browser.close();}
console.log('Native journal integrity:',report.result);
