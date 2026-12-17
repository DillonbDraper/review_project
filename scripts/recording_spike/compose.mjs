import {spawn} from 'node:child_process';
import {writeFile,readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {FPS,frameAt,segments} from './timeline.mjs';

export function command(bin,args,{binary=false}={}){
  return new Promise((resolve,reject)=>{
    const start=performance.now(),child=spawn(bin,args,{stdio:['ignore','pipe','pipe']});
    const output=[],errors=[];
    child.stdout.on('data',data=>output.push(data));child.stderr.on('data',data=>errors.push(data));
    child.on('error',reject);
    child.on('exit',code=>{
      const stderr=Buffer.concat(errors).toString();
      if(code!==0)return reject(Error(`${bin} exited ${code}: ${stderr.slice(-6000)}`));
      resolve({stdout:binary?Buffer.concat(output):Buffer.concat(output).toString(),stderr,wall_ms:performance.now()-start});
    });
  });
}
export const ffmpeg=args=>command('ffmpeg',['-hide_banner','-loglevel','info','-nostdin','-y',...args]);
export async function probe(path){
  return JSON.parse((await command('ffprobe',['-v','error','-show_streams','-show_format','-of','json',path])).stdout);
}

export async function generateSource(path,{frequency=220,hue=0}={}){
  const bars=["drawbox=x=0:y=0:w=320:h=18:color=black:t=fill"];
  for(let bit=0;bit<20;bit++)bars.push(`drawbox=x=${bit*16}:y=0:w=16:h=18:color=white:t=fill:enable='eq(mod(floor(floor(t*30)/${2**bit}),2),1)'`);
  bars.push("drawtext=text='ORIGINAL TEST VIDEO %{pts\\:hms}':x=20:y=40:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.7");
  if(hue)bars.unshift('hue=h='+hue);
  await ffmpeg(['-f','lavfi','-i','testsrc2=size=640x360:rate=30:duration=30',
    '-f','lavfi','-i',`sine=frequency=${frequency}:sample_rate=48000:duration=30`,
    '-vf',bars.join(','),'-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p',
    '-c:a','aac','-ac','2','-movflags','+faststart',path]);
}

export async function compose(root,journal,media,renderOverlay){
  const sourceSegments=segments(journal),duration=frameAt(journal.duration_ms)/FPS;
  const inputs=['-i',join(root,'source.mp4')];
  for(const track of media)inputs.push('-i',join(root,track.name+'.webm'));
  const drawingEvents=new Map();
  for(const e of journal.events.filter(e=>e.type==='room_drawing'))drawingEvents.set(frameAt(e.recording_ms),e);
  const drawings=[...drawingEvents].sort((a,b)=>a[0]-b[0]);
  const concat=['ffconcat version 1.0'];
  for(let i=0;i<drawings.length;i++){
    const [frame,event]=drawings[i],stop=Math.min(frameAt(journal.duration_ms),drawings[i+1]?.[0]??frameAt(journal.duration_ms));
    if(stop<=frame)continue;
    const name=`drawing-${i}.png`;
    await writeFile(join(root,name),Buffer.from(await renderOverlay(event.payload.render_model),'base64'));
    concat.push(`file '${name}'`,'option framerate 30',`duration ${(stop-frame)/FPS}`);
  }
  concat.push(concat.filter(line=>line.startsWith('file ')).at(-1),'option framerate 30');
  await writeFile(join(root,'drawings.ffconcat'),concat.join('\n')+'\n');
  inputs.push('-f','concat','-safe','0','-i',join(root,'drawings.ffconcat'));

  const graph=[],count=sourceSegments.length;
  graph.push(`[0:v]split=${count}${sourceSegments.map((_,i)=>`[sv${i}]`).join('')}`);
  const playing=sourceSegments.filter(s=>s.playing).length;
  if(playing)graph.push(`[0:a]asplit=${playing}${Array.from({length:playing},(_,i)=>`[sa${i}]`).join('')}`);
  let audioIndex=0;
  for(const [i,s] of sourceSegments.entries()){
    const trim=s.playing?`trim=start=${s.source_seconds}:duration=${s.duration}`:
      `trim=start=${s.source_seconds},trim=end_frame=1,tpad=stop_mode=clone:stop_duration=${s.duration}`;
    graph.push(`[sv${i}]${trim},setpts=PTS-STARTPTS,fps=${FPS},trim=end_frame=${s.frames},setpts=N/(${FPS}*TB)[v${i}]`);
    graph.push(s.playing?
      `[sa${audioIndex++}]atrim=start=${s.source_seconds}:duration=${s.duration},asetpts=PTS-STARTPTS,apad,atrim=duration=${s.duration}[a${i}]`:
      `anullsrc=r=48000:cl=stereo,atrim=duration=${s.duration}[a${i}]`);
  }
  graph.push(`${sourceSegments.map((_,i)=>`[v${i}][a${i}]`).join('')}concat=n=${count}:v=1:a=1[source][sourceaudio]`);
  graph.push(`[source]pad=960:360:0:0:color=black[base]`);
  graph.push(`[${media.length+1}:v]fps=30,format=rgba[ink]`);
  graph.push('[base][ink]overlay=x=0:y=0:eof_action=pass:repeatlast=0[drawn]');
  const trackTimings=[];
  for(const [i,track] of media.entries()){
    const metadata=await probe(join(root,track.name+'.webm'));
    const video=metadata.streams.find(s=>s.codec_type==='video'),audio=metadata.streams.find(s=>s.codec_type==='audio');
    // Preserve the container's A/V relationship and the measured start request.
    // Chunk delivery times and chunk counts are deliberately not used as clocks.
    const videoOffset=track.start_ms/1000+Number(video.start_time||0);
    const audioOffset=track.start_ms/1000+Number(audio.start_time||0);
    trackTimings.push({name:track.name,start_request_ms:track.start_ms,
      video_container_start_ms:Number(video.start_time||0)*1000,audio_container_start_ms:Number(audio.start_time||0)*1000});
    graph.push(`[${i+1}:v]scale=320:180,setpts=PTS-STARTPTS+${videoOffset}/TB[cam${i}]`);
    graph.push(`[${i+1}:a]asetpts=PTS-STARTPTS,aresample=48000,adelay=${Math.round(audioOffset*1000)}:all=1[voice${i}]`);
    graph.push(`[${i===0?'drawn':`withcam${i-1}`}][cam${i}]overlay=x=640:y=${i*180}:eof_action=pass:repeatlast=0[withcam${i}]`);
  }
  graph.push(`[sourceaudio]${media.map((_,i)=>`[voice${i}]`).join('')}amix=inputs=${media.length+1}:duration=longest:normalize=1,atrim=duration=${duration}[mix]`);
  const graphPath=join(root,'composition.ffgraph');await writeFile(graphPath,graph.join(';\n'));
  const result=await ffmpeg(['-benchmark',...inputs,'-filter_complex_script',graphPath,
    '-map',`[withcam${media.length-1}]`,'-map','[mix]','-t',String(duration),'-r','30',
    '-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-threads','2',
    '-c:a','aac','-ar','48000','-ac','2','-movflags','+faststart',join(root,'session.mp4')]);
  await writeFile(join(root,'ffmpeg.log'),result.stderr);
  const match=result.stderr.match(/utime=([\d.]+)s stime=([\d.]+)s rtime=([\d.]+)s/);
  const rss=result.stderr.match(/maxrss=(\d+)KiB/);
  return {segments:sourceSegments,track_timings:trackTimings,duration_seconds:duration,
    render_wall_ms:result.wall_ms,render_cpu_seconds:match?Number(match[1])+Number(match[2]):null,
    render_peak_rss_kib:rss?Number(rss[1]):null,
    output_bytes:(await stat(join(root,'session.mp4'))).size,probe:await probe(join(root,'session.mp4'))};
}

export async function browserResources(browser){
  const {processInfo}=await browser.send('SystemInfo.getProcessInfo');
  const processes=await Promise.all(processInfo.map(async p=>{
    let rss=null;
    try{rss=Number((await readFile(`/proc/${p.id}/status`,'utf8')).match(/^VmRSS:\s+(\d+)/m)?.[1]||0);}catch{}
    return {type:p.type,cpu_seconds:p.cpuTime,rss_kib:rss};
  }));
  return {processes,cpu_seconds:processes.reduce((n,p)=>n+p.cpu_seconds,0),
    summed_rss_kib:processes.reduce((n,p)=>n+(p.rss_kib||0),0)};
}

export async function verifyAudio(root,marks){
  const results=[];
  for(const [label,mark] of [['playing',marks.find(m=>m.body.startsWith('Opening'))],['paused',marks.find(m=>m.body.startsWith('Discussing'))]]){
    const {stdout}=await command('ffmpeg',['-v','error','-ss',String(mark.recording_ms/1000+.4),'-i',join(root,'session.mp4'),
      '-t','0.6','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{binary:true});
    const samples=new Float32Array(stdout.buffer.slice(stdout.byteOffset,stdout.byteOffset+stdout.byteLength));
    const amplitude=frequency=>{
      let real=0,imaginary=0;
      for(let i=0;i<samples.length;i++){
        const angle=2*Math.PI*frequency*i/48000;
        real+=samples[i]*Math.cos(angle);imaginary+=samples[i]*Math.sin(angle);
      }
      return 2*Math.hypot(real,imaginary)/samples.length;
    };
    results.push({label,source_220hz:amplitude(220),host_440hz:amplitude(440),guest_660hz:amplitude(660)});
  }
  return results;
}
