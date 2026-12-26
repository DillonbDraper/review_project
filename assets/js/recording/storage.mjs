import {ChunkSource,remuxWebM} from './mediabunny-remux.mjs';
import {bookmarkFrames,recordingBookmarks} from './bookmarks.mjs';
const request=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
const complete=tx=>new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Storage transaction aborted'));});
export class LocalStore {
  async open(database){
    const req=indexedDB.open(database,1);
    req.onupgradeneeded=()=>{req.result.createObjectStore('recordings',{keyPath:'id'});req.result.createObjectStore('chunks',{keyPath:['recordingId','index']});};
    this.db=await request(req);return this;
  }
  async save(meta){const tx=this.db.transaction('recordings','readwrite');const done=complete(tx);tx.objectStore('recordings').put(meta);await done;}
  async commit(meta,index,blob){
    const tx=this.db.transaction(['recordings','chunks'],'readwrite',{durability:'strict'}),done=complete(tx);
    tx.objectStore('chunks').add({recordingId:meta.id,index,blob});tx.objectStore('recordings').put(meta);await done;
  }
  async get(id){return request(this.db.transaction('recordings').objectStore('recordings').get(id));}
  async list(){return request(this.db.transaction('recordings').objectStore('recordings').getAll());}
  async chunk(id,index){return (await request(this.db.transaction('chunks').objectStore('chunks').get([id,index])))?.blob;}
  async finalize(id,{interrupted=false}={}){
    const meta=await this.get(id);if(!meta?.chunks)throw Error('No saved chunks to recover');
    if(!navigator.storage?.getDirectory)throw Error('Video export requires the origin private file system');
    const extension=meta.mime.startsWith('video/mp4')?'mp4':'webm';
    const directory=await navigator.storage.getDirectory(),name=`review-${meta.id}.${extension}`;
    const handle=await directory.getFileHandle(name,{create:true}),writer=await handle.createWritable();
    let durationMs=interrupted?meta.saved_through_ms:meta.duration_ms;
    const {frames,observe}=bookmarkFrames(meta.bookmarks);
    let written=0,remux;
    try{
      if(extension==='webm'){
        const source=await ChunkSource.open(meta.chunks,index=>this.chunk(id,index));
        remux=await remuxWebM(source,writer,{timestampPolicy:meta.timestamp_policy??'preserve',onVideoTime:observe});written=remux.bytes;durationMs=remux.duration_ms;
      }else{
        if(interrupted)throw Error('Interrupted MP4 recovery is not supported; retain the saved chunks');
        for(let index=0;index<meta.chunks;index++){
          const blob=await this.chunk(id,index);if(!blob)throw Error('Missing recording chunk '+index);
          await writer.write(blob);written+=blob.size;
        }
      }
      await writer.close();
    }catch(error){
      // A failed close may already have invalidated the stream.
      try{await writer.abort();}catch{}
      throw error;
    }
    const captureEndMs=meta.capture_duration_ms??meta.duration_ms??meta.saved_through_ms;
    const result={...meta,status:interrupted?'recovered':meta.status,duration_ms:durationMs,capture_duration_ms:captureEndMs,
      bookmarks:recordingBookmarks(meta.bookmarks,{durationMs,lastVideoMs:remux?.last_video_ms??durationMs,captureEndMs,interrupted,fps:meta.quality?.fps||30,frames}),
      export:{name,bytes:written,interrupted,remux,
        container_seek_index:remux?.container_seek_index||'native MP4; unchanged'}};
    await this.save(result);return {file:await handle.getFile(),manifest:result};
  }
}
