// Identical spatial sample locations; the small scratch canvas avoids reading
// the entire compositing surface back to CPU memory for 288 RGB samples.
export function referenceSampler(canvas,{mode='full',scale=1,sourceOnly=false}={}){
 const ctx=canvas.getContext('2d');let scratch,reader;
 const width=(sourceOnly?1280:960)*scale,height=(sourceOnly?720:540)*scale;
 const sampleX=x=>Math.floor((x+.5)*width/24);
 const sampleY=y=>Math.floor((32+(y+.5)*(sourceOnly?640:460)/12)*scale);
 if(mode==='tiny'){
  scratch=document.createElement('canvas');scratch.width=24;scratch.height=12;
  reader=scratch.getContext('2d',{willReadFrequently:true});reader.imageSmoothingEnabled=false;
 }else if(mode!=='full')throw Error('Unknown readback mode');
 return ()=>{
  const rgb=[];let pixels,bytes;
  if(reader){
   // Fractional nearest-neighbour downscales choose different tie pixels across
   // engines. Copy the exact legacy sample pixel instead of moving the grid.
   for(let y=0;y<12;y++)for(let x=0;x<24;x++)
    reader.drawImage(canvas,sampleX(x),sampleY(y),1,1,x,y,1,1);
   pixels=reader.getImageData(0,0,24,12).data;bytes=pixels.byteLength;
   for(let i=0;i<pixels.length;i+=4)rgb.push(pixels[i],pixels[i+1],pixels[i+2]);
  }else{
   pixels=ctx.getImageData(0,0,width,height).data;bytes=pixels.byteLength;
   for(let y=0;y<12;y++)for(let x=0;x<24;x++){
    const i=(sampleY(y)*width+sampleX(x))*4;
    rgb.push(pixels[i],pixels[i+1],pixels[i+2]);
   }
  }
  return {rgb,bytes};
 };
}
