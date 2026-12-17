import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,page,createRoom,guest,devices,start,chat,download,reopen,verifyBookmarks,evaluate,until,output} from './harness.mjs';
import {probe,command} from '../recording_spike/compose.mjs';
assert.equal(process.env.PERSISTENT_HOST,'1','Use a normal, persistent test profile');
assert((process.env.CHROME_DEBUG_URL||'http://127.0.0.1:9254').endsWith(':9254'),'Crash testing is restricted to the dedicated 9254 profile');
const path=join(output,'crash-recovery.json'),browser=await connect();
const chunks=Number(process.env.CRASH_CHUNKS||4);assert(Number.isInteger(chunks)&&chunks>=1&&chunks<=60);
if(process.argv.includes('--interrupt')){
  // Isolate storage/crash semantics from conference tile readiness. Five-person
  // capture and peer replacement are exercised by the separate long soak.
  const {host}=await createRoom(browser),guests=[];await devices(host,guests);
  await start(host,guests);await chat(host,null,'Durable checkpoint before browser process termination.');
  await until(()=>evaluate(host,`LocalRecordingLab.recorder.meta.chunks>=${chunks}`),'committed chunks before process termination',90000);
  const before=await evaluate(host,'LocalRecordingLab.recorder.meta');
  const {processInfo}=await browser.send('SystemInfo.getProcessInfo'),pid=processInfo.find(p=>p.type==='browser').id;
  const commandLine=await readFile(`/proc/${pid}/cmdline`,'utf8');
  assert(commandLine.includes('/tmp/local-recording-spike/chrome')&&commandLine.includes('--remote-debugging-port=9254'),'Refusing to terminate an unrelated browser');
  await writeFile(path,JSON.stringify({date:new Date().toISOString(),browser:browser.version,result:'interrupted',before,
    scope:'SIGKILL of only the dedicated synthetic-media browser process; strict IndexedDB chunk commits'},null,2));
  process.kill(pid,'SIGKILL');browser.socket.close();console.log('Dedicated test browser interrupted after',before.chunks,'committed chunks');
}else{
  const report=JSON.parse(await readFile(path,'utf8'));
  try{
    const host=await page(browser,{lab:true,persistent:true});
    const after=await evaluate(host,`LocalRecordingLab.store.get(${JSON.stringify(report.before.id)})`);
    assert(after.chunks>=report.before.chunks);assert.equal(after.status,'recording');
    await evaluate(host,`document.getElementById('saved-recordings').value=${JSON.stringify(after.id)}`);
    await browser.click(host,'recover-local');await until(()=>evaluate(host,'!!LocalRecordingLab.recorder.exported'),'process-crash recovery export');
    const saved=await download(host),fresh=await reopen(browser,saved);
    report.after=after;report.manifest=saved.meta;report.probe=await probe(saved.video);
    report.bookmark_checks=await verifyBookmarks(fresh);
    const packets=JSON.parse((await command('ffprobe',['-v','error','-show_packets',
      '-show_entries','packet=stream_index,dts_time','-of','json',saved.video])).stdout).packets;
    report.packet_timing=[];
    for(const index of new Set(packets.map(p=>p.stream_index))){
      const times=packets.filter(p=>p.stream_index===index).map(p=>Number(p.dts_time));
      const nonincreasing=times.slice(1).filter((t,i)=>t<=times[i]).length;
      assert.equal(nonincreasing,0,'Nonincreasing encoded input DTS');
      report.packet_timing.push({stream:index,packets:times.length,nonincreasing_dts:nonincreasing});
    }
    report.decode=(await command('ffmpeg',['-v','error','-i',saved.video,'-fps_mode:v','passthrough',
      '-enc_time_base:v','demux','-f','null','-'])).stderr;
    report.result=report.decode.trim()?'partial':'pass';
    report.recovery_result=report.decode.trim()?'Playable committed prefix with decoder diagnostic':'Committed prefix remuxed, indexed, reopened and decoded cleanly';
    console.log('Recovered',after.chunks,'chunks after browser process restart;',report.result);
  }catch(error){report.result='fail';report.error=error.stack;console.error(error.stack);process.exitCode=1;}
  finally{await writeFile(path,JSON.stringify(report,null,2));await browser.close();}
}
