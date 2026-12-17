// Exercise the actual vendored state/parse code with real replay fixtures.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {build} from '../assets/vendor/slippi-player/node_modules/esbuild/lib/main.js';
const vendor=resolve('assets/vendor/slippi-player');
const bundle=await build({absWorkingDir:vendor,stdin:{contents:`export {createReplayState} from './src/state/replayStore';
 export {parseReplay} from './src/parser/parser';export {replayRaw} from './src/parser/container';
 export {createRoot,createComputed} from 'solid-js';`,resolveDir:vendor,loader:'ts'},
 bundle:true,platform:'browser',conditions:['browser'],format:'esm',target:'es2022',write:false,tsconfig:join(vendor,'tsconfig.json')});
const folder=await mkdtemp(join(tmpdir(),'review-replay-state-'));
let api;
try{const path=join(folder,'state.mjs');await writeFile(path,bundle.outputFiles[0].contents);api=await import(path);}
finally{await rm(folder,{recursive:true,force:true});}
for(const name of ['FodPlatforms','doubles','unranked_game1'])test(`${name}: current-frame reactivity preserves raw replay identity and releases the corpus`,async()=>{
 const bytes=gunzipSync(await readFile(`test/fixtures/slippi/${name}.slp.gz`)),replay=api.parseReplay(api.replayRaw(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)));
 const animations=Array.from({length:40},()=>({Wait:['M0 0L1 1']}));
 const corpusObjects=[replay,replay.frames,replay.settings,...replay.frames.slice(0,180).flatMap(f=>[f,f.players,...f.players.filter(Boolean).flatMap(p=>[p,p.state,p.inputs])])].filter(Boolean);
 const symbols=corpusObjects.map(o=>Object.getOwnPropertySymbols(o).length);
 const state=api.createReplayState(replay,animations);
 assert.equal(state.store.replayData===replay,true,'The immutable replay must not be wrapped');assert.equal(state.store.animations===animations,true);
 const observed=[];let dispose;
 api.createRoot(end=>{dispose=end;api.createComputed(()=>observed.push({frame:state.store.frame,paths:state.store.renderDatas.map(d=>d.path)}));});
 const frame=Math.min(120,replay.frames.length-1);state.showFrame(frame);
 assert.equal(observed.at(-1).frame,frame);assert(observed.at(-1).paths.length>=2);
 assert.equal(state.store.renderDatas[0].playerState,replay.frames[frame].players.filter(Boolean)[0].state);
 for(let n=0;n<Math.min(180,replay.frames.length);n++)state.showFrame(n);
 state.showFrame(0);assert.equal(observed.at(-1).frame,0);assert(observed.length>=3,'Frame and geometry consumers were not notified');
 assert.deepEqual(corpusObjects.map(o=>Object.getOwnPropertySymbols(o).length),symbols,'Playback must not attach reactive bookkeeping to replay frames');
 dispose();state.clear();assert.equal(state.store.replayData,undefined);assert.deepEqual(state.store.animations,[]);assert.deepEqual(state.store.renderDatas,[]);
});
