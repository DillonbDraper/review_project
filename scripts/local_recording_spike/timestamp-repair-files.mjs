// Node-only experiment driver. The shared remuxer remains browser compatible.
import {open,unlink} from 'node:fs/promises';
import {resolve} from 'node:path';
import {remuxWebM} from './mediabunny-remux.mjs';

export async function remuxRecordingFile(input,path,options){
  if(resolve(input)===resolve(path))throw Error('Never overwrite the original recording');
  const source=await open(input,'r');let destination;
  try{
    destination=await open(path,'wx');
    const {size}=await source.stat();let offset=0;
    return await remuxWebM({size,async read(start,length){
      if(length>1024*1024)throw Error('Read exceeds bounded file window');
      const data=new Uint8Array(length),{bytesRead}=await source.read(data,0,length,start);
      if(bytesRead!==length)throw Error('Unexpected source EOF');return data;
    }},{async seek(at){offset=at;},async write(data){
      // FileHandle writes may be partial.
      let written=0;
      while(written<data.length){const {bytesWritten}=await destination.write(data,written,data.length-written,offset);
        if(!bytesWritten)throw Error('Incomplete file write');written+=bytesWritten;offset+=bytesWritten;}
    },truncate:n=>destination.truncate(n)},options);
  }catch(error){if(destination)await unlink(path).catch(()=>{});throw error;}
  finally{await source.close();await destination?.close();}
}
