// Packet cadence alone can pass while repeated source pictures stay choppy.
// Count changes in the fixture's saved source-frame barcode, including loops.
export function sourceCadence(times,counters,begin,end){
 if(times.length!==counters.length||end<=begin)throw Error('Invalid source cadence interval');
 let previous,distinct=0,frames=0;
 for(let i=0;i<times.length;i++)if(times[i]>=begin&&times[i]<end){
  const current=counters[i];if(!frames||current!==previous)distinct++;
  previous=current;frames++;
 }
 return {frames,distinct_source_frames:distinct,distinct_source_fps:distinct*1000/(end-begin)};
}
