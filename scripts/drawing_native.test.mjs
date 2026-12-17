import test from 'node:test';
import assert from 'node:assert/strict';
import {createDrawingNative} from '../assets/js/drawing_native.mjs';

// These tests exercise browser-resource mechanics. Production geometry, tool
// policy and packet assembly are tested in Elixir, not duplicated here.
function setup(extra={}){
 const events=[],counts={removed:0,disconnected:0,fits:0},canvas=new EventTarget(),window=new EventTarget();
 const ctx={setTransform(){},clearRect(){},stroke(){},fill(){},save(){},restore(){},isPointInStroke(){return false;},isPointInPath(){return false;}};
 Object.assign(canvas,{style:{},dataset:{},setAttribute(){},setPointerCapture(){},releasePointerCapture(){},remove(){counts.removed++;},getContext:()=>ctx});
 const bounds={left:0,top:0,width:1280,height:720},host={isConnected:true,getBoundingClientRect:()=>bounds,append(){}},video={tagName:'VIDEO',videoWidth:1280,videoHeight:720,getBoundingClientRect:()=>bounds};
 const env={document:{documentElement:{},querySelector:()=>video,getElementById:id=>id==='drawing-rgb-host'?null:host,createElement:()=>canvas},
  Hologram:{dispatchAction:(action,target,params)=>events.push({action,target,params})},devicePixelRatio:2,
  crypto:{randomUUID:()=> 'stroke'},performance:{now:()=>0},Path2D:class{moveTo(){}lineTo(){}arc(){}},
  MutationObserver:class{observe(){}},ResizeObserver:class{observe(){}disconnect(){counts.disconnected++;}},
  addEventListener:window.addEventListener.bind(window)};
 const line={width:3,erase:false,endpoints:false,hit_padding:6};
 const options={supported:true,active:true,editing:true,visible:true,input:true,tool:'pencil',color:'#ff0000',rgb:{r:255,g:0,b:0},pending:true,
  rules:{max_points:20,batch_size:2,batch_interval_ms:60,reference_height:720,tools:{pencil:line,eraser:{...line,erase:true,width:24},destroy:{destroy:true}}},
  fit:b=>{counts.fits++;return b;},arrow:()=>[],select_hit:()=>null,cursor:()=>({svg:'<svg/>',hotspot:2}),mutation:(op,data)=>({op,...data}),guard_sample:()=>false,...extra};
 const native=createDrawingNative(env);native.model('draft:0',{id:'draft',elements:[],preview:null});native.configure(options);
 return {native,env,events,counts,canvas,window,ctx,options};
}
function pointer(canvas,type,values={}){const event=new Event(type,{cancelable:true});Object.assign(event,{button:0,pointerId:1,buttons:1,clientX:20,clientY:20,...values});canvas.dispatchEvent(event);}

test('pointer capture, cancellation and teardown release the native preview and listeners',()=>{
 const {native,events,counts,canvas}=setup();
 pointer(canvas,'pointerdown');pointer(canvas,'pointermove',{clientX:40,clientY:30});pointer(canvas,'pointercancel');
 assert.deepEqual(events.map(e=>e.params.mutation.op),['start','cancel']);
 assert.deepEqual(native.flush(),[]);native.reset();
 assert.equal(counts.disconnected,1);assert.equal(counts.removed,1);
 const before=events.length;pointer(canvas,'pointerdown');assert.equal(events.length,before);
});

test('native samples freeze pointer input through the supplied Elixir predicate without consuming samples',()=>{
 const {native,canvas,window}=setup({guard_sample:()=>true});let delivered=0;
 window.addEventListener('review:player-sample',()=>delivered++);
 window.dispatchEvent(new CustomEvent('review:player-sample',{detail:{position:4,state:2}}));
 assert.equal(canvas.style.pointerEvents,'none');assert.equal(delivered,1);
 window.dispatchEvent(new Event('resize'));
 assert.equal(canvas.style.pointerEvents,'none','resize cannot re-enable suspended input');native.reset();
});

