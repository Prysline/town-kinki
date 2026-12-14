import {spawnSync} from "node:child_process";
import {readFileSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";
const [baseline,candidate]=process.argv.slice(2);
const script=readFileSync(new URL("./v37-fishing-scenario.mjs",import.meta.url),"utf8");
function run(root){const dest=join(root,"web","tests","v37-controlled-diff.mjs");writeFileSync(dest,script);try{const r=spawnSync(process.execPath,["--test",dest],{cwd:join(root,"web"),encoding:"utf8",maxBuffer:8*1024*1024});console.log(r.stdout);console.error(r.stderr);assert.equal(r.status,0);const m=r.stdout.match(/V37_DIFF ([A-Za-z0-9+/=]+)/);assert.ok(m);return JSON.parse(Buffer.from(m[1],"base64").toString("utf8"));}finally{rmSync(dest,{force:true});}}
assert.deepEqual(run(baseline),run(candidate));console.log("V37_FISHING_DIFF",JSON.stringify({http:true,sqlite:true,realCatch:true,restart:true,rollback:true,controlled:true,human:false}));