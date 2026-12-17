import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join} from 'node:path';
export async function auditFirefoxBudget(output){
 if(process.env.FIREFOX_COMPAT_RUNNER!=='1')return null;
 const python='/nix/store/0zsblbgpf76s35jqrd41ncs8k7vs0cdy-python3-3.14.8-env/bin/python3';
 const rows=[];
 for(const [script,args]of [['quality-affinity.py',['firefox',join(output,'affinity-capture-end.json')]],['firefox-fixture-affinity.py',[output,join(output,'fixture-affinity-capture-end.json')]]]){
  try{const result=await promisify(execFile)(python,['scripts/local_recording_spike/'+script,...args]);rows.push({script,pass:true,stdout:result.stdout});}
  catch(error){rows.push({script,pass:false,error:error.stderr||error.message});}
 }
 return {pass:rows.every(r=>r.pass),checks:rows};
}
