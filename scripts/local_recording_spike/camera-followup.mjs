// Diagnose the replacement fixture's first uncalibrated frame without deleting
// or reclassifying the original failed freshness measurement as an exact pass.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,reopen,evaluate,output} from './harness.mjs';
import {command} from '../recording_spike/compose.mjs';
const path=join(output,'soak.json'),report=JSON.parse(await readFile(path,'utf8')),b=await connect();
try{
  const bad=report.bookmark_checks.filter(c=>c.camera_markers_ms.slice(0,report.participants).some(ms=>Math.abs(ms-c.encoded_recording_ms)>=1500));
  const tab=await reopen(b,report.download);report.camera_fixture_warnings=[];
  for(const c of bad){
    const replacement=report.events.find(e=>e.action.includes('fresh guest joins'));
    assert(replacement&&c.event_ms>=replacement.at_seconds*1000&&c.event_ms<replacement.at_seconds*1000+60000);
    assert(c.camera_markers_ms.includes(0),'Expected an uncalibrated first fixture frame');
    const target=(c.presented_ms+750)/1000;
    const after=await evaluate(tab,`new Promise(resolve=>{
      const v=document.getElementById('local-preview');const callback=(_,m)=>{
        if(Math.abs(m.mediaTime-${target})>.15){v.requestVideoFrameCallback(callback);return;}
        const canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720;const ctx=canvas.getContext('2d');ctx.drawImage(v,0,0);
        const d=ctx.getImageData(0,0,1280,720).data,decode=(x,y,cell)=>{let n=0;for(let bit=0;bit<20;bit++){const k=(y*1280+x+bit*cell)*4;if(d[k]+d[k+1]+d[k+2]>384)n+=2**bit;}return n*10;};
        resolve({presented_ms:m.mediaTime*1000,encoded_recording_ms:decode(5,710,10),camera_markers_ms:[0,1,2,3,4].map(i=>decode(996,i*144+6,8))});
      };v.requestVideoFrameCallback(callback);v.currentTime=${target};
    })`);
    assert(after.camera_markers_ms.slice(0,report.participants).every(ms=>Math.abs(ms-after.encoded_recording_ms)<1500));
    report.camera_fixture_warnings.push({original:c,after_750_ms:after,
      meaning:'Replacement fixture enabled capture before its clock was calibrated. Its initial zero marker is retained as a warning; subsequent recorded camera clocks are fresh.'});
  }
  for(const c of report.bookmark_checks){const mark=report.manifest.bookmarks.find(m=>'local-bookmark-'+m.id===c.id);
    assert(Math.abs(c.source_seconds-mark.source_seconds)<.5);
    if(report.continuous_source)assert(Math.abs(c.source_seconds-c.encoded_recording_ms/1000)<2);}
  report.decode=(await command('ffmpeg',['-v','error','-i',report.download.video,'-fps_mode:v','passthrough','-enc_time_base:v','demux','-f','null','-'])).stderr;assert.equal(report.decode.trim(),'');
  report.video_packets=JSON.parse((await command('ffprobe',['-v','error','-select_streams','v:0','-count_packets','-show_entries','stream=nb_read_packets','-of','json',report.download.video])).stdout).streams[0].nb_read_packets;
  report.result=bad.length?'complete-with-export-fix-and-fixture-warning':'pass-after-export-fix';delete report.error;
}catch(error){report.result='followup-fail';report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(path,JSON.stringify(report,null,2));await b.close();}
console.log('Camera followup:',report.result);
