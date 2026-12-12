import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
const root=process.env.TOWN_TARGET_WEB;
assert.ok(root);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const stats=Object.fromEntries("kokugo suugaku rika syakai eigo ongaku bijutu looks tairyoku kenkou speed power wanryoku kyakuryoku love unique etti".split(" ").map(k=>[k,20]));
async function start(mode,dir){
  const child=spawn(process.execPath,["src/server.mjs"],{cwd:root,env:{...process.env,HOST:"127.0.0.1",PORT:"0",GAME_MODE:mode,DATA_DIR:dir}});
  let output="",errors="";
  child.stdout.on("data",x=>output+=x);child.stderr.on("data",x=>errors+=x);
  for(let i=0;i<120;i++){
    if(child.exitCode!==null)break;
    const url=output.match(/^TOWN Web \[(?:solo|multi)\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];
    if(url)try{if((await fetch(url+"/api/state",{signal:AbortSignal.timeout(500)})).ok)return {child,url};}catch{}
    await pause(100);
  }
  child.kill();throw Error(output+errors);
}
async function stop(s){if(s&&s.child.exitCode===null&&s.child.signalCode===null){const p=once(s.child,"exit");s.child.kill();await p;}}
async function req(s,path,body,cookie){
  const r=await fetch(s.url+"/api/"+path,{method:body===undefined?"GET":"POST",headers:{...(body===undefined?{}:{"Content-Type":"application/json"}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  return {status:r.status,data:await r.json(),cookie:r.headers.get("set-cookie")?.split(";")[0]};
}
async function ok(s,path,body,cookie){const r=await req(s,path,body,cookie);assert.equal(r.status,200,path+" "+JSON.stringify(r.data));return r.data;}

test("V159 coupon lifecycle: actual two-account HTTP use rollback, receipt replay, positive ledger and explicit open",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v159-coupon-"));let s;
 const line=9000001;
 const withDb=fn=>{const db=new DatabaseSync(join(dir,"multi.sqlite"));try{db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");return fn(db);}finally{db.close();}};
 const saved=()=>withDb(db=>Object.fromEntries(["characters","character_coupons","legacy_inventory_items","legacy_item_usage","legacy_item_use_history","sqlite_sequence"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
 const ledger=()=>withDb(db=>db.prepare("SELECT user_id,quantity FROM character_coupons ORDER BY user_id").all().map(x=>[x.user_id,x.quantity]));
 const durable=()=>withDb(db=>Object.fromEntries(["legacy_inventory_items","legacy_item_usage","legacy_item_use_history"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
 try{
  s=await start("multi",dir);
  const cookies=[];
  for(const [i,name] of [[0,"券交易甲"],[1,"券交易乙"]]){
   const r=await req(s,"register",{username:"v159coupon_"+i,password:"isolated-test-"+i});assert.equal(r.status,200);assert.ok(r.cookie);cookies.push(r.cookie);
   await ok(s,"character",{name,gender:"other",stats},r.cookie);
  }
  const [a,b]=cookies;
  const ids=withDb(db=>db.prepare("SELECT user_id FROM characters ORDER BY user_id").all().map(r=>r.user_id));
  const [uid,other]=ids;assert.equal(ids.length,2);
  // Controlled 33-field archive fixture follows the pinned A legacy-item-use test format.
  // It is not a claim of naturally acquired medicine or coupons.
  withDb(db=>{
   db.exec("DELETE FROM character_coupons");
   for(const id of ids)db.prepare("INSERT INTO character_coupons(user_id,quantity) VALUES(?,0)").run(id);
   const fields=Array(33).fill("");
   fields[0]="薬";fields[1]="風邪薬";fields[9]="風邪,10";
   for(const i of [2,3,4,5,6,7,8,10,11,12,13,14,15,16,18,19,20,25,26,27,28])fields[i]="0";
   fields[17]="1500";fields[21]="3";fields[22]="回";fields[23]="0";fields[30]=String(Math.floor(Date.now()/1000)-10);
   db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(uid,"00042",line,fields[0],fields[1],fields[9],3,"回",Number(fields[30]),0,JSON.stringify(fields));
  });
  const zero=[[uid,0],[other,0]];
  await ok(s,"state",undefined,a);await ok(s,"state",undefined,b);assert.deepEqual(ledger(),zero);
  await stop(s);s=null;s=await start("multi",dir);assert.deepEqual(ledger(),zero);
  const p={sourceLine:line,requestId:"v159_coupon_atomic"};
  const before=saved();
  assert.equal((await req(s,"inventory/legacy/use",p,b)).status,400);
  assert.equal((await req(s,"inventory/open",{userId:uid},b)).status,400);
  assert.deepEqual(saved(),before);
  withDb(db=>db.exec("CREATE TRIGGER v159_coupon_fault BEFORE DELETE ON character_coupons BEGIN SELECT RAISE(ABORT,'v159 controlled coupon cleanup fault'); END"));
  const failed=await req(s,"inventory/legacy/use",p,a);assert.equal(failed.status,400);assert.match(failed.data.error,/v159 controlled coupon cleanup fault/);
  assert.deepEqual(saved(),before);
  withDb(db=>db.exec("DROP TRIGGER v159_coupon_fault"));
  const used=await ok(s,"inventory/legacy/use",p,a);
  assert.equal(used.itemUseResult.replayed,false);assert.deepEqual(ledger(),[[other,0]]);
  const committed=durable();
  assert.equal(committed.legacy_item_usage.find(x=>x.user_id===uid&&x.source_line===line).remaining,2);
  assert.equal(committed.legacy_item_use_history.filter(x=>x.user_id===uid&&x.request_id===p.requestId).length,1);
  withDb(db=>db.prepare("INSERT INTO character_coupons(user_id,quantity) VALUES(?,0)").run(uid));
  await stop(s);s=null;s=await start("multi",dir);
  const replay=await ok(s,"inventory/legacy/use",p,a);assert.equal(replay.itemUseResult.replayed,true);assert.deepEqual(replay.itemUseResult.changes,used.itemUseResult.changes);
  assert.deepEqual(ledger(),zero);assert.deepEqual(durable(),committed);
  withDb(db=>db.prepare("UPDATE character_coupons SET quantity=3 WHERE user_id=?").run(uid));
  await pause(1100);
  const pos=await ok(s,"inventory/legacy/use",{...p,requestId:"v159_coupon_positive"},a);assert.equal(pos.itemUseResult.replayed,false);
  assert.deepEqual(ledger(),[[uid,3],[other,0]]);
  assert.equal((await ok(s,"inventory/open",{},a)).removed,false);
  assert.equal((await ok(s,"inventory/open",{},b)).removed,true);assert.deepEqual(ledger(),[[uid,3]]);
  assert.equal((await ok(s,"inventory/open",{},b)).removed,false);
  console.log("V159_COUPON "+JSON.stringify({accounts:2,actualHTTP:true,controlledArchive:true,controlledZeroRows:true,faultRollback:true,remainingAfterFirst:2,replayPreservedZero:true,positivePreserved:true,explicitOtherOpen:true,restarts:2,human:false}));
 }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
