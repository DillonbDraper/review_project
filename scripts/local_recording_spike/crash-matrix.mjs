// Deliberate process crashes of the dedicated, verified 9254 synthetic profile.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {copyFile,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {connect,until,output} from './harness.mjs';
const report={date:new Date().toISOString(),result:'running',cases:[],scope:'Solo capture; dedicated 9254 normal-profile Chrome process SIGKILL at different strict-commit counts; local browser remux after restart. Five-person capture is verified separately.'};
assert.equal(process.env.PERSISTENT_HOST,'1');
async function runner(args,env){
  const child=spawn(process.execPath,['scripts/local_recording_spike/crash-recovery.mjs',...args],{env:{...process.env,...env},stdio:'inherit'});
  await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Crash-test child exited '+code)));});
}
async function restart(){
  const child=spawn('google-chrome-stable',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',
    '--remote-debugging-address=127.0.0.1','--remote-debugging-port=9254',
    '--user-data-dir='+resolve('tmp/local-recording-spike/chrome'),'--autoplay-policy=no-user-gesture-required','--mute-audio','about:blank'],{stdio:'ignore'});
  child.unref();
  await until(async()=>{try{return (await fetch('http://127.0.0.1:9254/json/version')).ok;}catch{return false;}},'dedicated test browser restart');
}
try{
  try{await fetch('http://127.0.0.1:9254/json/version').then(r=>{assert(r.ok);});}catch{await restart();}
  for(const chunks of [1,2,7]){
    await runner(['--interrupt'],{CRASH_CHUNKS:String(chunks)});
    await restart();await runner([],{CRASH_CHUNKS:String(chunks)});
    const result=JSON.parse(await readFile(join(output,'crash-recovery.json'),'utf8'));
    await copyFile(join(output,'crash-recovery.json'),join(output,`crash-recovery-${chunks}.json`));
    report.cases.push(result);assert.equal(result.result,'pass',result.error||result.decode);
    assert.equal(result.after.chunks,result.before.chunks);
    await writeFile(join(output,'crash-matrix.json'),JSON.stringify(report,null,2));
  }
  report.result='pass';
}catch(error){report.result='fail';report.error=error.stack;console.error(error.stack);process.exitCode=1;}
finally{await writeFile(join(output,'crash-matrix.json'),JSON.stringify(report,null,2));}
console.log('Crash matrix:',report.result);
