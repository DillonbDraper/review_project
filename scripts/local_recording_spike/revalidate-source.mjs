// Finish file validation for a benchmark that failed a quality assertion after
// preserving its export. Keep the original benchmark result intact.
import{readFile,writeFile}from'node:fs/promises';import{createHash}from'node:crypto';
import{connect,reopen,verifyBookmarks}from'./harness.mjs';
const path=process.env.SOURCE_REPORT,r=JSON.parse(await readFile(path));const b=await connect();
const result={date:new Date().toISOString(),benchmark_result:r.result,benchmark_error:r.error,result:'fail'};
try{
 result.implementation_unchanged=(await Promise.all(Object.entries(r.implementation_sha256).map(async([name,hash])=>createHash('sha256').update(await readFile(new URL(name,import.meta.url))).digest('hex')===hash))).every(Boolean);
 const fresh=await reopen(b,r.download);result.bookmark_checks=await verifyBookmarks(fresh);result.result='pass';
 // A separate analysis view supplies seek checks to file validators. The raw
 // failed benchmark report is never overwritten or relabeled.
 await writeFile(path.replace(/\.json$/,'-analysis.json'),JSON.stringify({...r,bookmark_checks:result.bookmark_checks,analysis:result},null,2));
}catch(e){result.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{await writeFile(path.replace(/\.json$/,'-revalidation.json'),JSON.stringify(result,null,2));await b.close();}
console.log({result:result.result,hashes_unchanged:result.implementation_unchanged,bookmarks:result.bookmark_checks?.length});
