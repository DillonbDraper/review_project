// App-owned calibration strips outside the source rectangle. No iframe access.
const colors=[[255,0,0],[0,255,0],[0,0,255],[255,0,255],[0,255,255],[255,255,0],[255,255,255],[0,0,0]];
export const tagCell=6,tagHeight=12;
export function cropPatterns(token){return [0,1,2,3].map(c=>[colors[c],colors[6],...Array.from(token).slice(0,4).map(v=>colors[v%8]),colors[7],colors[c]]);}
const near=(data,w,x,y,color)=>{
 if(x<0||y<0)return false;const i=(Math.round(y)*w+Math.round(x))*4;
 return i>=0&&i+2<data.length&&color.every((v,c)=>Math.abs(data[i+c]-v)<38);
};
function matches(data,w,h,tag,p,scale){
 if(p.x<0||p.y<0||p.x+48*scale>w||p.y+12*scale>h)return false;
 return tag.every((color,i)=>near(data,w,p.x+(i+.5)*tagCell*scale,p.y+5*scale,color)&&near(data,w,p.x+(i+.5)*tagCell*scale,p.y+8*scale,color));
}
export function verifyTaggedCrop(data,w,h,patterns,crop){
 return crop?.width===w&&crop?.height===h&&patterns.every((p,i)=>matches(data,w,h,p,crop.tags[i],crop.scale));
}
export function findTaggedCrop(data,w,h,patterns,{aspect,scales=[]}={}){
 for(const scale of [...new Set([...scales.filter(s=>s>.25&&s<4),1,.5,.75,1.25,1.5,2])]){
  const tags=[];
  for(const tag of patterns){
   let found;
   outer:for(let y=0;y<h-12*scale;y+=2)for(let x=0;x<w-48*scale;x+=2){
    if(!near(data,w,x+3*scale,y+5*scale,tag[0]))continue;
    const p={x,y};if(matches(data,w,h,tag,p,scale)){
     let left=Math.round(x+3*scale),top=Math.round(y+5*scale);
     while(left>0&&near(data,w,left-1,Math.round(y+5*scale),tag[0]))left--;
     while(top>0&&near(data,w,Math.round(x+3*scale),top-1,tag[0]))top--;
     const aligned={x:Math.round(left-scale),y:Math.round(top-2*scale)};
     // CSS zoom and YUV conversion can move the first fully saturated edge by
     // one pixel. Keep the full pattern checks while resolving that rounding.
     for(const dy of [0,-1,1,-2,2])for(const dx of [0,-1,1,-2,2]){
      const precise={x:aligned.x+dx,y:aligned.y+dy};
      if(matches(data,w,h,tag,precise,scale)){found=precise;break outer;}
     }
    }
   }
   if(!found)break;tags.push(found);
  }
  if(tags.length!==4)continue;
  const [tl,tr,bl,br]=tags,tolerance=4*scale;
  if(Math.abs(tl.y-tr.y)>tolerance||Math.abs(bl.y-br.y)>tolerance||Math.abs(tl.x-bl.x)>tolerance||Math.abs(tr.x-br.x)>tolerance)continue;
  const x=tl.x,y=tl.y+12*scale,width=tr.x+48*scale-x,height=bl.y-y;
  if(width<100||height<60||aspect&&Math.abs(width/height-aspect)>.06)continue;
  return {x,y,w:width,h:height,width:w,height:h,scale,tags};
 }
 return null;
}
// Layout moves (scroll, UI above the player) translate the region without
// resizing it. A translated candidate is only a prediction: callers must
// re-verify all four nonce markers before compositing from it.
export function translateCrop(crop,dx,dy){
 const x=Math.round(dx),y=Math.round(dy);
 if(!crop||!Number.isFinite(x)||!Number.isFinite(y))return null;
 const tags=crop.tags.map(t=>({x:t.x+x,y:t.y+y}));
 if(tags.some(t=>t.x<0||t.y<0||t.x+48*crop.scale>crop.width||t.y+12*crop.scale>crop.height))return null;
 return {...crop,x:crop.x+x,y:crop.y+y,tags};
}
