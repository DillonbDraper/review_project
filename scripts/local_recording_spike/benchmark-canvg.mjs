import{writeFile}from'node:fs/promises';import{SpikeBrowser}from'../lib/spike_browser.mjs';
const source=await SpikeBrowser.connect('chrome');const t=(await source.send('Target.getTargets')).targetInfos.find(t=>t.title==='Local recording lab');const{sessionId}=await source.send('Target.attachToTarget',{targetId:t.targetId,flatten:true});
const svg=await source.evaluate({session:sessionId},"(()=>{const s=document.getElementById('workspace').contentWindow.ReviewPlaybackNative.captureReplayFrame().svg.cloneNode(true);s.setAttribute('xmlns','http://www.w3.org/2000/svg');s.setAttribute('width','960');s.setAttribute('height','540');s.style.width='960px';s.style.height='540px';return new XMLSerializer().serializeToString(s);})()");source.socket.close();
process.env.CHROME_DEBUG_URL='http://127.0.0.1:9271';const b=await SpikeBrowser.connect('chrome');const{targetId}=await b.send('Target.createTarget',{url:'http://localhost:4498/__local_recording/'});const{sessionId:session}=await b.send('Target.attachToTarget',{targetId,flatten:true});
await new Promise(r=>setTimeout(r,1500));
const bundle=await (await import('node:fs/promises')).readFile('scripts/local_recording_spike/generated/canvg.mjs','utf8');
const results=await b.evaluate({session},`(async()=>{
 const text=${JSON.stringify(svg)},canvas=document.createElement('canvas');canvas.width=960;canvas.height=540;const ctx=canvas.getContext('2d'),results=[];
 const {Canvg}=await import('data:text/javascript;base64,'+btoa(${JSON.stringify(bundle)}));
 for(const mode of ['decode','load','bitmap','canvg']){
  const samples=[];let error;
  for(let i=0;i<24;i++){
   const url=URL.createObjectURL(new Blob([text],{type:'image/svg+xml'})),image=new Image(),a=performance.now();
   try{
    if(mode==='canvg'){const v=Canvg.fromString(ctx,text,{ignoreAnimation:true,ignoreMouse:true});await v.render();v.stop();}else if(mode==='decode'){image.src=url;await image.decode();}else await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=url;});
    const loaded=performance.now();let bitmap;if(mode==='bitmap')bitmap=await createImageBitmap(image);
    if(mode!=='canvg')ctx.drawImage(bitmap||image,0,0);const p=ctx.getImageData(0,0,1,1);bitmap?.close();
    samples.push({load_ms:loaded-a,total_ms:performance.now()-a});
   }catch(e){error=String(e);break;}finally{URL.revokeObjectURL(url);image.src='';}
  }
  results.push({mode,error,samples});
 }
 return results;
})()`);
await writeFile('tmp/local-recording-spike/source-adapters-20261129/svg-canvg-benchmark.json',JSON.stringify(results,null,2));console.log(results.map(r=>({mode:r.mode,error:r.error,mean:r.samples.reduce((n,s)=>n+s.total_ms,0)/r.samples.length,max:Math.max(...r.samples.map(s=>s.total_ms))})));await b.send('Target.closeTarget',{targetId});b.socket.close();
