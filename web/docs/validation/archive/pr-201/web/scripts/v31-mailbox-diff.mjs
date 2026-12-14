import assert from "node:assert/strict";
import {readFileSync,writeFileSync,unlinkSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join,resolve} from "node:path";
const [base,candidate,route]=process.argv.slice(2).map(x=>resolve(x));
const source=readFileSync(new URL("./v31-mailbox-scenario.mjs",import.meta.url),"utf8");
function run(root){
 const path=join(root,"web/scripts/v31-generated-scenario.mjs");
 writeFileSync(path,source,{flag:"wx"});
 try{
  const r=spawnSync(process.execPath,["--test",path],{cwd:root,encoding:"utf8",maxBuffer:32*1024*1024});
  if(r.error)throw r.error;
  const lines=r.stdout.split("\n");
  console.log(lines.filter(l=>!l.includes("V31_NODE ")).join("\n"));if(r.stderr)console.log(r.stderr);
  assert.equal(r.status,0,"browser scenario failed: "+root);
  const data=lines.filter(l=>l.includes("# V31_NODE ")).map(l=>JSON.parse(Buffer.from(l.split("# V31_NODE ")[1],"base64").toString("utf8")));
  assert.equal(data.length,10);return data;
 }finally{unlinkSync(path);}
}
const a=run(base),b=run(candidate),c=run(route);
for(let i=0;i<a.length;i++){
 assert.equal(a[i].label,b[i].label);
 assert.deepEqual(a[i],b[i],"M1 DOM/SQLite diff at "+a[i].label);
 assert.deepEqual(a[i],c[i],"M2 DOM/SQLite diff at "+a[i].label);
 console.log("V31_DIFF_STEP "+a[i].label);
}
console.log("V31_DIFF "+JSON.stringify({steps:a.length,dom:true,schema:true,inventoryAndTransactions:true,widths:[1440,768,375],controlled:true,human:false}));
