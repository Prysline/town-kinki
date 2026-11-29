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

const dbRun=(dir,fn)=>{const db=new DatabaseSync(join(dir,"multi.sqlite"));try{return fn(db);}finally{db.close();}};
const tables=["characters","houses","house_events","house_remodel_events","enterprise_buildings","enterprise_employees","enterprise_receipts","bank_accounts","bank_ledger","bank_tax_state","bank_tax_assessments","town_maps"];
const dump=dir=>dbRun(dir,db=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
function verify(dir,id,oldBase,paid,bank,money,newBase){
 const db=dump(dir),c=db.characters.find(r=>r.user_id===id),tax=db.bank_tax_assessments.filter(r=>r.user_id===id),s=db.bank_tax_state.find(r=>r.user_id===id);
 assert.equal(c.bank,bank);assert.equal(c.money,money);assert.equal(tax.length,1);assert.equal(tax[0].assessment_base,oldBase);assert.equal(tax[0].paid,paid);assert.equal(s.assessment_base,newBase);assert.equal(s.snapshot_day,"2026-11-30");
}
test("V15 enterprise actual multi HTTP Monday first remodel, train, build; tax, fault and replay",{timeout:90000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"v15-enterprise-http-"));let s;const a={},b={},c={};
 try{
 s=await launch(dir,sunday,"multi");
 for(const [name,session] of [["v15alice",a],["v15bob",b],["v15carol",c]]){await api(s,"register",{username:name,password:"V15-test-password"},session);await api(s,"character",{name,gender:"other",stats},session);}
 dbRun(dir,d=>{storeTownMap(d,3,{tiles:Array(192).fill("空地")},"web-edited");d.exec("UPDATE characters SET town_id=3,money=200000000,bank=0,kpoint=0");});
 const home=(column)=>({row:0,column,image:"house/kamakura.gif",interiorRank:3,payment:"cash"});
 const build=(column,id)=>({kind:"operation",image:"house/kamakura.gif",row:0,column,payment:"cash",requestId:id});
 await api(s,"house/build",home(0),a);
 const opA=(await api(s,"enterprise/build",build(1,"v15_sunday_a"),a)).enterpriseResult.houseId;
 await api(s,"house/build",home(2),b);
 const opB=(await api(s,"enterprise/build",build(3,"v15_sunday_b"),b)).enterpriseResult.houseId;
 await api(s,"house/build",home(4),c);
 dbRun(dir,d=>{d.exec("UPDATE characters SET money=2000000,bank=1000000 WHERE user_id IN (1,2); UPDATE characters SET money=9000000,bank=1000000 WHERE user_id=3;");});
 for(const session of [a,b,c])await api(s,"state",undefined,session);
 const before=dump(dir);assert.deepEqual(before.bank_tax_state.map(r=>r.assessment_base),[3000000,3000000,10000000]);assert.equal(before.bank_tax_assessments.length,0);
 await s.stop();s=undefined;s=await launch(dir,monday,"multi");
 const remodel={houseId:opA,image:"house/kamakura.gif",requestId:"v15_monday_remodel"};
 await api(s,"enterprise/remodel",remodel,b,400);assert.deepEqual(dump(dir),before);
 dbRun(dir,d=>d.exec("CREATE TRIGGER v15_remodel_fault BEFORE INSERT ON house_remodel_events BEGIN SELECT RAISE(ABORT,'v15 remodel fault'); END;"));
 const failed=await api(s,"enterprise/remodel",remodel,a,400);assert.match(failed.error,/v15 remodel fault/);
 dbRun(dir,d=>d.exec("DROP TRIGGER v15_remodel_fault"));assert.deepEqual(dump(dir),before);
 const ra=await api(s,"enterprise/remodel",remodel,a);assert.equal(ra.enterpriseResult.quote.total,1000000);
 verify(dir,1,3000000,30000,975000,1000000,1975000);
 assert.deepEqual(dump(dir).bank_tax_state.filter(r=>r.user_id!==1),before.bank_tax_state.filter(r=>r.user_id!==1));
 const train={houseId:opB,action:"train",indices:[0],stat:"kokugo",amount:10,payment:"cash",requestId:"v15_monday_train"};
 const rb=await api(s,"enterprise/action",train,b);assert.equal(rb.enterpriseResult.cost,20000);
 verify(dir,2,3000000,30000,975000,1980000,2955000);
 const buildC=build(5,"v15_monday_build");
 const rc=await api(s,"enterprise/build",buildC,c);assert.equal(rc.enterpriseResult.quote.total,7000000);
 verify(dir,3,10000000,100000,905000,2000000,2905000);
 const saved=dump(dir);
 await s.stop();s=undefined;s=await launch(dir,monday,"multi");
 for(const [route,args,session] of [["enterprise/remodel",remodel,a],["enterprise/action",train,b],["enterprise/build",buildC,c]])assert.equal((await api(s,route,args,session)).enterpriseResult.replayed,true);
 assert.deepEqual(dump(dir),saved);
 assert.equal(saved.bank_tax_assessments.length,3);assert.deepEqual(dbRun(dir,d=>d.prepare("PRAGMA foreign_key_check").all()),[]);
 console.log("V15_ENTERPRISE_HTTP_TAX "+JSON.stringify({remodel:{priorBase:3000000,tax:30000,bank:975000,cash:1000000},train:{priorBase:3000000,tax:30000,bank:975000,cash:1980000},build:{priorBase:10000000,tax:100000,bank:905000,cash:2000000},faultRollback:true,crossDenied:true,restartReplay:true,controlled:true,human:false}));
 }finally{if(s)await s.stop();rmSync(dir,{recursive:true,force:true});}
});
