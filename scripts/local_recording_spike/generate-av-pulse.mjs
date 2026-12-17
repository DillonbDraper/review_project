import {command} from '../recording_spike/compose.mjs';
// Usage: node generate-av-pulse.mjs OUTPUT [seconds=24] [crf=18]
// Long fixtures (A/V sync over a long session) use a higher CRF to stay small;
// pulse geometry, frame barcode and the 220-Hz beep are identical.
const [path,secondsArg='24',crfArg='18']=process.argv.slice(2);if(!path)throw Error('Provide the owned fixture output');
const seconds=Number(secondsArg),crf=Number(crfArg);
if(!(seconds>=4&&seconds<=7200)||!(crf>=0&&crf<=51))throw Error('Invalid duration or CRF');
const filters=['drawbox=x=0:y=0:w=320:h=18:color=black:t=fill'];
for(let b=0;b<20;b++)filters.push(`drawbox=x=${b*16}:y=0:w=16:h=18:color=white:t=fill:enable='eq(mod(floor(floor(t*30)/${2**b}),2),1)'`);
filters.push("drawbox=x=0:y=300:w=640:h=60:color=black:t=fill","drawbox=x=0:y=300:w=640:h=60:color=white:t=fill:enable='lt(mod(t,2),0.133333)'","drawtext=text='OWNED A/V PULSE FIXTURE':x=20:y=40:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.7");
await command('ffmpeg',['-v','error','-y','-f','lavfi','-i',`testsrc2=size=640x360:rate=30:duration=${seconds}`,'-f','lavfi','-i',`aevalsrc=if(lt(mod(t\\,2)\\,0.133333)\\,0.12*sin(2*PI*220*t)\\,0):s=48000:d=${seconds}`,
 '-vf',filters.join(','),'-c:v','libx264','-preset','veryfast','-crf',String(crf),'-pix_fmt','yuv420p','-c:a','aac','-ac','2','-movflags','+faststart',path]);
console.log(path);
