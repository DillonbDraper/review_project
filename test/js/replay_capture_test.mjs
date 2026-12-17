import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createReplayPlayer} from '../../assets/js/replay_native.mjs';

test('explicit replay snapshots advance without rAF, respect pause/seek and release',async()=>{
  let now=0,destroyed=false;const frames=[],svg={};
  const scene={dataset:{},querySelector:()=>svg,remove(){}};
  const renderer={frame:n=>frames.push(n),destroy(){destroyed=true;}};
  const entry={scene,renderer,replay:{frames:Array(600)}};
  const env={performance:{now:()=>now},ReviewReplayResources:{scene:async()=>entry},
    requestAnimationFrame:()=>1,cancelAnimationFrame(){}};
  const player=await createReplayPlayer({replaceChildren(){}},{delivery:'local'},'slippi:test',{
    env,frameAt:(at,duration)=>Math.max(0,Math.min(Math.round(duration*60)-1,Math.floor(at*60+1e-7))),
  });
  player.playVideo();now=1250;
  assert.equal(player.captureFrame().frame_index,75);
  assert.equal(player.captureFrame().svg,svg);
  player.pauseVideo();now=5000;assert.equal(player.captureFrame().frame_index,75);
  player.seekTo(.5);assert.equal(player.captureFrame().frame_index,30);
  player.seekTo(100);assert.equal(player.captureFrame().frame_index,599);
  player.destroy();assert(destroyed);assert.equal(player.captureFrame(),null);
  assert(frames.includes(75)&&frames.includes(30));
});
