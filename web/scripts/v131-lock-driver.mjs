import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdirSync,rmSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join,resolve} from "node:path";
const [target,traceRoot,preload]=process.argv.slice(2);
const path=join(target,"web/tests/browser-viewport-smoke.test.mjs"),original=readFileSync(path,"utf8");
const diag=join(target,"web/tests/v131-tap147-diagnostic.mjs");
const old='    await create("m1storeowner","模組商店屋主");\n    const db=new DatabaseSync(join(directory,"multi.sqlite"));\n    try{db.prepare("UPDATE characters SET bank=100000000 WHERE name=?").run("模組商店屋主");}\n    finally{db.close();}';
assert.equal(original.split(old).length,2);
const pattern="Chrome M1：多人住宅商店屋主改價、訪客真實購入、收據與三視埠";
const controlled=mode=>original.replace('import { mkdtempSync, rmSync, readFileSync } from "node:fs";','import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync } from "node:fs";').replace(old,
'    await create("m1storeowner","模組商店屋主");\n'+
'    const traceDir=process.env.V131_TRACE_DIR;\n'+
'    writeFileSync(join(traceDir,"arm"),"1");\n'+
'    const pendingState=get("state");\n'+
'    try{\n'+
'      const deadline=Date.now()+10000;\n'+
'      while(!existsSync(join(traceDir,"held"))&&Date.now()<deadline)await pause(10);\n'+
'      assert.ok(existsSync(join(traceDir,"held")),"server acquired real BEGIN IMMEDIATE");\n'+
'      const db=new DatabaseSync(join(directory,"multi.sqlite"));\n'+
'      try{'+(mode==="wait"?'db.exec("PRAGMA busy_timeout=5000");':'')+'assert.equal(Number(db.prepare("UPDATE characters SET bank=100000000 WHERE name=?").run("模組商店屋主").changes),1);}\n'+
'      finally{db.close();}\n'+
'    }finally{assert.equal((await pendingState).status,200,"actual concurrent state request");}');
function run(mode){
 const dir=join(traceRoot,mode);mkdirSync(dir,{recursive:true});
 if(mode!=="observe")writeFileSync(diag,controlled(mode));
 const r=spawnSync(process.execPath,["--test","--test-name-pattern",pattern,mode==="observe"?path:diag],{cwd:join(target,"web"),encoding:"utf8",timeout:120000,maxBuffer:8*1024*1024,env:{...process.env,V131_MODE:mode,V131_TRACE_DIR:dir,NODE_OPTIONS:"--import="+resolve(preload)}});
 console.log("V131_MODE "+mode+" exit="+r.status+" signal="+r.signal);console.log(r.stdout);console.log(r.stderr);
 if(r.error)throw r.error;
 const events=readFileSync(join(dir,"trace.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
 const f=events.filter(e=>e.kind.startsWith("fixture-")),held=events.filter(e=>e.kind.startsWith("controlled-"));
 const focus=events.filter(e=>e.kind==="tx-error"||e.kind==="tx-enter"&&e.stack?.some(s=>/snapshot|Snapshot/.test(s)));
 console.log("V131_TRACE "+JSON.stringify({mode,fixture:f,controlled:held,snapshotTransactions:focus,events:events.length,controlledOnly:mode!=="observe",human:false}));
 assert.equal(f.filter(e=>e.kind==="fixture-enter").length,1);
 const enter=f.find(e=>e.kind==="fixture-enter");
 if(mode==="observe"){
  assert.ok(r.status===0||r.status===1);
  if(r.status!==0)assert.ok(f.some(e=>e.kind==="fixture-error"&&e.message==="database is locked"),"different original failure stays red");
  return {exit:r.status,fixture:f.at(-1),naturalScheduleInstrumented:true};
 }
 const lock=held.find(e=>e.kind==="controlled-held"),release=held.find(e=>e.kind==="controlled-release");
 assert.ok(lock&&release&&lock.pid===release.pid&&lock.pid!==enter.pid);
 assert.equal(release.op,"COMMIT");
 assert.ok(BigInt(lock.ns)<BigInt(enter.ns)&&BigInt(enter.ns)<BigInt(release.ns));
 assert.ok(lock.stack.some(s=>/snapshot|Snapshot/.test(s)));
 if(mode==="zero"){
  const e=f.find(e=>e.kind==="fixture-error");assert.equal(r.status,1);
  assert.equal(e?.code,"ERR_SQLITE_ERROR");assert.equal(e?.message,"database is locked");
  assert.ok(BigInt(e.ns)<BigInt(release.ns));assert.match(r.stdout,/not ok .*Chrome M1：多人住宅商店屋主改價/);
  return {exit:r.status,expectedFailure:true,fixture:e,lock,release};
 }
 assert.equal(r.status,0,"all original downstream assertions");
 const ok=f.find(e=>e.kind==="fixture-ok");assert.equal(ok?.changes,1);
 assert.ok(BigInt(ok.ns)>BigInt(held.find(e=>e.kind==="controlled-resume").ns));
 assert.match(r.stdout,/ok .*Chrome M1：多人住宅商店屋主改價/);
 return {exit:r.status,fixture:ok,lock,release};
}
try{
 const results={observe:run("observe"),zero:run("zero"),wait:run("wait")};
 console.log("V131_RESULT "+JSON.stringify({results,historyRootProven:false,productChanged:false,human:false}));
}finally{rmSync(diag,{force:true});assert.equal(readFileSync(path,"utf8"),original);}
