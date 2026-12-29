// Isolated browser bundle from the pinned local package; no CDN/runtime import.
import {execFileSync} from "node:child_process";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
const pkg = JSON.parse(await readFile(new URL("node_modules/canvg/package.json", import.meta.url)));
if (pkg.version !== "4.0.3") throw Error("Unexpected Canvg version");
await mkdir(new URL("generated/", import.meta.url), {recursive: true});
const bytes = execFileSync(
  "esbuild",
  ["--bundle", "--format=esm", "--platform=browser", "--target=es2022", "--minify", "--legal-comments=eof"],
  {cwd: root, input: "export {Canvg} from 'canvg';"},
);

await writeFile(new URL("generated/canvg.mjs", import.meta.url), bytes);
await writeFile(
  new URL("generated/canvg-build.json", import.meta.url),
  JSON.stringify(
    {library: "canvg@4.0.3", sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length},
    null,
    2,
  ),
);
console.log({library: "canvg@4.0.3", bytes: bytes.length});
