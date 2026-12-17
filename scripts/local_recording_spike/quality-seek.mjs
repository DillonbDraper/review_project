// Check an existing export after the measured call has released its resources.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {connect,reopen,verifyBookmarks} from './harness.mjs';
const path=process.env.SOURCE_REPORT;
assert(path?.includes('/quality-20261130/'));
const r=JSON.parse(await readFile(path,'utf8')),b=await connect();
const out={date:new Date().toISOString(),result:'fail',scope:'Fresh-file seeks after measured call cleanup; original driver result retained'};
try{out.bookmark_checks=await verifyBookmarks(await reopen(b,r.download));out.result='pass';}
catch(e){out.error=e.stack;console.error(e.stack);process.exitCode=1;}
finally{await writeFile(path.replace(/\.json$/,'-seeks.json'),JSON.stringify(out,null,2));await b.close();}
console.log(out.result,out.bookmark_checks?.length);
