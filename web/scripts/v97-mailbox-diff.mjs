import assert from "node:assert/strict";
import {readFileSync,writeFileSync,unlinkSync,mkdirSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join,resolve} from "node:path";
const source=readFileSync(new URL("./v31-mailbox-scenario.mjs",import.meta.url));
function run(root){
 const path=join(resolve(root),"web/scripts/v97-mailbox-generated.mjs");
 mkdirSync(join(resolve(root),"web/scripts"),{recursive:true});
 writeFileSync(path,source,{flag:"wx"});
 try{
  const r=spawnSync(process.execPath,["--test",path],{cwd:root,encoding:"utf8",maxBuffer:32*1024*1024,env:{...process.env,TZ:"UTC"}});
  if(r.error)throw r.error;
  const lines=r.stdout.split("\n");
  console.log(lines.filter(l=>!l.includes("# V31_NODE ")).join("\n"));
  if(r.stderr)console.log(r.stderr);
  assert.equal(r.status,0,root);
  const data=lines.filter(l=>l.includes("# V31_NODE ")).map(l=>JSON.parse(Buffer.from(l.split("# V31_NODE ")[1],"base64").toString("utf8")));
  assert.equal(data.length,10);return data;
 }finally{unlinkSync(path);}
}
const outcomes=[],errors=[];
for(const root of process.argv.slice(2)){try{outcomes.push(run(root));}catch(e){errors.push(e);console.error(root,e);}}
if(errors.length)throw new AggregateError(errors,"V97 mailbox candidate failure");
assert.equal(outcomes.length,2);
for(let i=0;i<10;i++){
 assert.deepEqual(outcomes[0][i],outcomes[1][i],"V97 mailbox diff "+outcomes[0][i].label);
 console.log("V97_MAILBOX_STEP "+outcomes[0][i].label);
}
console.log("V97_MAILBOX_DIFF "+JSON.stringify({steps:10,dom:true,schema:true,rows:true,widths:[1440,768,375],controlled:true,human:false}));
