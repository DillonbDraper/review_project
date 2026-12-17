// Detached, PID-recorded jobs used only by this research session.
import {spawn} from 'node:child_process';
import {openSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const [kind,folder]=process.argv.slice(2),root=resolve(folder);await mkdir(root,{recursive:true});
let cmd,args;
if(kind==='xvfb'){cmd='Xvfb';args=[':103','-screen','0','1920x1440x24','-nolisten','tcp'];}
else if(kind==='window-manager'){cmd='/nix/store/0zsblbgpf76s35jqrd41ncs8k7vs0cdy-python3-3.14.8-env/bin/python3';args=['scripts/local_recording_spike/private-window-manager.py'];}
else if(kind==='firefox'||kind==='limited-firefox'){
 cmd='firefox';args=['--no-remote','--profile',join(root,'profile'),'--remote-debugging-port','9283','about:blank'];
 if(kind==='limited-firefox'){args=['--user','--scope','--quiet','--unit=recording-modest-firefox-20261130','-p','CPUQuota=400%','-p','MemoryMax=3G','taskset','-c','0-3',cmd,...args];cmd='systemd-run';}
}
else if(kind==='pulse'){cmd='/nix/store/7r4f7r1xv1ssm3kh3518ldgdnp5w3lkf-pulseaudio-17.0/bin/pulseaudio';args=['--daemonize=no','--exit-idle-time=-1','--use-pid-file=no','--disable-shm=yes','--realtime=no','--no-cpu-limit','-n','--file=/tmp/review-recording-ff-20261130/research.pa'];}
else if(kind==='server'){cmd='direnv';args=['exec','.','mix','run','--no-start','--no-halt','scripts/local_recording_spike/server.exs'];}
else if(kind==='limited-chrome'){
 cmd='systemd-run';args=['--user','--scope','--quiet','--unit=recording-modest-chrome-20261130','-p','CPUQuota=200%','-p','MemoryMax=2G','taskset','-c','16-17','google-chrome',
 '--user-data-dir='+join(root,'chrome-profile'),'--remote-debugging-port=9284','--no-first-run','--no-default-browser-check','--autoplay-policy=no-user-gesture-required','--auto-select-tab-capture-source-by-title=Local recording lab','about:blank'];
}else throw Error('Unknown owned research job');
const fd=openSync(join(root,kind+'.log'),'a',0o600),child=spawn(cmd,args,{env:process.env,detached:true,stdio:['ignore',fd,fd]});child.unref();await writeFile(join(root,kind+'.pid'),String(child.pid));console.log(kind,child.pid);
