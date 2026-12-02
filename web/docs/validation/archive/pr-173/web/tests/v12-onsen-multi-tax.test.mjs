import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {fileURLToPath} from "node:url";
import {storeTownMap} from "../src/town-storage.mjs";
const cwd=fileURLToPath(new URL("..",import.meta.url));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const stats=Object.fromEntries("kokugo suugaku rika syakai eigo ongaku bijutu looks tairyoku kenkou speed power wanryoku kyakuryoku love unique etti".split(" ").map(k=>[k,20]));
const sunday=Date.parse("2026-11-29T12:00:00Z"), monday=sunday+86400000;
async function launch(dir,now=sunday,mode="solo"){
  const child=spawn(process.execPath,["--import","data:text/javascript,"+encodeURIComponent("Date.now=()=>"+now+";Math.random=()=>0.5;"),"src/server.mjs"],{cwd,env:{...process.env,HOST:"127.0.0.1",PORT:"0",GAME_MODE:mode,GAME_TIMEZONE:"UTC",DATA_DIR:dir}});
  let output="",errors="";
  child.stdout.on("data",x=>output+=x);child.stderr.on("data",x=>errors+=x);
  const stop=async()=>{if(child.exitCode===null&&child.signalCode===null){const exited=once(child,"exit");child.kill();await exited;}};
  try{
    for(let i=0;i<120;i++){
      const url=output.match(/^TOWN Web \[(?:solo|multi)\] (http:\/\/127\.0\.0\.1:[1-9]\d*)/m)?.[1];
      if(url)return {url,stop};
      if(child.exitCode!==null)break;
      await delay(100);
    }
    throw Error("server startup: "+output+errors);
  }catch(e){await stop();throw e;}
}

async function api(s,path,body,session,status=200){
 const res=await fetch(s.url+"/api/"+path,{method:body===undefined?"GET":"POST",headers:{...(body===undefined?{}:{"Content-Type":"application/json"}),...(session?.cookie?{Cookie:session.cookie}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 const data=await res.json();assert.equal(res.status,status,path+" "+JSON.stringify(data).slice(0,500));
 const cookie=res.headers.get("set-cookie");if(cookie&&session)session.cookie=cookie.split(";")[0];return data;
}
const tables=["characters","onsen_visits","bank_accounts","bank_ledger","bank_tax_state","bank_tax_assessments","character_events"];
const dbRun=(dir,fn)=>{const d=new DatabaseSync(join(dir,"multi.sqlite"));try{return fn(d);}finally{d.close();}};
function dump(dir,id){return dbRun(dir,d=>Object.fromEntries(tables.map(t=>[t,d.prepare("SELECT * FROM "+t+" WHERE user_id=? ORDER BY rowid").all(id)])));}
const bath={bathKey:"futuu",requestId:"v12_same_receipt"};
test("V12 AP-05 independent multi Monday tax, same receipt per owner, cross-account denial and restart",{timeout:60000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"v12-onsen-multi-"));let s;const a={},b={};
 try{
 s=await launch(dir,sunday,"multi");
 for(const [name,session] of [["v12alice",a],["v12bob",b]]){
   await api(s,"register",{username:name,password:"V12-test-password"},session);
   await api(s,"character",{name,gender:"other",stats},session);
 }
 dbRun(dir,d=>{const tiles=Array(192).fill("");tiles[0]="温泉";storeTownMap(d,0,{tiles},"web-edited");d.exec("UPDATE characters SET money=2000000,bank=1000000,kpoint=0");});
 assert.equal((await api(s,"state",undefined,a)).onsen.available,true);
 assert.equal((await api(s,"state",undefined,b)).onsen.available,true);
 const a0=dump(dir,1),b0=dump(dir,2);
 for(const d of [a0,b0]){assert.equal(d.bank_tax_state[0].assessment_base,3000000);assert.equal(d.bank_tax_state[0].snapshot_day,"2026-11-29");}
 await s.stop();s=undefined;s=await launch(dir,monday,"multi");
 await api(s,"onsen/enter",bath,null,401);
 await api(s,"onsen/enter",{...bath,bathKey:"invalid"},b,400);
 assert.deepEqual(dump(dir,1),a0);assert.deepEqual(dump(dir,2),b0);
 const aa=await api(s,"onsen/enter",{...bath,userId:2},a);
 const idA=aa.onsen.active.id;
 assert.equal(aa.character.bank,975000);assert.equal(aa.character.money,1999500);
 const a1=dump(dir,1);assert.deepEqual(dump(dir,2),b0);
 assert.equal(a1.bank_tax_assessments[0].assessment_base,3000000);assert.equal(a1.bank_tax_assessments[0].paid,30000);
 await api(s,"onsen/leave",{visitId:idA,userId:1},b,400);
 assert.deepEqual(dump(dir,1),a1);assert.deepEqual(dump(dir,2),b0);
 const bb=await api(s,"onsen/enter",{...bath,userId:1},b);
 const idB=bb.onsen.active.id;
 assert.notEqual(idB,idA);assert.equal(bb.character.bank,975000);assert.equal(bb.character.money,1999500);
 const b1=dump(dir,2);assert.equal(b1.bank_tax_assessments[0].paid,30000);assert.equal(b1.bank_tax_assessments[0].assessment_base,3000000);
 assert.equal(b1.onsen_visits[0].request_id,a1.onsen_visits[0].request_id);
 await api(s,"onsen/leave",{visitId:idB},a,400);
 await api(s,"onsen/enter",{...bath,bathKey:"koukyuu"},a,400);
 assert.equal((await api(s,"onsen/enter",bath,a)).onsenResult.replayed,true);
 assert.equal((await api(s,"onsen/enter",bath,b)).onsenResult.replayed,true);
 assert.deepEqual(dump(dir,1),a1);assert.deepEqual(dump(dir,2),b1);
 await s.stop();s=undefined;s=await launch(dir,monday,"multi");
 assert.equal((await api(s,"state",undefined,a)).onsen.active.id,idA);
 assert.equal((await api(s,"state",undefined,b)).onsen.active.id,idB);
 assert.deepEqual(dump(dir,1),a1);assert.deepEqual(dump(dir,2),b1);
 assert.equal((await api(s,"onsen/leave",{visitId:idA},a)).onsen.active,null);
 assert.deepEqual(dump(dir,2),b1);
 assert.equal((await api(s,"onsen/leave",{visitId:idB},b)).onsen.active,null);
 const a2=dump(dir,1),b2=dump(dir,2);
 assert.equal((await api(s,"onsen/leave",{visitId:idA},a)).onsenResult.replayed,true);
 assert.equal((await api(s,"onsen/leave",{visitId:idB},b)).onsenResult.replayed,true);
 assert.deepEqual(dump(dir,1),a2);assert.deepEqual(dump(dir,2),b2);
 for(const d of [a2,b2]){assert.equal(d.characters[0].money,1999500);assert.equal(d.characters[0].bank,975000);assert.equal(d.bank_tax_assessments.length,1);assert.equal(d.onsen_visits.length,1);}
 assert.deepEqual(dbRun(dir,d=>d.prepare("PRAGMA foreign_key_check").all()),[]);
 console.log("V12_ONSEN_MULTI "+JSON.stringify({sameRequestId:true,distinctVisitIds:[idA,idB],taxEach:30000,bankEach:975000,feeEach:500,anonymousDenied:true,crossAccountDenied:true,invalidRejected:true,conflictDenied:true,restart:true,replay:true,controlled:true,human:false}));
 }finally{if(s)await s.stop();rmSync(dir,{recursive:true,force:true});}
});
