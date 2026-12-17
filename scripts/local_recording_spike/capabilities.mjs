import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {connect,page,evaluate,output} from './harness.mjs';
const browser=await connect();
try{
  const tab=await page(browser,{lab:true});
  const result=await evaluate(tab,`(async()=>{
    const report={mediaRecorder:LocalRecordingLab.formats,opfs:!!navigator.storage?.getDirectory,
      filePicker:typeof showSaveFilePicker==='function',videoEncoder:typeof VideoEncoder==='function',audioEncoder:typeof AudioEncoder==='function',encoders:[]};
    for(const codec of ['vp8','vp09.00.31.08','avc1.42001E']){
      const item={kind:'video',codec};report.encoders.push(item);
      try{
        if(typeof VideoEncoder!=='function'){item.supported=false;continue;}
        const config={codec,width:640,height:360,bitrate:1000000,framerate:30};
        item.supported=(await VideoEncoder.isConfigSupported(config)).supported;if(!item.supported)continue;
        let chunks=0,bytes=0;const errors=[];
        const encoder=new VideoEncoder({output:chunk=>{chunks++;bytes+=chunk.byteLength;},error:e=>errors.push(e.message)});
        encoder.configure(config);const c=document.createElement('canvas');c.width=640;c.height=360;const ctx=c.getContext('2d');
        for(let i=0;i<30;i++){ctx.fillStyle=i%2?'#76c59a':'#163424';ctx.fillRect(0,0,640,360);const frame=new VideoFrame(c,{timestamp:Math.round(i*1000000/30)});encoder.encode(frame,{keyFrame:i===0});frame.close();}
        await encoder.flush();encoder.close();Object.assign(item,{chunks,bytes,errors});
      }catch(e){item.error=e.name+': '+e.message;}
    }
    for(const codec of ['opus','mp4a.40.2']){
      const item={kind:'audio',codec};report.encoders.push(item);
      try{
        if(typeof AudioEncoder!=='function'){item.supported=false;continue;}
        const config={codec,sampleRate:48000,numberOfChannels:2,bitrate:128000};
        item.supported=(await AudioEncoder.isConfigSupported(config)).supported;if(!item.supported)continue;
        let chunks=0,bytes=0;const errors=[];
        const encoder=new AudioEncoder({output:chunk=>{chunks++;bytes+=chunk.byteLength;},error:e=>errors.push(e.message)});encoder.configure(config);
        const pcm=new Float32Array(96000);for(let i=0;i<48000;i++)pcm[i]=pcm[i+48000]=Math.sin(2*Math.PI*440*i/48000)*.1;
        const data=new AudioData({format:'f32-planar',sampleRate:48000,numberOfFrames:48000,numberOfChannels:2,timestamp:0,data:pcm});
        encoder.encode(data);data.close();await encoder.flush();encoder.close();Object.assign(item,{chunks,bytes,errors});
      }catch(e){item.error=e.name+': '+e.message;}
    }
    return report;
  })()`);
  await writeFile(join(output,'capabilities.json'),JSON.stringify({date:new Date().toISOString(),browser:browser.version,...result},null,2));
  console.log(JSON.stringify(result,null,2));
}finally{await browser.close();}
