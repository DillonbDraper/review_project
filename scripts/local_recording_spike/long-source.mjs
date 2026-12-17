// Original generated input: 31 minutes, avoiding hidden-tab UI seeks in a soak.
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {ffmpeg} from '../recording_spike/compose.mjs';
const output=process.env.LOCAL_RECORDING_OUTPUT;if(!output)throw Error('Set LOCAL_RECORDING_OUTPUT');await mkdir(output,{recursive:true});
const bars=["drawbox=x=0:y=0:w=320:h=18:color=black:t=fill"];
for(let bit=0;bit<20;bit++)bars.push(`drawbox=x=${bit*16}:y=0:w=16:h=18:color=white:t=fill:enable='eq(mod(floor(floor(t*30)/${2**bit}),2),1)'`);
bars.push("drawtext=text='ORIGINAL LONG TEST %{pts\\:hms}':x=20:y=40:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.7");
const result=await ffmpeg(['-f','lavfi','-i','testsrc2=size=640x360:rate=30:duration=1860',
  '-f','lavfi','-i','sine=frequency=220:sample_rate=48000:duration=1860','-vf',bars.join(','),
  '-c:v','libx264','-preset','ultrafast','-crf','32','-pix_fmt','yuv420p','-c:a','aac','-b:a','96k','-ac','2',
  '-movflags','+faststart',join(output,'fixture.mp4')]);
console.log('Generated 31-minute original fixture in',Math.round(result.wall_ms/1000),'seconds');
