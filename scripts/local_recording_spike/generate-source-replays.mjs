// Owned synthetic format fixtures for source-capture research. Does not rewrite
// the committed parser corpus. Positions move within the renderer's world space.
import {writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const root=resolve(process.env.SOURCE_FIXTURES||'tmp/local-recording-spike/source-adapters-20261129/replays');await mkdir(root,{recursive:true});
const sizes=new Map([[0x36,320],[0x37,58],[0x38,33],[0x39,1],[0x3a,8]]);
const event=(code,b)=>Buffer.concat([Buffer.from([code]),b]);
function replay(stage,count){
 const table=Buffer.alloc(2+sizes.size*3);table[0]=0x35;table[1]=1+sizes.size*3;let at=2;for(const[c,n]of sizes){table[at]=c;table.writeUInt16BE(n,at+1);at+=3;}
 const start=Buffer.alloc(320);start.set([3,18,0,0]);start.writeUInt16BE(stage,18);
 for(let p=0;p<4;p++){start[101+p*36]=p<2?0:3;start[100+p*36]=p===0?14:19;}
 const parts=[table,event(0x36,start)];
 for(let n=0;n<count;n++){
  const head=Buffer.alloc(8);head.writeInt32BE(n-123);parts.push(event(0x3a,head));
  for(let p=0;p<2;p++){
   for(let nana=0;nana<=(p===0?1:0);nana++){
    const pre=Buffer.alloc(58);pre.writeInt32BE(n-123);pre[4]=p;pre[5]=nana;parts.push(event(0x37,pre));
    const b=Buffer.alloc(33);b.writeInt32BE(n-123);b[4]=p;b[5]=nana;b[6]=p===0?(nana?11:10):19;b.writeUInt16BE(14,7);
    b.writeFloatBE(Math.sin(n/30+p*2)*65+nana*6,9);b.writeFloatBE(10+Math.abs(Math.sin(n/17+p))*35,13);b.writeFloatBE(p?-1:1,17);b.writeFloatBE(n%180,21);b.writeFloatBE(60,25);b[32]=4;
    parts.push(event(0x38,b));
   }
  }
 }
 parts.push(event(0x39,Buffer.from([2])));const raw=Buffer.concat(parts),h=Buffer.from([123,85,3,114,97,119,91,36,85,35,108,0,0,0,0]);h.writeUInt32BE(raw.length,11);return Buffer.concat([h,raw,Buffer.from('}')]);
}
for(const stage of [2,3,8,28,31,32])await writeFile(join(root,`stage-${stage}.slp`),replay(stage,600));
if(process.env.SOURCE_LONG==='1')await writeFile(join(root,'long-1860s.slp'),replay(2,1860*60));
console.log(root);
