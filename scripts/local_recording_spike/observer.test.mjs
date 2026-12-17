import {test} from 'node:test';
import assert from 'node:assert/strict';
import {observeRoom} from './recorder.mjs';
function windowFixture(){
  class Peer extends EventTarget{connectionState='new';setRemoteDescription(){return Promise.resolve();}}
  class Socket extends EventTarget{constructor(url){super();this.url=url;}send(){}}
  const stream={getTracks:()=>[]};
  return {RTCPeerConnection:Peer,WebSocket:Socket,navigator:{mediaDevices:{getUserMedia:async()=>stream}},stream};
}
test('instrumentation preserves instanceof checks for existing and future native connections',()=>{
  const win=windowFixture(),peer=new win.RTCPeerConnection(),socket=new win.WebSocket();
  const Peer=win.RTCPeerConnection,Socket=win.WebSocket;
  observeRoom(win,()=>{});
  assert.equal(win.RTCPeerConnection,Peer);assert.equal(win.WebSocket,Socket);
  assert(peer instanceof win.RTCPeerConnection);assert(socket instanceof win.WebSocket);
  assert(new win.RTCPeerConnection() instanceof win.RTCPeerConnection);
});
test('observes owned capture without cloning or requesting extra devices',async()=>{
  const win=windowFixture(),observed=observeRoom(win,()=>{});
  assert.equal(observed.streams.size,0);
  assert.equal(await win.navigator.mediaDevices.getUserMedia({audio:true}),win.stream);
  assert(observed.streams.has(win.stream));
});
test('only forwards relevant room events and releases closed connection references',()=>{
  const win=windowFixture(),events=[],observed=observeRoom(win,(type,payload)=>events.push({type,payload}));
  const socket=new win.WebSocket('ws://localhost/room-socket/websocket');
  socket.send('join');
  const emit=(topic,type,payload)=>socket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify([null,null,topic,type,payload])}));
  emit('room:one','conference_signal',{sdp:'excluded'});emit('other','chat_message',{body:'excluded'});
  emit('room:one','chat_message',{body:'accepted'});
  assert.deepEqual(events,[{type:'chat_message',payload:{body:'accepted'}}]);
  socket.dispatchEvent(new Event('close'));assert.equal(observed.sockets.size,0);
  const peer=new win.RTCPeerConnection();peer.setRemoteDescription();peer.connectionState='closed';peer.dispatchEvent(new Event('connectionstatechange'));
  assert.equal(observed.peers.size,0);
});
