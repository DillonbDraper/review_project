// Research instrumentation for display-capture cadence (RECORDING_GAPS item 1).
// It separates pictures the capture track delivers from pictures composition
// samples, so a 30-fps output cannot hide where repeated source images began.
// Research fixtures only: the barcode reader decodes the owned fixture's
// 20-bit frame counter (24-pixel cells on a 960-wide source pane).
export const fixtureBarcode={bits:20,cell:24,offset:12,row:12,paneWidth:960,paneHeight:540};
export function decodeBarcodeRow(data,{bits=20,cell=24,offset=12,scale=1,channels=4}={}){
 let n=0;
 for(let bit=0;bit<bits;bit++){const k=Math.floor((offset+bit*cell)*scale)*channels;if(data[k]+data[k+1]+data[k+2]>384)n+=2**bit;}
 return n;
}

// Bounded logs: [epoch_ms, presentedFrames, changed|null, barcode|null] per
// delivered frame and [epoch_ms, barcode|null] per composited snapshot.
// changed() reports whether a delivered picture differs from the previous one.
export function deliveryProbe(video,{limit=40000,readDelivered=null,changed=null,clock=()=>performance.timeOrigin+performance.now()}={}){
 const delivered=[],composited=[],listeners=new Set();let stopped=false;
 const push=(log,row)=>{log.push(row);if(log.length>limit)log.splice(0,log.length-limit);};
 const supported=typeof video.requestVideoFrameCallback==='function';
 const onFrame=(_now,meta)=>{
  if(stopped)return;
  let barcode=null,different=null;try{barcode=readDelivered?.()??null;}catch{barcode=null;}
  try{different=changed?.()??null;}catch{different=null;}
  push(delivered,[Math.round(clock()*10)/10,meta.presentedFrames??null,different,barcode]);
  for(const listener of listeners)listener({presentedFrames:meta.presentedFrames,changed:different});
  video.requestVideoFrameCallback(onFrame);
 };
 if(supported)video.requestVideoFrameCallback(onFrame);
 return {supported,
  composite(barcode){if(!stopped)push(composited,[Math.round(clock()*10)/10,barcode??null]);},
  onFrame(listener){listeners.add(listener);return()=>listeners.delete(listener);},
  log:()=>({basis:'requestVideoFrameCallback on the capture video; barcode is the owned fixture frame counter',supported,delivered:delivered.slice(),composited:composited.slice()}),
  stop(){stopped=true;listeners.clear();},
 };
}

// Interval statistics for one recording phase. Times are recording-relative ms.
export function deliveryCadence(rows,begin,end,{time=r=>r[0],barcode=r=>r.at(-1),presented=null}={}){
 if(end<=begin)throw Error('Invalid delivery interval');
 const inside=rows.filter(r=>time(r)>=begin&&time(r)<end),seconds=(end-begin)/1000;
 const codes=inside.map(barcode).filter(v=>v!==null&&v!==undefined);
 let distinct=0,previous;for(const code of codes){if(code!==previous)distinct++;previous=code;}
 // Gaps in the fixture counter between consecutive distinct pictures; a
 // looped clip restarts the counter, which is not counted as a skip.
 let skipped=0;previous=undefined;for(const code of codes){if(previous!==undefined&&code>previous+1&&code-previous<90)skipped+=code-previous-1;previous=code;}
 const out={callbacks:inside.length,callbacks_per_second:inside.length/seconds,decoded:codes.length,distinct_per_second:distinct/seconds,skipped_source_pictures:skipped};
 if(presented&&inside.length>1)out.presented_per_second=(presented(inside.at(-1))-presented(inside[0]))/((time(inside.at(-1))-time(inside[0]))/1000);
 return out;
}

// Rate of a cumulative counter between the first sample at/after begin and the
// last at/before end. Rows are [recording_ms, value]; null without two points.
export function counterRate(rows,begin,end){
 const inside=rows.filter(([t,v])=>t>=begin&&t<=end&&Number.isFinite(v));
 if(inside.length<2||inside.at(-1)[0]===inside[0][0])return null;
 return (inside.at(-1)[1]-inside[0][1])*1000/(inside.at(-1)[0]-inside[0][0]);
}
