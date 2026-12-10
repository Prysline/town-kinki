import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {DatabaseSync} from "node:sqlite";
const roots=[process.env.V148_BEFORE_WEB,process.env.V148_AFTER_WEB];
assert.ok(roots.every(Boolean));
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(k=>[k,20]));
const creds=["alpha","beta","gamma"].map(x=>({username:"v148mail"+x,password:"v148-mail-"+x+"-12345"}));
const names=["升級寄件甲","升級收件乙","升級第三丙"];
async function start(root,directory){
 const child=spawn(process.execPath,["src/server.mjs"],{cwd:root,env:{...process.env,HOST:"127.0.0.1",PORT:"0",GAME_MODE:"multi",DATA_DIR:directory}});
 let output="",errors="";child.stdout.on("data",x=>output+=x);child.stderr.on("data",x=>errors+=x);
 for(let i=0;i<100;i++){if(child.exitCode!==null)break;const url=output.match(/^TOWN Web \[multi\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];if(url){try{if((await fetch(url+"/api/state",{signal:AbortSignal.timeout(500)})).ok)return {child,url};}catch{}}await pause(100);}
 child.kill();throw Error(output+errors);
}
async function stop(srv){if(!srv||srv.child.exitCode!==null||srv.child.signalCode!==null)return;const exited=once(srv.child,"exit");srv.child.kill();await exited;}
async function request(srv,route,body,cookie){
 const r=await fetch(srv.url+"/api/"+route,{method:body===undefined?"GET":"POST",headers:{...(body===undefined?{}:{"Content-Type":"application/json"}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 return {status:r.status,data:await r.json(),cookie:r.headers.get("set-cookie")?.split(";")[0]};
}
async function ok(srv,route,body,cookie){const r=await request(srv,route,body,cookie);assert.equal(r.status,200,route+": "+JSON.stringify(r.data));return r;}
function inspect(directory,upgrade,seed=false){
 const db=new DatabaseSync(join(directory,"multi.sqlite"));
 try{
  const tables=["private_mail_events","gift_mail_messages"];
  const cols=tables.map(t=>db.prepare("PRAGMA table_info("+t+")").all().find(c=>c.name==="kpoint_amount"));
  assert.ok(cols.every(c=>upgrade?c&&c.notnull===1&&String(c.dflt_value)==="0":!c));
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  const rows=db.prepare("SELECT id,user_id,private_event_id,direction,other_name,message,created_at"+(upgrade?",kpoint_amount":"")+" FROM gift_mail_messages ORDER BY id").all().map(x=>({...x}));
  if(seed){db.exec("BEGIN IMMEDIATE");try{for(let i=0;i<3;i++)assert.equal(db.prepare("UPDATE characters SET kpoint=? WHERE name=?").run([12,-4,8][i],names[i]).changes,1);db.exec("COMMIT");}catch(e){db.exec("ROLLBACK");throw e;}}
  return rows;
 }finally{db.close();}
}
test("V148 actual pre-version SQLite upgrade: ordinary mail then controlled K-point attachment and cross-account restart",{timeout:90000},async()=>{
 const directory=mkdtempSync(join(tmpdir(),"town-v148-mail-upgrade-"));let srv=null;
 try{
  srv=await start(roots[0],directory);
  let cookies=[];
  for(let i=0;i<3;i++){const a=await ok(srv,"register",creds[i]);assert.ok(a.cookie);cookies.push(a.cookie);await ok(srv,"character",{name:names[i],gender:"other",stats},a.cookie);}
  const states=async()=>Promise.all(cookies.map(async c=>(await ok(srv,"state",undefined,c)).data));
  const login=async()=>{cookies=await Promise.all(creds.map(async c=>{const a=await ok(srv,"login",c);assert.ok(a.cookie);return a.cookie;}));};
  const plain={recipientName:names[1],message:"真正舊版普通信",requestId:"v148_old_plain_01"};
  const old=(await ok(srv,"mail/send",plain,cookies[0])).data;assert.equal(old.mailResult.replayed,false);
  const oldStates=await states();assert.deepEqual(oldStates.map(s=>s.mailbox.length),[1,1,0]);assert.equal(oldStates[1].mailbox[0].message,plain.message);
  await stop(srv);srv=null;
  const original=inspect(directory,false,true);assert.equal(original.length,2);
  srv=await start(roots[1],directory);await login();
  const upgraded=await states();assert.deepEqual(upgraded.map(s=>s.character.kpoint),[12,-4,8]);
  assert.deepEqual(upgraded.map(s=>s.mailbox),oldStates.map(s=>s.mailbox));
  const scopes=upgraded.map(s=>s.enterpriseReceiptScope);assert.equal(new Set(scopes).size,3);assert.ok(scopes.every(s=>/^[a-f0-9]{64}$/.test(s)));
  assert.equal((await ok(srv,"mail/send",plain,cookies[0])).data.mailResult.replayed,true);
  assert.equal((await request(srv,"mail/send",{...plain,kpointAmount:1},cookies[0])).status,400);
  const positive={recipientName:names[1],message:"升級後真附件",requestId:"v148_new_kpoint_01",kpointAmount:5};
  assert.equal((await request(srv,"mail/send",{...positive,kpointAmount:13},cookies[0])).status,400);
  const sent=(await ok(srv,"mail/send",positive,cookies[0])).data;
  assert.equal(sent.mailResult.kpointAmount,5);assert.equal(sent.mailResult.replayed,false);
  const after=await states();assert.deepEqual(after.map(s=>s.character.kpoint),[7,1,8]);assert.deepEqual(after.map(s=>s.mailbox.length),[2,2,0]);
  const copies=after.slice(0,2).map(s=>s.mailbox.find(m=>m.message===positive.message));
  assert.deepEqual(copies.map(m=>[m.direction,m.kpointAmount]),[["sent",5],["inbox",5]]);
  assert.equal((await request(srv,"mail/delete",{mailId:copies[1].id},cookies[2])).status,400);
  await stop(srv);srv=null;
  const rows=inspect(directory,true);assert.equal(rows.length,4);
  assert.deepEqual(rows.filter(r=>r.message===plain.message).map(({kpoint_amount,...r})=>{assert.equal(kpoint_amount,0);return r;}),original);
  assert.deepEqual(rows.filter(r=>r.message===positive.message).map(r=>r.kpoint_amount),[5,5]);
  srv=await start(roots[1],directory);await login();
  const restarted=await states();assert.deepEqual(restarted.map(s=>s.enterpriseReceiptScope),scopes);assert.deepEqual(restarted.map(s=>s.character.kpoint),[7,1,8]);
  assert.deepEqual(restarted.map(s=>s.mailbox),after.map(s=>s.mailbox));
  assert.equal((await ok(srv,"mail/send",positive,cookies[0])).data.mailResult.replayed,true);
  await ok(srv,"mail/delete",{mailId:copies[0].id},cookies[0]);
  const final=await states();assert.deepEqual(final.map(s=>s.mailbox.length),[1,2,0]);assert.deepEqual(final.map(s=>s.character.kpoint),[7,1,8]);
  console.log("V148_MAIL_UPGRADE "+JSON.stringify({human:false,controlledKpointFixture:true,realPreDb:true,realHTTP:true,oldRows:2,upgradedRows:4,initialKpoints:[12,-4,8],finalKpoints:[7,1,8],mailboxCounts:[1,2,0],schemaAdded:2,legacyReplay:true,attachmentReplay:true,outsiderRejected:true,restarts:2,stableScope:true}));
 }finally{await stop(srv);rmSync(directory,{recursive:true,force:true});}
});