test('pointer batches obey supplied limits and wait in the native buffer until flushed',()=>{
 const {native,canvas,events}=setup();pointer(canvas,'pointerdown');
 for(let i=0;i<5;i++)pointer(canvas,'pointermove',{clientX:30+i});
 const updates=native.flush();
 assert.deepEqual(updates.map(e=>e.op),['points','points','points','finish']);
 assert.ok(updates.filter(e=>e.op==='points').every(e=>e.points.length<=2));
 assert.equal(events.length,1);native.reset();
});

test('coalesced pointer samples share one measurement and retain a local preview until acknowledgment',()=>{
 const {native,canvas,counts}=setup();pointer(canvas,'pointerdown');const before=counts.fits;
 pointer(canvas,'pointermove',{getCoalescedEvents:()=>Array.from({length:10},(_,i)=>({clientX:30+i,clientY:20}))});
 assert.equal(counts.fits-before,2,'one input measurement and one paint measurement');
 assert.deepEqual(native.buffered_ids(),['stroke']);native.flush();assert.deepEqual(native.buffered_ids(),['stroke']);
 native.model('draft:2',{id:'draft',elements:[{id:'stroke'}],preview:null});
 assert.deepEqual(native.buffered_ids(),[]);native.reset();
});

test('an acknowledged no-op eraser cannot cut into a newer synchronized stroke',()=>{
 const t=setup({tool:'eraser'});let serial=0;t.env.crypto.randomUUID=()=>`stroke-${++serial}`;
 pointer(t.canvas,'pointerdown');pointer(t.canvas,'pointerup');
 assert.deepEqual(t.events.at(-1).params.mutation,{op:'finish',id:'stroke-1'});
 const pencil={...t.options,tool:'pencil',color:'#00ff00'};t.native.configure(pencil);
 pointer(t.canvas,'pointerdown');pointer(t.canvas,'pointermove',{clientX:40});pointer(t.canvas,'pointerup');
 // The first finish is accepted as a no-op while the second stroke is pending.
 t.native.model('draft:1',{id:'draft',elements:[],preview:null});t.native.settle('stroke-1');
 assert.deepEqual(t.native.buffered_ids(),['stroke-2'],'newer pending ink must remain visible');
 t.native.model('draft:2',{id:'draft',elements:[{id:'stroke-2',color:'#00ff00',width:3,hit_padding:6,erase:false,paths:[[[.1,.5],[.4,.5]]]}],preview:null});
 const composites=[];t.ctx.stroke=()=>composites.push(t.ctx.globalCompositeOperation);t.native.configure({...pencil,pending:false});
 assert.deepEqual(composites,['source-over'],'the old eraser must not be painted after the new ink');
 assert.deepEqual(t.native.buffered_ids(),[]);t.native.reset();t.native.settle('stroke-1');
});

test('fullscreen blocks capture until native fullscreen exits',()=>{
 const t=setup();t.env.document.fullscreenElement={};t.native.configure(t.options);
 assert.equal(t.canvas.style.pointerEvents,'none');pointer(t.canvas,'pointerdown');assert.equal(t.events.length,0);
 t.env.document.fullscreenElement=null;t.native.configure(t.options);assert.equal(t.canvas.style.pointerEvents,'auto');t.native.reset();
});

test('generic native player teardown releases the canvas model immediately',()=>{
 const {native,canvas,window,counts}=setup();window.dispatchEvent(new Event('review:player-reset'));
 assert.equal(native.model_key(),null);assert.equal(counts.removed,1);assert.equal(counts.disconnected,1);
 assert.equal(canvas.style.pointerEvents,'auto'); // removed canvas, no retained resource
});

test('native Canvas hit results are handed to the supplied Elixir selection callback',()=>{
 const t=setup({tool:'destroy',select_hit:hits=>hits[0]?.hit?hits[0].id:null});
 t.ctx.isPointInStroke=()=>true;t.native.model('draft:1',{id:'draft',elements:[{id:'base',color:'#ff0000',width:3,hit_padding:6,erase:false,paths:[[[.1,.5],[.9,.5]]]}],preview:null});
 pointer(t.canvas,'pointerdown',{clientX:256,clientY:360});assert.deepEqual(t.events[0].params.mutation,{op:'destroy',id:'base'});t.native.reset();
});
