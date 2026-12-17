// Fixed for one recording: changing dimensions requires a separate export.
export function recordingQuality({profile='720p30',readback='full',sourceOnly=false}={}){
 const profiles={'720p30':[1280,720,30],'720p24':[1280,720,24],'540p30':[960,540,30],'540p24':[960,540,24]};
 if(!profiles[profile])throw Error('Unsupported research recording profile');
 if(!['full','tiny'].includes(readback))throw Error('Unsupported reference readback mode');
 const [width,height,fps]=profiles[profile],scale=height/720;
 return Object.freeze({profile,readback,width,height,fps,scale,sourceWidth:sourceOnly?width:960*scale,sourceHeight:sourceOnly?height:540*scale,
  minimumEncodedFps:fps===30?24:22});
}
