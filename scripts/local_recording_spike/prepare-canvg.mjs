// Isolated browser bundle from the pinned local package; no CDN/runtime import.
import {build} from '../../assets/vendor/slippi-player/node_modules/esbuild/lib/main.js';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('.',import.meta.url));
const pkg=JSON.parse(await readFile(new URL('node_modules/canvg/package.json',import.meta.url)));
if(pkg.version!=='4.0.3')throw Error('Unexpected Canvg version');
const result=await build({stdin:{contents:"export {Canvg} from 'canvg';",resolveDir:root},bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof',write:false});
const bytes=result.outputFiles[0].contents;
await writeFile(new URL('generated/canvg.LICENSE',import.meta.url),await readFile(new URL('node_modules/canvg/LICENSE',import.meta.url)));

await writeFile(new URL('generated/canvg.mjs',import.meta.url),bytes);
await writeFile(new URL('generated/canvg-build.json',import.meta.url),JSON.stringify({library:'canvg@4.0.3',sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length},null,2));
console.log({library:'canvg@4.0.3',bytes:bytes.length});
