// Snapshot the current renderer's external class paint styles. The replay's
// class rules are static for a source; cache them before per-frame serialization.
export function createReplaySvgSnapshotter(win,{width=960,height=540}={}){
  const paints=new Map(),colors=new Map(),probe=win.document.createElement('canvas');probe.width=probe.height=1;
  const colorContext=probe.getContext('2d',{willReadFrequently:true});
  const color=value=>{
    if(value==='none'||value.startsWith('url('))return value;
    if(colors.has(value))return colors.get(value);
    if(!win.CSS.supports('color',value))throw Error('Unsupported replay paint color');
    colorContext.clearRect(0,0,1,1);colorContext.fillStyle=value;colorContext.fillRect(0,0,1,1);
    const[r,g,b,a]=colorContext.getImageData(0,0,1,1).data;
    const out=a===255?'#'+[r,g,b].map(n=>n.toString(16).padStart(2,'0')).join(''):`rgba(${r},${g},${b},${a/255})`;
    colors.set(value,out);return out;
  };
  return function snapshot(source,{normalizeTransforms=true}={}){
    const svg=source.cloneNode(true);svg.setAttribute('xmlns','http://www.w3.org/2000/svg');
    svg.setAttribute('width',String(width));svg.setAttribute('height',String(height));svg.style.width=width+'px';svg.style.height=height+'px';
    if(!svg.hasAttribute('fill'))svg.setAttribute('fill','black');if(!svg.hasAttribute('stroke'))svg.setAttribute('stroke','none');
    const originals=[...source.querySelectorAll('[class]')],copies=[...svg.querySelectorAll('[class]')];
    for(let i=0;i<originals.length;i++){
      const node=originals[i],key=[node.localName,node.getAttribute('class'),node.getAttribute('fill'),node.getAttribute('stroke'),node.getAttribute('style')].join('|');
      let paint=paints.get(key);
      if(!paint){const s=win.getComputedStyle(node);paint={fill:color(s.fill),stroke:color(s.stroke),strokeWidth:s.strokeWidth,fillOpacity:s.fillOpacity,strokeOpacity:s.strokeOpacity};paints.set(key,paint);}
      Object.assign(copies[i].style,paint);
    }
    if(normalizeTransforms)for(const node of [svg,...svg.querySelectorAll('[style]')])if(node.style.transform){
      if(node.style.transform!=='scaleY(-1)'||node.hasAttribute('transform'))throw Error('Unsupported replay CSS transform');
      node.setAttribute('transform','scale(1 -1)');node.style.removeProperty('transform');
    }
    return svg;
  };
}
