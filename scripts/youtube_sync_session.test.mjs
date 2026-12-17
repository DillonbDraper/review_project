import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setImmediate as flush} from 'node:timers/promises';
import {SyncSession} from '../lib/review_project_web/hologram/spikes/youtube_sync_probe.mjs';
import {NativeIntent} from '../lib/review_project_web/hologram/spikes/youtube_native_policy.mjs';

function pausedController(t) {
  let now = 0, position = 5.74;
  const iframe = {}, calls = [], requests = [];
  const priorDocument = globalThis.document;
  globalThis.document = {hidden:false, activeElement:iframe};
  t.after(() => { globalThis.document = priorDocument; });
  t.mock.method(performance, 'now', () => now);
  const native = new NativeIntent();
  const s = Object.assign(Object.create(SyncSession.prototype), {
    nativeControls:true, tightSync:true, native, nativeInFlight:false, nativeCommands:0,
    ready:true, connected:true, disposed:false, pendingVideo:null, playerError:'',
    enabled:true, blocked:false, role:'host', video:'M7lc1UVf-VE', offset:0,
    desired:{video_id:'M7lc1UVf-VE',position:5.74,playing:true,revision:1,server_time_ms:0},
    commands:Promise.resolve(), lastSeek:-Infinity,lastTransport:-Infinity,corrections:0,
    accepted:0,ignored:0,trace:[],emit() {},
    request(event,payload,ok,error) { requests.push({event,payload,ok,error}); },
    player:{getCurrentTime:()=>position,getPlayerState:()=>2,getDuration:()=>1344,
      getIframe:()=>iframe, seekTo:p=>calls.push(['seek',p]),
      playVideo:()=>calls.push(['play']),pauseVideo:()=>calls.push(['pause'])}
  });
  native.observe({now:0,position,state:1,controller:true,focused:true,ready:true});
  now=100; s.observeNative(); // The real native Pause has already happened.
  return {s,calls,requests,time:v=>now=v,position:v=>position=v};
}

test('native pause is not undone before its acknowledgement or by an earlier broadcast', async t => {
  const {s,calls,requests,time,position} = pausedController(t);
  time(300); s.reconcile();
  assert.deepEqual(calls,[], 'the old playing revision must not issue seek/play after native Pause');
  assert.equal(s.nativeInFlight,true);
  await flush();
  assert.deepEqual(requests[0].payload,{op:'set_playback',revision:1,position:5.74,playing:false});
  const ack={...s.desired,revision:2,position:5.74,playing:false,server_time_ms:300};
  s.accept(ack); // Phoenix may deliver the broadcast before the push reply.
  assert.equal(s.nativeInFlight,true);
  assert.deepEqual(calls,[]);
  requests[0].ok(ack); await s.commands;
  assert.equal(s.nativeInFlight,false);
  assert.deepEqual(calls,[]);
  // A subsequent native seek is observed, rather than swallowed by correction
  // callbacks from an erroneously restarted player.
  time(1600);s.observeNative();
  time(1700);position(15.74);s.observeNative();
  time(1900);s.reconcile();await flush();
  assert.deepEqual(calls,[]);
  assert.deepEqual(requests[1].payload,{op:'set_playback',revision:2,position:15.74,playing:false});
  requests[1].ok({...ack,revision:3,position:15.74,server_time_ms:1900});await s.commands;
});

test('a rejected native command waits for a fresh snapshot without replaying the input', async t => {
  const {s,calls,requests,time} = pausedController(t);
  time(300);s.reconcile();await flush();
  requests[0].error({reason:'stale_revision'});
  assert.equal(s.nativeInFlight,true);
  assert.equal(requests[1].event,'snapshot');
  s.reconcile();assert.deepEqual(calls,[]);
  requests[1].ok({...s.desired,playing:false,revision:5,position:5.74,server_time_ms:300});
  await s.commands;
  assert.equal(s.nativeInFlight,false);
  assert.deepEqual(requests.map(r=>r.event),['control','snapshot']);
  assert.deepEqual(calls,[]);
});

test('a delayed native acknowledgement keeps reconciliation suspended across timer ticks', async t => {
  const {s,calls,requests,time} = pausedController(t);
  time(300);s.reconcile();await flush();
  for (const now of [500,1000,1600,2200]) {
    time(now);s.reconcile();
    assert.equal(s.nativeInFlight,true);
    assert.deepEqual(calls,[]);
    assert.equal(requests.length,1,'no duplicate commands while awaiting the reply');
  }
  requests[0].ok({...s.desired,revision:2,position:5.74,playing:false,server_time_ms:2200});
  await s.commands;
  assert.equal(s.nativeInFlight,false);
  assert.deepEqual(calls,[]);
});
