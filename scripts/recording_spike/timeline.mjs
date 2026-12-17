import assert from 'node:assert/strict';

export const FPS = 30;
export const frameAt = ms => Math.round(ms * FPS / 1000);

export function segments(journal) {
  const end = frameAt(journal.duration_ms);
  assert(end > 0, 'Recording must contain frames');
  const states = new Map();
  for (const event of journal.events.filter(e => e.type === 'room_state')) {
    assert(event.payload.video_source?.kind === 'local_file', 'This spike only recomposes an original local file');
    const frame = Math.min(end, frameAt(event.recording_ms));
    states.set(frame, event); // Last accepted state wins within one output frame.
  }
  assert(states.has(0), 'Missing recording baseline');
  const entries = [...states.entries()].sort((a, b) => a[0] - b[0]);
  const source = entries[0][1].payload.video_source.id;
  return entries.flatMap(([start, event], i) => {
    assert.equal(event.payload.video_source.id, source, 'Source replacement needs a separate original file');
    const stop = entries[i + 1]?.[0] ?? end;
    if (stop <= start) return [];
    const at = journal.server_origin_ms + start * 1000 / FPS;
    const position = event.payload.position + (event.payload.playing ? (at - event.payload.server_time_ms) / 1000 : 0);
    return [{start_frame: start, frames: stop - start, duration: (stop - start) / FPS,
      source_seconds: Math.max(0, position), playing: event.payload.playing}];
  });
}

export function bookmarks(journal) {
  const messages = journal.events.filter(e => e.type === 'room_chat_message');
  const drawings = journal.events.filter(e => e.type === 'room_drawing' && e.payload.drawing);
  return messages.map(event => {
    const message = event.payload;
    const visits = [];
    let active = false;
    for (const e of journal.events.filter(e => e.type === 'room_drawing')) {
      const match = e.payload.drawing?.id === message.drawing_id;
      if (match && !active) visits.push(e.recording_ms);
      active = match;
    }
    const drawing = drawings.find(e => e.payload.drawing.id === message.drawing_id)?.payload.drawing;
    return {id: message.id, sequence: message.sequence, kind: message.kind, body: message.body,
      sender: message.sender_display_name, posted_at: message.inserted_at,
      recording_id: journal.recording_id, recording_ms: event.recording_ms,
      source_seconds: drawing?.position ?? null, drawing_started_ms: visits[0] ?? null,
      drawing_visits_ms: visits};
  });
}

export function decodeMarker(rgb, width, x, y, cell = 10, bits = 20) {
  let value = 0;
  for (let bit = 0; bit < bits; bit++) {
    const offset = ((y + 8) * width + x + bit * cell + Math.floor(cell / 2)) * 3;
    if (rgb[offset] + rgb[offset + 1] + rgb[offset + 2] > 384) value += 2 ** bit;
  }
  return value;
}
