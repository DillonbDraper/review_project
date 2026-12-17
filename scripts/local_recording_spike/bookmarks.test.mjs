import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recordingBookmarks,bookmarkTarget} from './bookmarks.mjs';
const marks=[{id:'early',recording_ms:100},{id:'tail',recording_ms:1007}];

test('normal completion retains late events and seeks to the final displayable frame',()=>{
  const result=recordingBookmarks(marks,{durationMs:1033,lastVideoMs:1000,captureEndMs:1010});
  assert.deepEqual(marks,[{id:'early',recording_ms:100},{id:'tail',recording_ms:1007}]);
  assert.equal(result.length,2);assert.equal(result[1].recording_ms,1007);
  assert.equal(result[1].seek_status,'clamped_to_end');assert.equal(result[1].seek_ms,1000.1);
  assert(result.every(b=>b.seek_ms<1033));
});

test('crash recovery retains saved events and marks lost media unavailable',()=>{
  const result=recordingBookmarks(marks,{durationMs:800,lastVideoMs:780,captureEndMs:1010,interrupted:true});
  assert.equal(result.length,marks.length);assert.equal(result[0].seek_status,'available');
  assert.equal(result[1].recording_ms,1007);assert.equal(result[1].seek_status,'unavailable');
  assert.equal(result[1].seek_ms,null);assert.equal(result[1].seek_unavailable_reason,'media_not_recovered');
  assert.equal(bookmarkTarget(result[1],{}),null);
});

test('older sidecars clamp to their playable boundary without changing event timestamps',()=>{
  const manifest={duration_ms:1000,export:{remux:{last_video_ms:1000},interrupted:false}};
  const mark={recording_ms:999.98};assert(bookmarkTarget(mark,manifest)<1000);
  assert.equal(mark.recording_ms,999.98);
});
