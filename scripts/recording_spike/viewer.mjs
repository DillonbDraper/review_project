const video=document.querySelector('#recording'),list=document.querySelector('#bookmarks');
const time=ms=>`${Math.floor(ms/60000)}:${(ms/1000%60).toFixed(2).padStart(5,'0')}`;
const bookmarks=await fetch('/artifacts/bookmarks.json').then(r=>r.json());
globalThis.recordingBookmarks=bookmarks;
function button(id,label,ms){
  // Seeking to the unrounded event can display the preceding 30-fps frame.
  // Use the first complete output frame after acceptance, retaining event time.
  const target=Math.ceil(ms*30/1000)*1000/30+.1;
  const el=document.createElement('button');el.id=id;el.textContent=label;el.dataset.recordingMs=target;el.dataset.eventMs=ms;
  el.addEventListener('click',()=>{
    video.pause();video.currentTime=target/1000;
    document.querySelector('#seek-status').textContent=`Recording ${time(ms)}`;
    list.querySelectorAll('[aria-current]').forEach(e=>e.removeAttribute('aria-current'));
    el.setAttribute('aria-current','true');
  });return el;
}
for(const item of bookmarks){
  const li=document.createElement('li'),name=document.createElement('strong'),body=document.createElement('p');
  name.textContent=item.sender;body.textContent=item.body;li.append(name,body);
  li.append(button('message-'+item.id,'Posted · '+time(item.recording_ms),item.recording_ms));
  if(item.drawing_started_ms!==null){
    li.append(button('drawing-start-'+item.id,'Drawing began · '+time(item.drawing_started_ms),item.drawing_started_ms));
    for(const [i,ms] of item.drawing_visits_ms.slice(1).entries())li.append(button(`drawing-visit-${item.id}-${i}`,'Revisited · '+time(ms),ms));
    const source=document.createElement('small');source.textContent='Source position '+time(item.source_seconds*1000);li.append(source);
  }
  list.append(li);
}
fetch('/artifacts/report.json').then(r=>r.json()).then(r=>{
  document.querySelector('#results').textContent=`${r.result.toUpperCase()} · ${r.bookmark_checks?.length||0} measured seeks · ${r.composition?.duration_seconds?.toFixed(1)} seconds recorded`;
}).catch(()=>{});
