import test from "node:test";
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {fileURLToPath} from "node:url";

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
async function api(s,path,body,status=200){
  const res=await fetch(s.url+"/api/"+path,{method:body===undefined?"GET":"POST",headers:body===undefined?{}:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  const result=await res.json();
  assert.equal(res.status,status,path+": "+JSON.stringify(result).slice(0,500));
  return result;
}

function query(dir,sql,mode="solo"){
  const db=new DatabaseSync(join(dir,mode+".sqlite"),{readOnly:true});
  try{return db.prepare(sql).all();}finally{db.close();}
}
function dump(dir){
  return Object.fromEntries(["characters","onsen_visits","bank_accounts","bank_ledger","bank_tax_state","bank_tax_assessments","character_events","dining_rotation","dining_stock"].map(t=>[t,query(dir,"SELECT * FROM "+t+" ORDER BY rowid")]));
}
function schema(dir,mode){
  const db=new DatabaseSync(join(dir,mode+".sqlite"),{readOnly:true});
  try{
    const objects=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name").all();
    const tables=objects.filter(x=>x.type==="table").map(t=>({name:t.name,columns:db.prepare("SELECT * FROM pragma_table_xinfo(?)").all(t.name),foreignKeys:db.prepare("SELECT * FROM pragma_foreign_key_list(?)").all(t.name),indexes:db.prepare("SELECT * FROM pragma_index_list(?)").all(t.name)}));
    for(const t of tables)for(const index of t.indexes)index.columns=db.prepare("SELECT * FROM pragma_index_xinfo(?)").all(index.name);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
    console.log("V02_SCHEMA_SUMMARY "+JSON.stringify({mode,tables:tables.length,indexes:objects.filter(x=>x.type==="index").length,triggers:objects.filter(x=>x.type==="trigger").length,views:objects.filter(x=>x.type==="view").length}));
    for(const o of objects)console.log("V02_SCHEMA_OBJECT "+JSON.stringify({mode,...o}));
    for(const t of tables)console.log("V02_SCHEMA_TABLE "+JSON.stringify({mode,...t}));
  }finally{db.close();}
}
async function newPlayer(s){
  await api(s,"character",{name:"V02驗證居民",gender:"other",stats});
  await api(s,"solo/map/starter",{});
  return await api(s,"bank",{action:"deposit",amount:10000});
}
const bath={bathKey:"futuu",requestId:"v02-bath-receipt-01"};
function cli(...args){return execFileSync(process.execPath,["scripts/solo-save.mjs",...args],{cwd,encoding:"utf8",timeout:30000});}

async function wealthySunday(s,dir){
  await newPlayer(s);
  const db=new DatabaseSync(join(dir,"solo.sqlite"));
  try{db.exec("UPDATE characters SET money=2000000,bank=1000000");}finally{db.close();}
  await api(s,"state");
  const before=dump(dir);
  assert.equal(before.bank_tax_state[0].assessment_base,3000000);
  assert.equal(before.bank_tax_state[0].snapshot_day,"2026-11-29");
  return before;
}

test("V03 同類風險：星期一首個現金訓練不得消除前次稅基",{timeout:60000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-v03-training-tax-"));let s;
  try{
    s=await launch(dir);const before=await wealthySunday(s,dir);
    await s.stop();s=undefined;s=await launch(dir,monday);
    // school-2: pinned dat_dir/school.cgi L2, 16000 cash, 16 brain energy.
    // No GET state first. The HTTP request is a valid cash lesson.
    const result=await api(s,"train",{key:"school-2",payment:"cash"});
    const after=dump(dir);
    console.log("V03_MONDAY_TRAIN "+JSON.stringify({before:before.bank_tax_state[0],after:after.bank_tax_state[0],tax:after.bank_tax_assessments,bank:result.character.bank,paid:result.trainingResult.paid,expectedTax:30000,expectedBank:975000}));
    assert.equal(result.trainingResult.paid,16000);
    assert.equal(after.bank_tax_assessments.length,1,"星期一現金訓練不得跳過每週稅務");
    assert.equal(after.bank_tax_assessments[0].assessment_base,3000000);
    assert.equal(after.bank_tax_assessments[0].paid,30000);
    assert.equal(result.character.bank,975000);
  }finally{if(s)await s.stop();rmSync(dir,{recursive:true,force:true});}
});


test("A13.38 星期一現金訓練：稅務寫入故障整筆回滾、成功後重啟及同日拒絕不重算",{timeout:60000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-a1338-training-tax-"));let s;
  const relevant=()=>Object.fromEntries(["characters","bank_accounts","bank_ledger","bank_tax_state","bank_tax_assessments"].map(t=>[t,query(dir,"SELECT * FROM "+t+" ORDER BY rowid")]));
  function sql(statement){const db=new DatabaseSync(join(dir,"solo.sqlite"));try{db.exec(statement);}finally{db.close();}}
  try{
    s=await launch(dir);await wealthySunday(s,dir);
    await s.stop();s=undefined;s=await launch(dir,monday);
    const before=relevant();
    sql("CREATE TRIGGER fail_training_tax BEFORE INSERT ON bank_tax_assessments BEGIN SELECT RAISE(ABORT,'training tax fault'); END");
    const failure=await api(s,"train",{key:"school-2",payment:"cash"},400);
    assert.match(failure.error,/training tax fault/);
    assert.deepEqual(relevant(),before,"訓練、利息、稅與前次稅基一起回滾");
    sql("DROP TRIGGER fail_training_tax");
    const result=await api(s,"train",{key:"school-2",payment:"cash"});
    assert.equal(result.trainingResult.paid,16000);
    assert.equal(result.character.money,1984000);
    assert.equal(result.character.bank,975000);
    const committed=relevant();
    assert.equal(committed.bank_tax_assessments.length,1);
    assert.equal(committed.bank_tax_assessments[0].assessment_base,3000000);
    assert.equal(committed.bank_tax_assessments[0].paid,30000);
    assert.equal(committed.bank_tax_state[0].assessment_base,2959000);
    assert.equal(committed.bank_tax_state[0].snapshot_day,"2026-11-30");
    const mondayLedger=committed.bank_ledger.filter(x=>x.created_at===monday);
    assert.deepEqual(mondayLedger.map(x=>[x.action,x.debit,x.credit,x.balance]),[
      ["普通存款利息",0,5000,1005000],["每週納稅",30000,0,975000]
    ]);
    await api(s,"train",{key:"school-2",payment:"cash"},400);
    assert.deepEqual(relevant(),committed);
    await s.stop();s=undefined;s=await launch(dir,monday);
    const after=await api(s,"state");
    assert.equal(after.character.bank,975000);
    assert.equal(after.character.money,1984000);
    assert.deepEqual(relevant(),committed,"重啟不重收稅、不重付學費");
  }finally{if(s)await s.stop();rmSync(dir,{recursive:true,force:true});}
});
