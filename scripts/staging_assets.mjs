import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";

const replayManifest=JSON.parse(readFileSync(new URL('../assets/vendor/slippi-player/manifest.json',import.meta.url),'utf8'));
export function replayAssetPaths(manifest=replayManifest){
 const urls=Object.values(manifest);
 if(!manifest['worker.mjs'] || urls.length!==27 || urls.some(url=>!/^\/assets\/slippi\/[A-Za-z]+-[a-f0-9]{16}\.(?:zip|mjs)$/.test(url)))throw Error('Invalid replay asset manifest');
 return ['/assets/slippi/manifest.json','/assets/slippi/NOTICES.txt','/assets/slippi/provenance.json',...urls];
}
export function assetPaths(html) {
  const paths = [...new Set([...html.matchAll(/(?:src|href)=["'](\/[^"']+\.(?:js|css|webp)(?:\?[^"']*)?)["']/g)].map(match => match[1]))];
  if (!paths.some(path => /\.css(?:\?|$)/.test(path)) ||
      !paths.some(path => /hologram.*\.js(?:\?|$)/.test(path))) {
    throw new Error("Pages must reference CSS and Hologram JavaScript assets");
  }
  if (paths.some(path => path.startsWith("//") || path.includes("..") || /[\s\\]/.test(path))) {
    throw new Error("Unsafe asset URL");
  }
  return [...paths, '/local-media-sw.js', '/assets/js/media-inspector-worker.js', '/assets/mediainfo/MediaInfoModule.wasm',...replayAssetPaths()];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(assetPaths(readFileSync(process.argv[2], "utf8")).join("\n"));
}
