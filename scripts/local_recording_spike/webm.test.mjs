import {test} from 'node:test';
import assert from 'node:assert/strict';
import {durationPrefix} from './webm.mjs';
const bytes=(...parts)=>Uint8Array.from(parts.flatMap(p=>Array.from(p)));
const element=(id,data)=>bytes(id,[128+data.length],data);
const header=element([0x1a,0x45,0xdf,0xa3],[]),segment=[0x18,0x53,0x80,0x67,0xff];
const info=data=>element([0x15,0x49,0xa9,0x66],data);
const scale=element([0x2a,0xd7,0xb1],[0x0f,0x42,0x40]);
const tail=[0x1f,0x43,0xb6,0x75,0xff,0xe7,0x81,0];
test('adds duration in timestamp-scale units without altering cluster data',()=>{
  const source=bytes(header,segment,info(scale),tail),fixed=durationPrefix(source,12345);
  assert.equal(fixed.added,11);assert.equal(fixed.bytes.length,source.length+11);
  assert.deepEqual(fixed.bytes.slice(-tail.length),Uint8Array.from(tail));
  const offset=header.length+segment.length+5+scale.length+3;
  assert.equal(new DataView(fixed.bytes.buffer).getFloat64(offset),12345);
});
test('updates existing duration in place with a non-default timestamp scale',()=>{
  const scale2=element([0x2a,0xd7,0xb1],[0x1e,0x84,0x80]);
  const original=bytes(header,segment,info(bytes(scale2,element([0x44,0x89],new Uint8Array(8)))),tail);
  const fixed=durationPrefix(original,2000);
  assert.equal(fixed.added,0);assert.equal(fixed.bytes.length,original.length);
  assert.equal(new DataView(fixed.bytes.buffer).getFloat64(header.length+segment.length+5+scale2.length+3),1000);
});
test('refuses indexed or CRC-protected headers rather than invalidating offsets or checksums',()=>{
  assert.throws(()=>durationPrefix(bytes(header,segment,element([0x11,0x4d,0x9b,0x74],[]),info(scale)),1000),/Indexed/);
  assert.throws(()=>durationPrefix(bytes(header,segment,info(bytes([0xbf,0x84,0,0,0,0],scale))),1000),/CRC/);
});
test('refuses invalid durations and truncated data',()=>{
  assert.throws(()=>durationPrefix(bytes(header,segment,info(scale)),NaN),/duration/);
  assert.throws(()=>durationPrefix(new Uint8Array([0x1a]),1000),/Truncated/);
});
