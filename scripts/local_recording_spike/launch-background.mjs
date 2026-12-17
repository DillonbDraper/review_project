// Keep only explicitly requested local test jobs alive independently of a
// terminal attachment; PIDs and logs make cleanup concrete and reviewable.
import {spawn} from 'node:child_process';
import {openSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const [kind,folder]=process.argv.slice(2),root=resolve(folder);await mkdir(root,{recursive:true});
let command,args;
if(kind==='chrome'||kind==='chrome-headed'){
 command='google-chrome';args=[...(kind==='chrome'?['--headless=new']:[]),'--user-data-dir='+join(root,'chrome-profile'),'--remote-debugging-port='+(process.env.CHROME_DEBUG_PORT||'9273'),'--no-first-run','--no-default-browser-check','--autoplay-policy=no-user-gesture-required',...(kind==='chrome-headed'?['--auto-select-tab-capture-source-by-title=Local recording lab']:[]),'about:blank'];
}else if(['soak','singles','monitor','setup'].includes(kind)){
 command=process.execPath;args=['scripts/local_recording_spike/'+({soak:'source-harness',singles:'singles-harness',monitor:'soak-memory',setup:'watch-room-setup'}[kind])+'.mjs'];
}else throw Error('Use chrome, soak, monitor or setup');
if(['soak','singles','monitor','setup'].includes(kind)){
 const endpoint=process.env.CHROME_DEBUG_URL||'http://127.0.0.1:9273';let ready=false;
 for(let n=0;n<100;n++){try{const r=await fetch(endpoint+'/json/version');if(r.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,150));}
 if(!ready)throw Error('Test browser endpoint is not ready');
}
const log=join(root,kind+'.log'),fd=openSync(log,'a',0o600),child=spawn(command,args,{cwd:process.cwd(),env:process.env,detached:true,stdio:['ignore',fd,fd]});
child.unref();await writeFile(join(root,kind+'.pid'),String(child.pid));console.log({kind,pid:child.pid,log});
