import assert from "node:assert/strict";
import {readFileSync,writeFileSync,unlinkSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join,resolve} from "node:path";
const dirs=process.argv.slice(2);assert.equal(dirs.length,3);
const source=readFileSync(new URL("./v63-paid-chrome-scenario.mjs",import.meta.url),"utf8");
const results=[],errors=[];
for(const root of dirs){const path=join(resolve(root),"web/scripts/v63-generated.mjs");writeFileSync(path,source,{flag:"wx"});try{const r=spawnSync(process.execPath,["--test",path],{cwd:root,encoding:"utf8",maxBuffer:64*1024*1024,env:{...process.env,TZ:"UTC"}});if(r.error)throw r.error;const lines=r.stdout.split("\n");console.log(lines.filter(l=>!l.includes("# V_DIFF ")).join("\n"));if(r.stderr)console.log(r.stderr);assert.equal(r.status,0,root);const data=lines.filter(l=>l.includes("# V_DIFF ")).map(l=>JSON.parse(Buffer.from(l.split("# V_DIFF ")[1],"base64").toString("utf8")));assert.equal(data.length,4);results.push(data);}catch(e){errors.push(e);results.push(null);console.error("V63_CANDIDATE_FAILURE "+root+" "+e.message);}finally{unlinkSync(path);}}
if(errors.length)throw new AggregateError(errors,"all candidates attempted");
for(let i=1;i<3;i++)assert.deepEqual(results[i],results[0],"candidate "+i);
console.log("V63_THREE_WAY "+JSON.stringify({candidates:3,snapshots:4,actualHTTP:true,chrome:true,sqlite:true,human:false}));
