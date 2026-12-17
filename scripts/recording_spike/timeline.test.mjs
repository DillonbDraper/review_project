import {test} from 'node:test';
import assert from 'node:assert/strict';
import {segments, bookmarks} from './timeline.mjs';
const event = (recording_ms, position, playing, revision = recording_ms) => ({type:'room_state', recording_ms,
  payload:{position, playing, revision, server_time_ms:1000+recording_ms, video_source:{id:'file-one',kind:'local_file'}}});
const journal = events => ({recording_id:'recording-one',server_origin_ms:1000,duration_ms:12000,events});

test('source pauses retain recording time, and backwards seeks create distinct segments', () => {
  const result=segments(journal([event(0,0,true),event(3000,3,false),event(8000,1,true)]));
  assert.deepEqual(result.map(s=>[s.frames,s.source_seconds,s.playing]),[[90,0,true],[150,3,false],[120,1,true]]);
  assert.equal(result.reduce((n,s)=>n+s.frames,0),360);
});
test('frame quantization does not accumulate duration error or preserve superseded same-frame states', () => {
  const result=segments(journal([event(0,0,false),event(1001,1,true),event(1002,2,false),event(2004,2,true)]));
  assert.equal(result.length,3);
  assert.equal(result[1].source_seconds,2);
  assert.equal(result.reduce((n,s)=>n+s.frames,0),360);
});
test('source replacement fails explicitly rather than silently rendering the wrong video', () => {
  const second=event(3000,0,false);second.payload.video_source.id='other-file';
  assert.throws(()=>segments(journal([event(0,0,false),second])),/Source replacement/);
});
test('bot posting, drawing start and revisits keep separate recording anchors', () => {
  const draw=(ms,revision,drawing)=>({type:'room_drawing',recording_ms:ms,payload:{revision,drawing}});
  const events=[draw(2000,1,{id:'drawing-one',position:42}),draw(4000,2,{id:'drawing-one',position:42}),
    {type:'room_chat_message',recording_ms:6000,payload:{id:'bot-one',kind:'drawing',drawing_id:'drawing-one',sequence:1}},
    draw(7000,3,null),draw(9000,4,{id:'drawing-one',position:42})];
  const [bookmark]=bookmarks(journal(events));
  assert.equal(bookmark.recording_ms,6000);assert.equal(bookmark.source_seconds,42);
  assert.equal(bookmark.drawing_started_ms,2000);assert.deepEqual(bookmark.drawing_visits_ms,[2000,9000]);
});
