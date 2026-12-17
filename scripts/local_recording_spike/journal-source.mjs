// Only offsets/sizes are retained for all chunks; one bounded read window and
// transient Blob ranges hold media. No whole-recording ArrayBuffer/Blob array.
export class ChunkSource {
  static async open(count,get){
    const source=new ChunkSource();source.entries=[];source.get=get;source.size=0;
    for(let index=0;index<count;index++){
      const blob=await get(index);if(!blob)throw Error('Missing recording chunk '+index);
      source.entries.push({index,start:source.size,end:source.size+blob.size});source.size+=blob.size;
    }
    return source;
  }
  async load(start,length){
    if(start<0||length<0||start+length>this.size)throw Error('Read outside recording');
    let low=0,high=this.entries.length;
    while(low<high){const mid=(low+high)>>1;if(this.entries[mid].end<=start)low=mid+1;else high=mid;}
    const bytes=new Uint8Array(length),end=start+length;
    for(let i=low;i<this.entries.length&&this.entries[i].start<end;i++){
      const e=this.entries[i],blob=await this.get(e.index);
      const from=Math.max(start,e.start),to=Math.min(end,e.end);
      // Materialize bounded bytes instead of composing IndexedDB Blob references.
      // Long compositions triggered Chrome's BlobRegistry bad-reference kill.
      this.activeBlob=blob;
      if(blob.size>8*1024*1024)throw Error('Journal chunk exceeds the capture queue limit');
      const buffer=await blob.arrayBuffer();
      bytes.set(new Uint8Array(buffer,from-e.start,to-from),from-start);
      this.activeBlob=null;
    }
    return bytes;
  }
  async read(start,length){
    if(length>1048576)throw Error('Read exceeds the bounded byte window');
    // Mediabunny's per-track packet iterators may prefetch concurrently. Return
    // this request's own window even if another request updates the shared cache.
    let window=this.window,windowAt=this.windowAt;
    if(!window||start<windowAt||start+length>windowAt+window.length){
      windowAt=start;window=await this.load(start,Math.min(1048576,this.size-start));
      this.windowAt=windowAt;this.window=window;
    }
    return window.subarray(start-windowAt,start-windowAt+length);
  }
}

