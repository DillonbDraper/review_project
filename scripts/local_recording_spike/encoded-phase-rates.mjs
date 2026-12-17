// Independent saved-packet cadence; never substitute painted-frame counters.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {command} from '../recording_spike/compose.mjs';
const path=process.env.SOURCE_REPORT;assert(path,'Set SOURCE_REPORT');
const r=JSON.parse(await readFile(path,'utf8'));
const times=JSON.parse((await command('ffprobe',['-v','error','-select_streams','v:0','-show_packets','-show_entries','packet=pts_time','-of','json',r.download.video])).stdout).packets.map(p=>Number(p.pts_time)*1000);
const rates=r.phases.map(p=>{
 const begin=p.begin_ms??p.samples[0].at,end=p.end_ms??p.samples.at(-1).at;
 assert(end>begin);
 return {name:p.label||p.name,begin_ms:begin,end_ms:end,encoded_fps:times.filter(t=>t>=begin&&t<end).length*1000/(end-begin)};
});
const out={input:path,result:rates.every(p=>p.encoded_fps>24)?'pass':'quality-fail',encoded_fps:times.length*1000/r.manifest.duration_ms,rates};
await writeFile(join(dirname(path),'encoded-phase-rates.json'),JSON.stringify(out,null,2));console.log(out.result,JSON.stringify(rates));
if(out.result!=='pass')process.exitCode=1;
