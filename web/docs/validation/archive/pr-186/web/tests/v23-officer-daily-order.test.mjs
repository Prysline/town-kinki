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
const tables=["enterprise_officers","enterprise_board_state","enterprise_board_posts","characters","enterprise_employees","enterprise_access_days","enterprise_income_days","enterprise_receipts","bank_accounts","bank_ledger","bank_tax_state","bank_tax_assessments","bank_transfers"];
const dump=dir=>dbRun(dir,db=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
const getBank=(d,id)=>d.characters.find(x=>x.user_id===id).bank;
const day=(d,id)=>d.enterprise_access_days.find(x=>x.user_id===id).last_access_day;
const verifyTax=(d,id)=>{const t=d.bank_tax_assessments.filter(x=>x.user_id===id);assert.equal(t.length,1);assert.equal(t[0].assessment_base,3000000);assert.equal(t[0].paid,30000);};

test("V23 actual HTTP Monday approval and dismissal order, retained staff, Tuesday payout, atomicity and restart",{timeout:90000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"v23-officer-days-"));let s;const a={},b={},c={};
 try{
 s=await launch(dir,sunday,"multi");
 for(const [name,session] of [["v23alice",a],["v23bob",b],["v23carol",c]]){await api(s,"register",{username:name,password:"V23-test-password"},session);await api(s,"character",{name,gender:"other",stats},session);}
 dbRun(dir,d=>{storeTownMap(d,3,{tiles:Array(192).fill("空地")},"web-edited");d.prepare("UPDATE characters SET town_id=3,money=200000000,bank=0,kpoint=0,stats_json=?").run(JSON.stringify(Object.fromEntries(Object.keys(stats).map(k=>[k,10000]))));});
 await api(s,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},a);
 const company=(await api(s,"enterprise/build",{kind:"corporation",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"v23_build_company"},a)).enterpriseResult.houseId;
 const run=(session,data,status=200)=>api(s,"enterprise/action",{houseId:company,...data},session,status);
 const view=session=>api(s,"enterprise/overview?houseId="+company,undefined,session);
 const bobJoin=(await run(b,{action:"board-post",board:"public",body:"bob join",status:"join",requestId:"v23_bob_join"})).enterpriseResult.seq;
 await run(a,{action:"board-approve",board:"public",seq:bobJoin,requestId:"v23_bob_approve"});
 for(let i=0;i<3;i++)await run(a,{action:"hire",requestId:"v23_hire_"+i});
 assert.equal((await view(a)).employees.length,4);
 const carolJoin=(await run(c,{action:"board-post",board:"public",body:"carol join",status:"join",requestId:"v23_carol_join"})).enterpriseResult.seq;
 const bobLeave=(await run(b,{action:"board-post",board:"member",body:"bob leave",status:"leave",requestId:"v23_bob_leave"})).enterpriseResult.seq;
 const jobs=parseLegacyJobs(decodeLegacyText(readFileSync(new URL("../../dat_dir/job.cgi",import.meta.url))));
 const job=jobs.find(j=>j.salary>0&&jobs.filter(k=>k.originalName===j.originalName).length===1);assert.ok(job);
 const scores=[100,200,300,400];
 const income=scores.reduce((sum,score)=>sum+Math.trunc((job.salary*10+score*10)/4),0);
 dbRun(dir,d=>{d.exec("UPDATE characters SET money=2000000,bank=1000000");
  for(let i=0;i<4;i++){const row=d.prepare("SELECT data_json FROM enterprise_employees WHERE owner_user_id=1 AND kind='corporation' AND slot=?").get(i);assert.ok(row);d.prepare("UPDATE enterprise_employees SET data_json=? WHERE owner_user_id=1 AND kind='corporation' AND slot=?").run(JSON.stringify({...JSON.parse(row.data_json),job:job.originalName,score:scores[i]}),i);}
 });
 for(const session of [a,b,c])await api(s,"state",undefined,session);
 const before=dump(dir);assert.deepEqual(before.bank_tax_state.map(x=>x.assessment_base),[3000000,3000000,3000000]);assert.equal(before.enterprise_income_days.length,0);
 await s.stop();s=undefined;s=await launch(dir,monday,"multi");
 const approve={action:"board-approve",board:"public",seq:carolJoin,requestId:"v23_carol_approve"};
 dbRun(dir,d=>d.exec("CREATE TRIGGER v23_receipt_fault BEFORE INSERT ON enterprise_receipts BEGIN SELECT RAISE(ABORT,'v23 receipt fault'); END;"));
 assert.match((await run(a,approve,400)).error,/v23 receipt fault/);
 dbRun(dir,d=>d.exec("DROP TRIGGER v23_receipt_fault"));assert.deepEqual(dump(dir),before);
 await run(a,approve);
 const paid=dump(dir);assert.equal(getBank(paid,1),975000+income);assert.equal(getBank(paid,2),1000000+income);assert.equal(getBank(paid,3),1000000);
 verifyTax(paid,1);assert.equal(day(paid,2),"2026-11-29");assert.equal(day(paid,3),"2026-11-29");assert.equal(paid.enterprise_income_days.length,1);
 const mon=JSON.parse(paid.enterprise_income_days[0].result_json);assert.equal(mon.corporate,income);assert.deepEqual(mon.officers,[{userId:2,amount:income}]);
 const leave={action:"board-approve",board:"member",seq:bobLeave,requestId:"v23_bob_approve_leave"};
 await run(a,leave);assert.equal((await view(b)).board.member,null);assert.equal((await view(c)).canTrain,true);
 // Remove newly admitted Carol after Monday payout, then re-admit her before Tuesday.
 await run(a,{action:"board-dismiss",targetId:3,body:"temporary dismissal",requestId:"v23_carol_dismiss"});
 const shrunk=await view(a);assert.equal(shrunk.employeeLimit,3);assert.equal(shrunk.employees.length,4);
 const beforeDenied=dump(dir);await run(a,{action:"train",indices:[3],stat:"kokugo",amount:10,requestId:"v23_above_cap"},400);assert.deepEqual(dump(dir),beforeDenied);
 const again=(await run(c,{action:"board-post",board:"public",body:"carol again",status:"join",requestId:"v23_carol_again"})).enterpriseResult.seq;
 await run(a,{action:"board-approve",board:"public",seq:again,requestId:"v23_carol_again_approve"});
 assert.equal((await run(a,approve)).enterpriseResult.replayed,true);assert.equal((await run(a,leave)).enterpriseResult.replayed,true);
 await api(s,"state",undefined,b);await api(s,"state",undefined,c);
 const settled=dump(dir);verifyTax(settled,2);verifyTax(settled,3);
 // Frozen town_maker.cgi L190: int(bank*0.005), including passive payout already credited before Bob's access.
 assert.equal(getBank(settled,2),1000000+income+Math.trunc((1000000+income)*0.005)-30000);
 assert.equal(settled.bank_ledger.filter(x=>x.user_id===2&&x.action==='普通存款利息').at(-1).credit,Math.trunc((1000000+income)*0.005));assert.equal(getBank(settled,3),975000);
 assert.equal(settled.enterprise_income_days.length,1);
 await s.stop();s=undefined;s=await launch(dir,monday+86400000,"multi");
 await api(s,"state",undefined,a);
 const tue=dump(dir);assert.equal(tue.enterprise_income_days.length,2);
 const next=JSON.parse(tue.enterprise_income_days.find(x=>x.day==="2026-12-01").result_json);
 assert.equal(next.corporate,income);assert.deepEqual(next.officers,[{userId:3,amount:income}]);
 assert.equal(getBank(tue,2),getBank(settled,2));assert.equal(getBank(tue,3),getBank(settled,3)+income);
 await s.stop();s=undefined;s=await launch(dir,monday+86400000,"multi");
 await api(s,"state",undefined,a);assert.deepEqual(dump(dir),tue);
 assert.equal((await view(a)).employees.length,4);assert.equal((await view(a)).employeeLimit,6);
 assert.deepEqual(dbRun(dir,d=>d.prepare("PRAGMA foreign_key_check").all()),[]);
 console.log("V23_OFFICER_ORDER "+JSON.stringify({sourceJob:job.originalName,salary:job.salary,income,mondayOfficer:2,tuesdayOfficer:3,taxEach:30000,shrinkRetains:4,rollback:true,replayRestart:true,controlled:true,human:false}));
 }finally{if(s)await s.stop();rmSync(dir,{recursive:true,force:true});}
});
