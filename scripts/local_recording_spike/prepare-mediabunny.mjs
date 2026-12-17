import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {patchName,replacements} from './mediabunny-metadata-patch.mjs';
const root=fileURLToPath(new URL('.',import.meta.url)),installed=join(root,'node_modules/mediabunny');
const meta=JSON.parse(await readFile(join(installed,'package.json'),'utf8'));
if(meta.version!=='1.66.5')throw Error('Review the metadata patch before upgrading Mediabunny');
const generated=join(root,'generated'),modules=join(generated,'modules');
await mkdir(generated,{recursive:true});await cp(join(installed,'dist/modules'),modules,{recursive:true});
// Match the package's official browser mapping; never leave a Node builtin
// import in the browser artifact. Node-based validation uses CustomSource too.
await writeFile(join(generated,'package.json'),JSON.stringify({type:'module',browser:{'./modules/src/node.js':false}})+'\n');
const changes=[];let diff='';
for(const [name,edits] of Object.entries(replacements)){
  const path=join(modules,name),original=await readFile(path,'utf8');let source=original;
  for(const [before,after] of edits){
    if(source.split(before).length!==2)throw Error('Patch context changed: '+name+' '+before.slice(0,60));
    source=source.replace(before,after);
  }
  await writeFile(path,source);
  changes.push({path:name,original_sha256:createHash('sha256').update(original).digest('hex'),patched_sha256:createHash('sha256').update(source).digest('hex')});
  try{execFileSync('diff',['-u','--label','a/'+name,join(installed,'dist/modules',name),'--label','b/'+name,path],{encoding:'utf8'});}
  catch(error){if(error.status!==1)throw error;diff+=error.stdout;}
}
await writeFile(join(generated,'mediabunny-metadata.patch'),diff);
const candidates=[process.env.MEDIABUNNY_ESBUILD,process.env.ESBUILD_PATH,process.env.MIX_ESBUILD_PATH,'esbuild',
  fileURLToPath(new URL('../../assets/vendor/slippi-player/node_modules/esbuild/bin/esbuild',import.meta.url))].filter(Boolean);
let esbuild,esbuildVersion;
for(const candidate of candidates){
  try{esbuildVersion=execFileSync(candidate,['--version'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();esbuild=candidate;break;}
  catch{if(process.env.MEDIABUNNY_ESBUILD===candidate)throw Error('MEDIABUNNY_ESBUILD is not executable');}
}
if(!esbuild)throw Error('Run in the project development environment or set MEDIABUNNY_ESBUILD to an existing esbuild binary');
const bundle=join(generated,'mediabunny-preserving.mjs');
execFileSync(esbuild,[join(modules,'src/index.js'),'--bundle','--format=esm','--platform=browser','--target=es2022',
  '--outfile='+bundle,'--footer:js=export const RECORDING_METADATA_PATCH = '+JSON.stringify(patchName)+';'],{stdio:'inherit'});
if(/^import .*['"]node:/m.test(await readFile(bundle,'utf8')))throw Error('Browser bundle contains a Node builtin import');
await cp(join(installed,'LICENSE'),join(generated,'mediabunny.LICENSE'));
await writeFile(join(generated,'build.json'),JSON.stringify({version:meta.version,patch:patchName,esbuild_version:esbuildVersion,changes,
  bundle_sha256:createHash('sha256').update(await readFile(bundle)).digest('hex')},null,2)+'\n');
console.log('Prepared Mediabunny '+meta.version+' + '+patchName+'; installed npm files unchanged.');
