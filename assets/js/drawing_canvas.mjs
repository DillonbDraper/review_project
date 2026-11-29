// Native Canvas/Path2D resources. Shapes, widths, fitting and selection rules
// are supplied by client-side Elixir, rather than reimplemented here.
export function createDrawingCanvas(host, env, config) {
  const canvas=env.document.createElement('canvas');
  canvas.id='drawing-canvas';canvas.className='drawing-canvas';
  canvas.setAttribute('aria-label','Drawing over paused media');host.append(canvas);
  const ctx=canvas.getContext('2d');let options=config,box,viewport='',cursorKey='',cache=new Map();
  const media=()=>env.document.querySelector('#video-player-host video, #slippi-scene');
  const reference=()=>{
    const el=media();if(!el)return null;
    return el.tagName.toLowerCase()==='video'?{width:el.videoWidth,height:el.videoHeight}:
      {width:el.viewBox.baseVal.width,height:el.viewBox.baseVal.height};
  };
  const layout=()=>{
    const el=media(),size=reference();
    if(!el||!size?.width||!size?.height){canvas.hidden=true;return null;}
    const bounds=el.getBoundingClientRect();
    box=options.fit({left:bounds.left,top:bounds.top,width:bounds.width,height:bounds.height},size.width,size.height);
    const origin=host.getBoundingClientRect(),ratio=env.devicePixelRatio||1;
    const next=`${box.width}:${box.height}`;if(next!==viewport){cache.clear();viewport=next;}
    Object.assign(canvas.style,{left:`${box.left-origin.left}px`,top:`${box.top-origin.top}px`,width:`${box.width}px`,height:`${box.height}px`});
    const w=Math.round(box.width*ratio),h=Math.round(box.height*ratio);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    canvas.hidden=!options.visible;canvas.style.pointerEvents=options.input?'auto':'none';
    canvas.dataset.input=String(!!options.input);
    const nextCursor=`${options.tool}:${box.height}`;
    if(nextCursor!==cursorKey){
      cursorKey=nextCursor;
      if(options.rules.tools[options.tool]?.erase){
        const cursor=options.cursor(box.height);
        canvas.style.cursor=`url("data:image/svg+xml,${encodeURIComponent(cursor.svg)}") ${cursor.hotspot} ${cursor.hotspot}, crosshair`;
      }else canvas.style.cursor='crosshair';
    }
    return box;
  };
  const build=shape=>{
    const lines=new env.Path2D(),dots=new env.Path2D(),hitDots=new env.Path2D();
    const width=box.height*shape.width/options.rules.reference_height;
    const hitWidth=box.height*(shape.width+2*shape.hit_padding)/options.rules.reference_height;
    for(const points of shape.paths){
      if(points.length===1){const [x,y]=points[0];
        dots.moveTo(x*box.width+width/2,y*box.height);dots.arc(x*box.width,y*box.height,width/2,0,Math.PI*2);
        hitDots.moveTo(x*box.width+hitWidth/2,y*box.height);hitDots.arc(x*box.width,y*box.height,hitWidth/2,0,Math.PI*2);
      }else if(points.length){
        lines.moveTo(points[0][0]*box.width,points[0][1]*box.height);
        for(const [x,y] of points.slice(1))lines.lineTo(x*box.width,y*box.height);
      }
    }
    return {...shape,lines,dots,hitDots,width,hitWidth};
  };
  const prepared=(shape,cacheable=true)=>{
    if(cacheable&&cache.has(shape.id))return cache.get(shape.id);
    const value=build(shape);if(cacheable)cache.set(shape.id,value);return value;
  };
  return {
    canvas,media,reference,
    configure(next){options=next;},
    invalidate(ids){cache=new Map([...cache].filter(([id])=>ids.has(id)));},
    point(event){return this.points([event])[0]??null;},
    points(events){const b=layout();return b?events.map(event=>[Math.max(0,Math.min(1,(event.clientX-b.left)/b.width)),Math.max(0,Math.min(1,(event.clientY-b.top)/b.height))]):[];},
    paint(elements,preview){
      if(!layout())return;
      const ratio=env.devicePixelRatio||1;ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,box.width,box.height);
      ctx.lineCap='round';ctx.lineJoin='round';
      for(const shape of [...elements,...(preview?[preview]:[])]){
        const p=prepared(shape,!shape.transient);
        ctx.globalCompositeOperation=shape.erase?'destination-out':'source-over';
        ctx.strokeStyle=shape.color;ctx.fillStyle=shape.color;ctx.lineWidth=p.width;
        ctx.stroke(p.lines);ctx.fill(p.dots);
      }
      ctx.globalCompositeOperation='source-over';
    },
    hit(elements,point){
      if(!layout())return null;
      ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.lineCap='round';ctx.lineJoin='round';
      const hits=elements.map(shape=>{const p=prepared(shape,!shape.transient);ctx.lineWidth=p.hitWidth;
        return {id:shape.id,erase:shape.erase,hit:ctx.isPointInStroke(p.lines,point[0]*box.width,point[1]*box.height)||ctx.isPointInPath(p.hitDots,point[0]*box.width,point[1]*box.height)};
      });
      ctx.restore();return options.select_hit(hits);
    },
    shape(stroke){
      const style=options.rules.tools[stroke.tool];
      const paths=style.endpoints&&stroke.points.length>1?
        options.arrow(stroke.points[0],stroke.points.at(-1),box.width,box.height):[stroke.points];
      return {...style,id:stroke.id,color:stroke.color,paths,transient:true};
    },
    remove(){cache.clear();canvas.remove();},
  };
}
