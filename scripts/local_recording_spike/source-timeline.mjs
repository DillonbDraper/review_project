// Player-reported context, not a frame-accurate/ad-detection API. Preserve the
// independent recording clock through pauses, seeks and source replacement.
export function sourceTimeline({checkpointMs=10000,jumpSeconds=.75}={}){
 let previous,lastEntry=-Infinity;
 return (at,sample)=>{
  const ready=sample?.ready===true,s={source_id:sample?.video_id||null,ready,
   position:ready&&Number.isFinite(sample.position)?sample.position:null,
   state:ready?sample.state:null,rate:ready?(sample.playback_rate||1):null,
   muted:sample?.muted??null,volume:sample?.volume??null,blocked:!!sample?.blocked,error:sample?.error||null};
  if(!Number.isFinite(at)||at<0||previous&&at<previous.at)return null;
  let reason;
  if(!previous||s.source_id!==previous.s.source_id)reason='source';
  else if(['ready','state','rate','muted','volume','blocked','error'].some(k=>s[k]!==previous.s[k]))reason='state';
  else if(ready&&previous.s.position!==null){
   const expected=previous.s.position+(previous.s.state===1?(at-previous.at)/1000*previous.s.rate:0);
   if(Math.abs(s.position-expected)>jumpSeconds)reason='position-discontinuity';
  }
  if(!reason&&at-lastEntry>=checkpointMs)reason='checkpoint';
  previous={at,s};if(!reason)return null;lastEntry=at;
  return {recording_ms:at,reason,...s};
 };
}
