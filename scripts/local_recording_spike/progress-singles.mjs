import {readFile} from 'node:fs/promises';
const path=process.argv[2]||'tmp/local-recording-spike/singles-20261129/final/singles.json';
const r=JSON.parse(await readFile(path)),phase=r.phases.at(-1),a=phase?.samples[0],z=phase?.samples.at(-1),hidden=r.phases.filter(p=>p.hidden&&p.paint_fps);
console.log(JSON.stringify({result:r.result,elapsed_s:z&&Math.round(z.at/1000),phase:phase?.name,
 fps:a&&z.at>a.at?Number(((z.frames-a.frames)*1000/(z.at-a.at)).toFixed(3)):null,
 completed_hidden:hidden.length,min_hidden_fps:hidden.length?Math.min(...hidden.map(p=>p.paint_fps)):null,
 max_hidden_fps:hidden.length?Math.max(...hidden.map(p=>p.paint_fps)):null,
 tiles:z?.tiles,latest_heap_MB:r.heap.length?r.heap.at(-1).after.usedSize/1e6:null,
 quality_failures:r.quality_failures,error:r.error,implementation_unchanged:r.implementation_unchanged,
 bookmarks:r.bookmark_checks?.length},null,2));
