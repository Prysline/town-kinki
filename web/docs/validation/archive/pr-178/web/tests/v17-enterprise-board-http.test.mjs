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
const tables=["characters","enterprise_buildings","enterprise_employees","enterprise_officers","enterprise_board_state","enterprise_board_posts","enterprise_receipts","enterprise_access_days","enterprise_income_days","bank_ledger","bank_tax_state"];
const dump=dir=>dbRun(dir,db=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
test("V17 actual HTTP company board public/member privacy, join/leave, authority, fault rollback, receipt conflict and restart",{timeout:90000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"v17-company-board-"));let s;const a={},b={},c={};
 try{
 s=await launch(dir,sunday,"multi");
 for(const [name,session] of [["v17alice",a],["v17bob",b],["v17carol",c]]){await api(s,"register",{username:name,password:"V17-test-password"},session);await api(s,"character",{name,gender:"other",stats},session);}
 dbRun(dir,d=>{storeTownMap(d,3,{tiles:Array(192).fill("空地")},"web-edited");d.prepare("UPDATE characters SET town_id=3,money=200000000,bank=0,stats_json=?").run(JSON.stringify(Object.fromEntries(Object.keys(stats).map(k=>[k,10000]))));});
 await api(s,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},a);
 const houseId=(await api(s,"enterprise/build",{kind:"corporation",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"v17_company_build"},a)).enterpriseResult.houseId;
 const view=session=>api(s,"enterprise/overview?houseId="+houseId,undefined,session);
 const run=(session,data,status=200)=>api(s,"enterprise/action",{houseId,...data},session,status);
 assert.equal((await view(c)).board.member,null);
 let before=dump(dir);
 await run(c,{action:"board-post",board:"member",body:"unauthorized",requestId:"v17_denied_member"},400);assert.deepEqual(dump(dir),before);
 const join={action:"board-post",board:"public",body:"v17 join",status:"join",requestId:"v17_join_bob"};
 const seq=(await run(b,join)).enterpriseResult.seq;
 assert.equal((await run(b,join)).enterpriseResult.replayed,true);
 before=dump(dir);await run(b,{...join,body:"changed"},400);assert.deepEqual(dump(dir),before);
 const approve={action:"board-approve",board:"public",seq,requestId:"v17_approve_bob"};
 await run(c,{...approve,userId:1},400);assert.deepEqual(dump(dir),before);
 dbRun(dir,d=>d.exec("CREATE TRIGGER v17_receipt_fault BEFORE INSERT ON enterprise_receipts BEGIN SELECT RAISE(ABORT,'v17 receipt fault'); END;"));
 assert.match((await run(a,approve,400)).error,/v17 receipt fault/);
 dbRun(dir,d=>d.exec("DROP TRIGGER v17_receipt_fault"));assert.deepEqual(dump(dir),before);
 assert.equal((await run(a,approve)).enterpriseResult.officerId,2);
 assert.equal((await view(b)).employeeLimit,6);assert.equal((await view(b)).canTrain,true);
 const message="<img src=x onerror=alert(1)> member only";
 const post={action:"board-post",board:"member",body:message,requestId:"v17_member_message"};
 await run(b,post);assert.equal((await view(a)).board.member[0].body,message);assert.equal((await view(c)).board.member,null);
 await s.stop();s=undefined;s=await launch(dir,sunday,"multi");
 assert.equal((await view(b)).board.member[0].body,message);
 assert.equal((await run(b,post)).enterpriseResult.replayed,true);
 const leave={action:"board-post",board:"member",body:"v17 leave",status:"leave",requestId:"v17_leave_bob"};
 const leaveSeq=(await run(b,leave)).enterpriseResult.seq;
 const leaveApprove={action:"board-approve",board:"member",seq:leaveSeq,requestId:"v17_approve_leave"};
 await run(a,leaveApprove);
 const left=await view(b);assert.equal(left.board.member,null);assert.equal(left.canTrain,false);assert.equal(left.employeeLimit,3);
 before=dump(dir);await run(b,{action:"board-delete",board:"public",seq,requestId:"v17_delete_denied"},400);assert.deepEqual(dump(dir),before);
 assert.equal((await run(a,leaveApprove)).enterpriseResult.replayed,true);
 assert.deepEqual(dbRun(dir,d=>d.prepare("PRAGMA foreign_key_check").all()),[]);
 console.log("V17_COMPANY_BOARD_HTTP "+JSON.stringify({join:true,leave:true,memberPrivacy:true,authority:true,receiptConflict:true,faultRollback:true,restartReplay:true,storedAsText:true,controlled:true,human:false}));
 }finally{if(s)await s.stop();rmSync(dir,{recursive:true,force:true});}
});
