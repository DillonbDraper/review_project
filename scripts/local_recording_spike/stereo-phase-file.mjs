// Reads one saved recording (never modifies it) and reports pilot L/R phase over
// time. Usage: node stereo-phase-file.mjs FILE [stepSeconds] [freq,freq,...]
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {stereoPilot,interleavedStereo} from './stereo-phase.mjs';
const [file,stepArg='30',freqArg='440,660,770,880,990,1100,220,280,330']=process.argv.slice(2);
if(!file)throw Error('Usage: stereo-phase-file.mjs FILE [stepSeconds] [frequencies]');
const step=Number(stepArg),frequencies=freqArg.split(',').map(Number),run=promisify(execFile);
const probe=JSON.parse((await run('ffprobe',['-v','error','-show_entries','format=duration','-of','json',file])).stdout);
const duration=Number(probe.format.duration),rows=[];
for(let at=Math.min(5,duration/2);at<duration-1;at+=step){
 const {stdout}=await run('ffmpeg',['-v','error','-ss',String(at),'-i',file,'-t','1','-vn','-ac','2','-ar','48000','-f','f32le','pipe:1'],{encoding:'buffer',maxBuffer:1<<24});
 const {left,right}=interleavedStereo(new Uint8Array(stdout));if(left.length<24000)continue;
 rows.push({at_s:at,pilots:Object.fromEntries(frequencies.map(f=>[f,stereoPilot(left,right,f)]))});
}
console.log(JSON.stringify({file,duration_s:duration,step_s:step,rows},null,1));
