// One pending frame, one timer, no catch-up queue. A late acknowledgement starts
// the next due frame promptly instead of waiting for another interval boundary.
export function deadlineClock({send,interval=1000/30,now=()=>performance.now(),
  schedule=(fn,ms)=>setTimeout(fn,ms),cancel=id=>clearTimeout(id)}){
  let deadline=now(),pending=false,stopped=false,timer;
  const arm=()=>{timer=schedule(tick,Math.max(0,deadline-now()));};
  const tick=()=>{
    if(stopped||pending)return;
    if(now()<deadline){arm();return;}
    pending=true;deadline+=interval;send();
  };
  arm();
  return {
    ack(){if(stopped||!pending)return;pending=false;deadline=Math.max(deadline,now());arm();},
    stop(){stopped=true;cancel(timer);},
  };
}
