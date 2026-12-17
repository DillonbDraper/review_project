import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recordingQuality} from './recording-quality.mjs';
import {recordingBookmarks} from './bookmarks.mjs';
import {qualityPilot} from './quality-pilot.mjs';
import {tonePeak} from './audio-tone.mjs';
test('quality presets resize source rasterization and preserve explicit cadence targets',()=>{
 const q=recordingQuality({profile:'540p24',readback:'tiny'});
 assert.deepEqual([q.width,q.height,q.sourceWidth,q.sourceHeight,q.fps],[960,540,720,405,24]);
 assert.equal(recordingQuality().minimumEncodedFps,24);assert.equal(q.minimumEncodedFps,22);
 assert.throws(()=>recordingQuality({profile:'144p99'}));assert.throws(()=>recordingQuality({readback:'off'}));
});
test('fast offline pilot analysis matches original magnitude and duplicate-voice boundaries',()=>{
 for(const amplitude of [.012,.024]){
  const samples=Float32Array.from({length:8000},(_,i)=>amplitude*Math.sin(2*Math.PI*664.6*i/48000+.7));
  const a=qualityPilot(samples,660),b=tonePeak(samples,660);
  assert(Math.abs(a.amplitude-b.amplitude)<1e-8);assert.equal(a.frequency,b.frequency);
  assert.equal(a.amplitude>.022,amplitude===.024);
 }
});
test('24-fps seeking preserves original event time and recovered lost-target semantics',()=>{
 const marks=[{id:'a',recording_ms:101},{id:'lost',recording_ms:990}];
 const result=recordingBookmarks(marks,{durationMs:900,lastVideoMs:850,interrupted:true,fps:24});
 assert.equal(result[0].recording_ms,101);assert.equal(result[0].seek_ms,125.1);
 assert.equal(result[1].recording_ms,990);assert.equal(result[1].seek_ms,null);assert.equal(result[1].seek_unavailable_reason,'media_not_recovered');
});
