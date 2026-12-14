// V20: generate an instrumented sibling of the exact historical test.
// Only observe the same predicate and failure; do not fix waits or retry game actions.
import {readFileSync,writeFileSync,unlinkSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
const source=new URL("../tests/browser-viewport-smoke.test.mjs",import.meta.url);
const dest=new URL("./v20-generated-c-league.mjs",import.meta.url);
let s=readFileSync(source,"utf8");
const target='test("Chrome C 聯賽：實際培育、模仿者比賽、戰報與手機視窗"';
const start=s.indexOf(target);assert.ok(start>=0);
const old='await chrome.send("Page.navigate",{url:web.url});await until(chrome,"!document.querySelector(\'#create\')?.hidden","建角入口");';
const i=s.indexOf(old,start);assert.ok(i>=0);
const replacement=`await chrome.send("Network.enable");
    await chrome.send("Page.navigate",{url:web.url});
    for(let i=0;i<80;i++){
      const probe=await evaluate(chrome,"(()=>{const e=document.querySelector('#create');return {predicate:!e?.hidden,exists:!!e,hidden:e?.hidden??null,form:!!document.querySelector('#create-form [name=name]'),ready:document.readyState,url:location.href,title:document.title}})()");
      console.log("V20_NAV "+JSON.stringify(probe));
      if(probe.predicate)break;
      if(i===79)throw new Error("Chrome UI 未達指定狀態：建角入口");
      await pause(150);
    }`;
s=s.slice(0,i)+replacement+s.slice(i+old.length);
const originalFill='  assert.ok(result,"無法填入表單："+selector);';
assert.equal(s.split(originalFill).length,2);
s=s.replace(originalFill,`  if(!result){
    try{console.log("V20_FILL_FAILURE "+JSON.stringify(await evaluate(cdp,"(()=>({ready:document.readyState,url:location.href,title:document.title,create:!!document.querySelector('#create'),form:!!document.querySelector('#create-form'),body:document.body?.innerText?.slice(0,600),resources:performance.getEntriesByType('resource').map(x=>({name:x.name,status:x.responseStatus,duration:x.duration}))}))()")));}catch(e){console.log("V20_DIAGNOSTIC_FAILURE "+e.message);}
  }
  assert.ok(result,"無法填入表單："+selector);`);
assert.equal(!({querySelector:()=>null}).querySelector("#create")?.hidden,true);
console.log("V20_STATIC_MISSING_ELEMENT_PREDICATE true");
writeFileSync(dest,s,{flag:"wx"});
try{
  const result=spawnSync(process.execPath,["--test","--test-name-pattern","^Chrome C 聯賽：實際培育、模仿者比賽、戰報與手機視窗$",fileURLToPath(dest)],{stdio:"inherit"});
  if(result.error)throw result.error;
  process.exitCode=result.status??1;
}finally{unlinkSync(dest);}
