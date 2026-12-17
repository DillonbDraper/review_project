// Keep device enumeration from closing and immediately reopening an OS input.
// Ownership transfers only after the user explicitly chooses a device ID.
export function loopbackInput(mediaDevices,capture=constraints=>mediaDevices.getUserMedia(constraints)){
 let probe=null;
 const raw={echoCancellation:false,noiseSuppression:false,autoGainControl:false};
 const stop=stream=>stream?.getTracks().forEach(track=>track.stop());
 const close=()=>{stop(probe);probe=null;};
 return {
  async list(){
   try{
    let devices=await mediaDevices.enumerateDevices();
    if(!devices.some(d=>d.kind==='audioinput'&&d.label)){
     probe||=await capture({audio:raw});devices=await mediaDevices.enumerateDevices();
    }
    return devices.filter(d=>d.kind==='audioinput');
   }catch(error){close();throw error;}
  },
  async take(deviceId){
   if(!deviceId)throw Error('Choose an OS playback loopback input');
   const prior=probe;probe=null;
   if(prior?.getAudioTracks().some(t=>t.readyState==='live'&&t.getSettings().deviceId===deviceId))return prior;
   try{return await capture({audio:{...raw,deviceId:{exact:deviceId}}});}
   finally{stop(prior);}
  },close,
 };
}
