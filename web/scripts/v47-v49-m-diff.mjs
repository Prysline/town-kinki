import assert from "node:assert/strict";
import {readFileSync,writeFileSync,unlinkSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join,resolve} from "node:path";
const [kind,...dirs]=process.argv.slice(2);assert.equal(dirs.length,3);
const counts={crafting:5,road:6,station:5};assert.ok(counts[kind]);
const source=readFileSync(new URL("./v47-v49-m-scenario.mjs",import.meta.url),"utf8");
function run(root){
 const path=join(resolve(root),"web/scripts/v47-v49-generated-scenario.mjs");writeFileSync(path,source,{flag:"wx"});
 try{const r=spawnSync(process.execPath,["--test",path],{cwd:root,encoding:"utf8",maxBuffer:64*1024*1024,env:{...process.env,TZ:"UTC",V_KIND:kind}});
  if(r.error)throw r.error;const lines=r.stdout.split("\n");console.log(lines.filter(l=>!l.includes("# V_DIFF ")).join("\n"));if(r.stderr)console.log(r.stderr);
  assert.equal(r.status,0,root);const result=lines.filter(l=>l.includes("# V_DIFF ")).map(l=>JSON.parse(Buffer.from(l.split("# V_DIFF ")[1],"base64").toString("utf8")));assert.equal(result.length,counts[kind]);return result;
 }finally{unlinkSync(path);}
}
// Preserve failure status, but collect independent evidence from all three candidates.
const results=[],errors=[];
for(const root of dirs){try{results.push(run(root));}catch(error){errors.push(error);results.push(null);console.error("V_CANDIDATE_FAILURE "+root+" "+error.message);}}
if(errors.length)throw new AggregateError(errors,"Three-way verification failed; all candidate jobs attempted");
const [a,b,c]=results;
for(let i=0;i<a.length;i++){assert.deepEqual(b[i],a[i],"M1 "+a[i].label);assert.deepEqual(c[i],a[i],"M2 "+a[i].label);console.log("V_STEP "+kind+" "+a[i].label);}
console.log("V_THREE_WAY "+JSON.stringify({kind,steps:a.length,http:true,chrome:true,sqlite:true,controlled:true,human:false}));
