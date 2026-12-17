// Actual solo application renderer, all supported stages and public replays.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {join,resolve} from 'node:path';
import {connect,page,start,stop,download,clickRoom,room,evaluate,until,delay,output,setFiles} from './harness.mjs';
import {command} from '../recording_spike/compose.mjs';
const browser=await connect(),report={date:new Date().toISOString(),browser:browser.version,result:'fail',cases:[]};
try{
 const host=await page(browser,{lab:true,persistent:true});await until(()=>room(host,"document.getElementById('room-panel')?.dataset.ready==='true'"),'solo workspace');
 const sources=[...['unranked_game1','doubles','FodPlatforms'],...[2,3,8,28,31,32].map(n=>resolve('tmp/local-recording-spike/source-adapters-20261129/replays',`stage-${n}.slp`))];
 for(const name of sources){
  const old=await room(host,'ReviewPlaybackNative.read()?.video_id');await clickRoom(host,'upload-replay');
  await until(()=>room(host,"document.getElementById('replay-dialog')?.open"),'replay dialog');
  await room(host,"(()=>{const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){this.id='matrix-replay';document.getElementById(this.id)?.remove();document.body.append(this);HTMLInputElement.prototype.click=original;}else original.call(this);};})()");
  await clickRoom(host,'choose-replay');const path=name.startsWith('/')?name:join(output,name+'.slp');
  if(!name.startsWith('/'))await writeFile(path,gunzipSync(await readFile(`test/fixtures/slippi/${name}.slp.gz`)));
  await setFiles(host,'matrix-replay',[path],true);
  await until(()=>room(host,`ReviewPlaybackNative.read()?.ready&&ReviewPlaybackNative.read().video_id!==${JSON.stringify(old)}`),'replay ready',60000);
  await start(host,[]);await clickRoom(host,'video-play-pause');await delay(2200);
  await evaluate(host,`LocalRecordingLab.recorder.bookmark('probe',${JSON.stringify(name)})`);await delay(200);
  await clickRoom(host,'video-play-pause');
  await until(()=>room(host,'ReviewPlaybackNative.read().state===2||ReviewPlaybackNative.read().state===0'),'paused canonical frame');
  const canonical=await evaluate(host,`(async()=>{
    const r=LocalRecordingLab.recorder,shot=await r.adapter.snapshot();
    const win=document.getElementById('workspace').contentWindow;
    const {createReplaySvgSnapshotter}=await import('/__local_recording/svg-snapshot.mjs');
    const svg=createReplaySvgSnapshotter(win)(win.ReviewPlaybackNative.captureReplayFrame().svg,{normalizeTransforms:false});
    const a=document.createElement('canvas'),b=document.createElement('canvas');a.width=b.width=960;a.height=b.height=540;
    const ac=a.getContext('2d'),bc=b.getContext('2d');ac.fillStyle=bc.fillStyle='#f8fafc';ac.fillRect(0,0,960,540);bc.fillRect(0,0,960,540);
    ac.drawImage(shot.image,0,0);const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'})),image=new Image();
    try{image.src=url;await image.decode();bc.drawImage(image,0,0);}finally{URL.revokeObjectURL(url);image.src='';}
    const x=ac.getImageData(0,0,960,540).data,y=bc.getImageData(0,0,960,540).data;let sum=0,changed=0;
    for(let i=0;i<x.length;i+=4){let d=0;for(let c=0;c<3;c++){const e=Math.abs(x[i+c]-y[i+c]);sum+=e;d+=e;}if(d>90)changed++;}
    return {frame:shot.frame_index,rgb_mae:sum/(960*540*3),materially_different_fraction:changed/(960*540),native_png:b.toDataURL('image/png').split(',')[1],canvg_png:a.toDataURL('image/png').split(',')[1]};
  })()`);
  const prefix=join(output,'canonical-'+report.cases.length);await writeFile(prefix+'-native.png',Buffer.from(canonical.native_png,'base64'));await writeFile(prefix+'-canvg.png',Buffer.from(canonical.canvg_png,'base64'));delete canonical.native_png;delete canonical.canvg_png;
  assert(canonical.rgb_mae<15,'Canvg differs materially from the native SVG reference: '+JSON.stringify(canonical));
  const m=await stop(host);assert.equal(m.status,'complete',m.error);const saved=await download(host);
  const image=await command('ffmpeg',['-v','error','-ss','1','-i',saved.video,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{binary:true});
  let dark=0;for(let y=32;y<500;y++)for(let x=0;x<960;x++){const i=(y*1280+x)*3;if(image.stdout[i]+image.stdout[i+1]+image.stdout[i+2]<450)dark++;}
  assert(dark>1000,'Missing stage/character geometry');
  report.cases.push({name,canonical,id:m.source_id,frames:m.stats.frames,mean_paint_wall_ms:m.stats.paint_cpu_ms/m.stats.frames,dark_geometry_pixels:dark,
   video:saved.video,manifest:saved.manifest,source_samples:m.source_samples.length});console.log('PASS',name);
 }
 // Replacing the source while recording must stop at the boundary, not silently
 // put pixels from another replay under the first source's bookmarks.
 await start(host,[]);await delay(1200);
 await room(host,"ReviewPlaybackNative.clear()");
 await until(()=>evaluate(host,'!LocalRecordingLab.recorder.active'),'source release stops recording');
 report.release=await evaluate(host,'LocalRecordingLab.recorder.meta.stop_reason');
 report.result='pass';
}catch(e){report.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{await writeFile(join(output,'slippi-matrix.json'),JSON.stringify(report,null,2));await browser.close();}
