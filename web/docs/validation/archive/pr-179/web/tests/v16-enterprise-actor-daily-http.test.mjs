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
import {readFileSync} from "node:fs";
import {parseLegacyJobs,decodeLegacyText} from "../src/engine.mjs";
const tables=["characters","enterprise_employees","enterprise_access_days","enterprise_income_days","enterprise_receipts","bank_accounts","bank_ledger","bank_tax_state","bank_tax_assessments","bank_transfers"];
const dump=dir=>dbRun(dir,db=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
const getBank=(d,id)=>d.characters.find(x=>x.user_id===id).bank;
const day=(d,id)=>d.enterprise_access_days.find(x=>x.user_id===id).last_access_day;
const verifyTax=(d,id)=>{const t=d.bank_tax_assessments.filter(x=>x.user_id===id);assert.equal(t.length,1);assert.equal(t[0].assessment_base,3000000);assert.equal(t[0].paid,30000);};
test("V16 actual multi HTTP Monday bank transfer passive recipient vs active enterprise access; rollback and restart",{timeout:90000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"v16-enterprise-daily-"));let s;const a={},b={};
 try{
 s=await launch(dir,sunday,"multi");
 for(const [name,session] of [["v16alice",a],["v16bob",b]]){await api(s,"register",{username:name,password:"V16-test-password"},session);await api(s,"character",{name,gender:"other",stats},session);}
 dbRun(dir,d=>{storeTownMap(d,3,{tiles:Array(192).fill("空地")},"web-edited");d.exec("UPDATE characters SET town_id=3,money=200000000,bank=0,kpoint=0");});
 const home=column=>({row:0,column,image:"house/kamakura.gif",interiorRank:3,payment:"cash"});
 const build=(column,id)=>({kind:"operation",image:"house/kamakura.gif",row:0,column,payment:"cash",requestId:id});
 await api(s,"house/build",home(0),a);await api(s,"enterprise/build",build(1,"v16_build_alice"),a);
 await api(s,"house/build",home(2),b);const company=(await api(s,"enterprise/build",build(3,"v16_build_bob"),b)).enterpriseResult.houseId;
 // Controlled fixture: choose an actual source job with a unique name and positive salary.
 // The source income formula is floor((salary*10+score*10)/4); do not use the implementation as oracle.
 const jobs=parseLegacyJobs(decodeLegacyText(readFileSync(new URL("../../dat_dir/job.cgi",import.meta.url))));
 const job=jobs.find(j=>j.salary>0&&jobs.filter(k=>k.originalName===j.originalName).length===1);assert.ok(job);
 const income=id=>Math.trunc((job.salary*10+id*100*10)/4);
 dbRun(dir,d=>{d.exec("UPDATE characters SET money=2000000,bank=1000000");
  for(const id of [1,2]){const row=d.prepare("SELECT data_json FROM enterprise_employees WHERE owner_user_id=? AND kind='operation' AND slot=0").get(id);const employee={...JSON.parse(row.data_json),job:job.originalName,score:id*100};d.prepare("UPDATE enterprise_employees SET data_json=? WHERE owner_user_id=? AND kind='operation' AND slot=0").run(JSON.stringify(employee),id);}
 });
 for(const session of [a,b])await api(s,"state",undefined,session);
 const before=dump(dir);assert.deepEqual(before.bank_tax_state.map(x=>x.assessment_base),[3000000,3000000]);assert.equal(before.enterprise_income_days.length,0);assert.equal(day(before,1),"2026-11-29");assert.equal(day(before,2),"2026-11-29");
 await s.stop();s=undefined;s=await launch(dir,monday,"multi");
 const transfer={recipientName:"v16bob",amount:10000,requestId:"v16_monday_transfer_1"};
 // Fault in the recipient's transfer ledger, after sender daily payout, must roll back all.
 dbRun(dir,d=>d.exec("CREATE TRIGGER v16_transfer_fault BEFORE INSERT ON bank_transfers BEGIN SELECT RAISE(ABORT,'v16 transfer fault'); END;"));
 const f=await api(s,"bank/transfer",transfer,a,400);assert.match(f.error,/v16 transfer fault/);dbRun(dir,d=>d.exec("DROP TRIGGER v16_transfer_fault"));assert.deepEqual(dump(dir),before);
 const t=await api(s,"bank/transfer",transfer,a);assert.equal(t.transferResult.duplicate,false);
 const passive=dump(dir);assert.equal(getBank(passive,1),965000+income(1));assert.equal(getBank(passive,2),985000);verifyTax(passive,1);verifyTax(passive,2);
 assert.equal(day(passive,1),"2026-11-30");assert.equal(day(passive,2),"2026-11-29");
 assert.deepEqual(passive.enterprise_income_days.map(x=>x.owner_user_id),[1]);assert.equal(passive.bank_transfers.length,1);
 // B's first actual access after passive banking: failure must roll back income, access marker, receipt.
 const open={houseId:company,action:"open",requestId:"v16_bob_open_1"};
 dbRun(dir,d=>d.exec("CREATE TRIGGER v16_access_fault BEFORE UPDATE ON enterprise_access_days WHEN NEW.user_id=2 BEGIN SELECT RAISE(ABORT,'v16 access fault'); END;"));
 const f2=await api(s,"enterprise/action",open,b,400);assert.match(f2.error,/v16 access fault/);dbRun(dir,d=>d.exec("DROP TRIGGER v16_access_fault"));assert.deepEqual(dump(dir),passive);
 const done=await api(s,"enterprise/action",open,b);assert.equal(done.enterpriseResult.replayed,false);
 const active=dump(dir);assert.equal(getBank(active,2),985000+income(2));assert.equal(getBank(active,1),965000+income(1));assert.equal(day(active,2),"2026-11-30");assert.deepEqual(active.enterprise_income_days.map(x=>x.owner_user_id).sort(),[1,2]);verifyTax(active,1);verifyTax(active,2);
 assert.equal((await api(s,"bank/transfer",transfer,a)).transferResult.duplicate,true);
 assert.equal((await api(s,"enterprise/action",open,b)).enterpriseResult.replayed,true);
 await s.stop();s=undefined;s=await launch(dir,monday,"multi");
 await api(s,"state",undefined,a);await api(s,"state",undefined,b);
 const final=dump(dir);assert.deepEqual(final,active);
 assert.deepEqual(dbRun(dir,d=>d.prepare("PRAGMA foreign_key_check").all()),[]);
 console.log("V16_ENTERPRISE_DAILY_HTTP "+JSON.stringify({sourceJob:job.originalName,salary:job.salary,senderIncome:income(1),recipientIncome:income(2),senderBank:getBank(final,1),recipientBank:getBank(final,2),taxEach:30000,passiveBank:getBank(passive,2),passiveDay:day(passive,2),activeDay:day(final,2),transferFaultRollback:true,accessFaultRollback:true,replayRestart:true,controlled:true,human:false}));
 }finally{if(s)await s.stop();rmSync(dir,{recursive:true,force:true});}
});
