// Small synthetic format fixtures. No game assets or private replay data.
import {writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
const sizes=new Map([[0x36,320],[0x37,58],[0x38,33],[0x39,1],[0x3a,8],[0x3b,37],[0x3f,9]]);
const event=(code,payload)=>Buffer.concat([Buffer.from([code]),payload]);
const start=()=>{const b=Buffer.alloc(320);b.set([3,18,0,0]);b.writeUInt16BE(2,18);for(let i=0;i<4;i++)b[101+36*i]=i<2?0:3;b[100]=14;b[136]=19;return event(0x36,b);};
const frame=(code,n)=>{const b=Buffer.alloc(sizes.get(code));b.writeInt32BE(n-123);return b;};
const pre=(n,i,nana=0)=>{const b=frame(0x37,n);b[4]=i;b[5]=nana;return event(0x37,b);};
const post=(n,i,character,nana=0,x=n)=>{const b=frame(0x38,n);b[4]=i;b[5]=nana;b[6]=character;b.writeUInt16BE(14,7);b.writeFloatBE(x,9);b.writeFloatBE(1,17);b.writeFloatBE(60,25);b[32]=4;return event(0x38,b);};
const simulation=(n,x=n)=>[event(0x3a,frame(0x3a,n)),pre(n,0),pre(n,0,1),pre(n,1),post(n,0,10,0,x),post(n,0,11,1,x+2),post(n,1,n===0?7:19,0,x+10)];
const table=Buffer.alloc(2+sizes.size*3);table[0]=0x35;table[1]=1+sizes.size*3;let at=2;for(const [c,n] of sizes){table[at]=c;table.writeUInt16BE(n,at+1);at+=3;}
const container=events=>{const raw=Buffer.concat([table,...events,event(0x39,Buffer.from([2]))]);const h=Buffer.from([123,85,3,114,97,119,91,36,85,35,108,0,0,0,0]);h.writeUInt32BE(raw.length,11);return Buffer.concat([h,raw,Buffer.from('}')]);};
const platform=(n,height)=>{const b=frame(0x3f,n);b[4]=1;b.writeFloatBE(height,5);return event(0x3f,b);};
const item=frame(0x3b,1);item.writeUInt16BE(6,4);
const valid=[start(),...simulation(0),...simulation(1),platform(1,30),event(0x3b,item),...simulation(1,50),platform(1,40),...simulation(2,60)];
const write=(name,b)=>writeFileSync(`test/fixtures/slippi/${name}.slp.gz`,gzipSync(b));
const good=container(valid);write('synthetic-rollback-characters',good);
const badPlayer=container([start(),pre(0,4),post(0,4,7)]);write('invalid-player',badPlayer);
const badFloat=container([start(),pre(0,0),post(0,0,7,0,Infinity),pre(0,1),post(0,1,19)]);write('invalid-required-float',badFloat);
const badFrame=container([start(),pre(2_000_000_000,0)]);write('invalid-frame-allocation',badFrame);
const badCharacter=container([start(),pre(0,0),post(0,0,255),pre(0,1),post(0,1,19)]);write('unsupported-character',badCharacter);
const overlong=Buffer.from(good);overlong.writeUInt32BE(0x7fffffff,11);write('invalid-container-allocation',overlong);
const truncated=Buffer.from(good);truncated.writeUInt16BE(1,17+2*3+1);write('invalid-event-bounds',truncated);
if(process.env.LONG_REPLAY_FRAMES){
 const count=Number(process.env.LONG_REPLAY_FRAMES);
 if(!Number.isInteger(count)||count<1||count>216000)throw Error('Choose 1..216000 synthetic frames');
 const events=[start()];for(let n=0;n<count;n++)events.push(...simulation(n,n%100));
 writeFileSync('/tmp/review-replay-long.slp',container(events));
}
