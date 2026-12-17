// Opt-in repair for the millisecond VP8 timeline emitted by native WebM capture.
// Buffer only a bounded equal-timestamp run plus its following packet. Never
// move a later, distinct timestamp or drop a prediction-dependent encoded frame.
export async function* repairVideoTimestamps(iterator,stats,{maxShiftMs=2}={}){
  if(!Number.isInteger(maxShiftMs)||maxShiftMs<1||maxShiftMs>5)
    throw Error('Timestamp repair bound must be an integer between 1 and 5 ms');
  Object.assign(stats,{policy:'bounded-video-ms-v1',tick_ms:1,max_allowed_shift_ms:maxShiftMs,
    repaired_packets:0,repaired_runs:0,max_shift_ms:0,packets:0});
  const tick=packet=>{
    const ms=packet.timestamp*1000,n=Math.round(ms);
    if(!Number.isSafeInteger(n)||n<0||Math.abs(ms-n)>1e-5)
      throw Error('Timestamp repair requires nonnegative millisecond video timestamps');
    return n;
  };
  let current=await iterator.next();
  while(!current.done){
    const at=tick(current.value),run=[current.value];
    let next=await iterator.next();
    while(!next.done&&tick(next.value)===at){
      if(run.length>=maxShiftMs+1)throw Error('Equal timestamp run exceeds bounded repair');
      run.push(next.value);next=await iterator.next();
    }
    if(!next.done&&tick(next.value)<at)throw Error('Backwards video timestamp cannot be repaired');
    if(run.length>1){
      if(next.done||at+run.length-1>=tick(next.value))
        throw Error('Insufficient room before the next video timestamp for bounded repair');
      stats.repaired_runs++;
    }
    for(let i=0;i<run.length;i++){
      stats.packets++;
      if(i){stats.repaired_packets++;stats.max_shift_ms=Math.max(stats.max_shift_ms,i);}
      yield i?run[i].clone({timestamp:(at+i)/1000}):run[i];
    }
    current=next;
  }
}
