import assert from "node:assert/strict";
import {readFileSync,writeFileSync,unlinkSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join,resolve} from "node:path";
const [kind,...dirs]=process.argv.slice(2);
assert.ok(["coupon","fishing"].includes(kind));assert.equal(dirs.length,3);
const [v,http,count]=kind==="coupon"?["V39","V36",6]:["V40","V37",7];
const source=readFileSync(new URL("./"+v.toLowerCase()+"-"+kind+"-three-way-scenario.mjs",import.meta.url),"utf8");
function run(root){
 const path=join(resolve(root),"web/scripts/"+v.toLowerCase()+"-generated-scenario.mjs");
 writeFileSync(path,source,{flag:"wx"});
 try{
  const r=spawnSync(process.execPath,["--test",path],{cwd:root,encoding:"utf8",maxBuffer:64*1024*1024,env:{...process.env,TZ:"UTC"}});
  if(r.error)throw r.error;
  const lines=r.stdout.split("\n"),markers=[http+"_DIFF",v+"_NODE"];
  console.log(lines.filter(l=>!markers.some(m=>l.includes("# "+m+" "))).join("\n"));if(r.stderr)console.log(r.stderr);
  assert.equal(r.status,0,"real scenario failed: "+root);
  const decode=m=>lines.filter(l=>l.includes("# "+m+" ")).map(l=>JSON.parse(Buffer.from(l.split("# "+m+" ")[1],"base64").toString("utf8")));
  const h=decode(markers[0]),b=decode(markers[1]);assert.equal(h.length,1);assert.equal(b.length,count);return {http:h[0],browser:b};
 }finally{unlinkSync(path);}
}
const a=run(dirs[0]),b=run(dirs[1]),c=run(dirs[2]);
assert.deepEqual(a.http,b.http,"M1 HTTP/SQLite");assert.deepEqual(a.http,c.http,"M2 HTTP/SQLite");
for(let i=0;i<a.browser.length;i++){assert.deepEqual(a.browser[i],b.browser[i],"M1 DOM/SQLite "+a.browser[i].label);assert.deepEqual(a.browser[i],c.browser[i],"M2 DOM/SQLite "+a.browser[i].label);console.log(v+"_STEP "+a.browser[i].label);}
console.log(v+"_THREE_WAY "+JSON.stringify({http:true,dom:true,sqlite:true,steps:count,widths:[1440,768,375],controlled:true,human:false}));
