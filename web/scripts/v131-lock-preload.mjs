// V131 diagnostic only; no production loading.
import {DatabaseSync} from "node:sqlite";
import {appendFileSync,existsSync,writeFileSync} from "node:fs";
import {join} from "node:path";
const dir=process.env.V131_TRACE_DIR,mode=process.env.V131_MODE;
const role=process.argv[1]?.endsWith("/src/server.mjs")?"server":"test";
const marker=n=>join(dir,n);
const sleep=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
const record=(kind,extra={})=>appendFileSync(marker("trace.jsonl"),JSON.stringify({kind,role,pid:process.pid,ns:process.hrtime.bigint().toString(),...extra})+"\n");
const stack=()=>new Error().stack.split("\n").slice(2,10).map(s=>s.trim());
let held=false;
const exec=DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec=function(sql,...args){
 const op=String(sql).trim().toUpperCase();
 if(!/^(BEGIN(?: IMMEDIATE)?|COMMIT|ROLLBACK);?$/.test(op))return exec.call(this,sql,...args);
 record("tx-enter",{op,stack:stack()});
 try{
  const result=exec.call(this,sql,...args);record("tx-ok",{op});
  if(role==="server"&&mode!=="observe"&&op==="BEGIN IMMEDIATE"&&existsSync(marker("arm"))&&!existsSync(marker("held"))){
   held=true;record("controlled-held",{op,stack:stack()});writeFileSync(marker("held"),String(process.pid));
   const deadline=Date.now()+10000;
   while(!existsSync(marker("attempt"))&&Date.now()<deadline)sleep(10);
   if(!existsSync(marker("attempt")))throw Error("V131 controlled fixture never attempted");
   sleep(700);record("controlled-resume",{op});
  }
  if(held&&(op==="COMMIT"||op==="ROLLBACK")){record("controlled-release",{op});held=false;}
  return result;
 }catch(e){record("tx-error",{op,code:e.code,message:e.message});throw e;}
};
const statements=new WeakMap(),installed=new WeakSet(),prepare=DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare=function(sql,...args){
 const stmt=prepare.call(this,sql,...args);
 if(role==="test"&&String(sql)==="UPDATE characters SET bank=100000000 WHERE name=?")statements.set(stmt,true);
 const proto=Object.getPrototypeOf(stmt);
 if(!installed.has(proto)){
  installed.add(proto);const run=proto.run;
  proto.run=function(...values){
   if(!statements.has(this))return run.apply(this,values);
   record("fixture-enter",{stack:stack()});
   if(mode!=="observe")writeFileSync(marker("attempt"),String(process.pid));
   try{const result=run.apply(this,values);record("fixture-ok",{changes:Number(result.changes)});return result;}
   catch(e){record("fixture-error",{code:e.code,message:e.message});throw e;}
  };
 }
 return stmt;
};
