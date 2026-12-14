import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync,readFileSync,mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const delay = ms => new Promise(done => setTimeout(done, ms));
async function start(mode, seed, existingDirectory = null, extraEnv = {}) {
  const directory = existingDirectory ?? mkdtempSync(join(tmpdir(), "town-web-"));
  if (seed) seed(directory);
  if(!existingDirectory)writeFileSync(join(directory,"v44-clock"),String(Date.UTC(2026,11,1,4)));
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync} from 'node:fs'; Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v44-clock','utf8')); Math.random=()=>0.5;"),"src/server.mjs"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", GAME_MODE: mode, DATA_DIR: directory, ...extraEnv, PORT: "0" }
  });
  let log = "", stdout = "";
  child.stdout.on("data", data => { stdout += data; log += data; });
  child.stderr.on("data", data => { log += data; });
  let url;
  let ready = false;
  for (let i = 0; i < 90; i++) {
    if (child.exitCode !== null) break;
    // 等子程序真正完成 OS bind 才連線，不把釋放後的空埠當成保留埠。
    url = stdout.match(/^TOWN Web \[(?:solo|multi)\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];
    if (!url) { await delay(100); continue; }
    try {
      const response = await fetch(url + "/api/state", { signal: AbortSignal.timeout(400) });
      if (response.ok) { ready = true; break; }
    } catch {}
    await delay(100);
  }
  if (!ready) {
    child.kill();
    throw new Error("無法啟動測試伺服器：" + log);
  }
  return {
    url, directory,
    async stop({preserveData=false}={}) {
      if (child.exitCode === null) {
        const exited = new Promise(done => child.once("exit", done));
        child.kill();
        await Promise.race([exited, delay(1500)]);
      }
      if(!preserveData) rmSync(directory, { force: true, recursive: true });
    }
  };
}
async function api(base, route, body, cookie) {
  const response = await fetch(base + "/api/" + route, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return {
    status: response.status, result: await response.json(),
    cookie: response.headers.get("set-cookie")?.split(";")[0]
  };
}

const defaultStats = () => Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(key => [key,20]));



import {storeTownMap} from "../src/town-storage.mjs";
import {decodeLegacyText,parseLegacyJobs} from "../src/engine.mjs";
import {parseFamilyRules} from "../src/social-family-source.mjs";
const t0=Date.UTC(2026,11,1,4),day=86400000;
const source=name=>decodeLegacyText(readFileSync(resolve(root,"../"+name)));
const jobs=parseLegacyJobs(source("dat_dir/job.cgi"));
const rules=parseFamilyRules(source("town_ini.cgi"),source("kekkon.cgi"),source("dat_dir/love.cgi"));
const clock=(srv,t)=>writeFileSync(join(srv.directory,"v44-clock"),String(t));
async function actors(srv){
 const out=[];for(const i of [1,2,3]){
  const a=await api(srv.url,"register",{username:"v44_actor_"+i,password:"v44-password-"+i});assert.equal(a.status,200);
  assert.equal((await api(srv.url,"character",{name:"每日居民"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);out.push(a);
 }return out;
}
function inspect(dir,sql,write=false){
 const db=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:!write});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return sql(db);}finally{db.close();}
}
test("V44 actual HTTP daily settlement: bank -> child -> enterprise, passive receiver, rollback and next day",async()=>{
 let srv=await start("multi"),dir=srv.directory;
 try{
  const [a,b,c]=await actors(srv),call=(who,path,data)=>api(srv.url,path,data,who.cookie);
  inspect(dir,d=>{storeTownMap(d,3,{tiles:Array(192).fill("空地")},"web-edited");d.prepare("UPDATE characters SET town_id=3,money=200000000,bank=1000000").run();},true);
  const home=await call(a,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"});assert.equal(home.status,200);
  const built=await call(a,"enterprise/build",{kind:"operation",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"v44_company_build"});assert.equal(built.status,200,JSON.stringify(built.result));const id=built.result.enterpriseResult.houseId;
  assert.equal((await call(b,"enterprise/action",{houseId:id,action:"open",requestId:"v44_company_open"})).status,200);
  const enterprise=(await call(a,"enterprise/overview?houseId="+id)).result.income.ownerTotal;
  const job=jobs.find(j=>j.originalName==="日払いバイト");assert.ok(job);assert.equal(job.salary,1000);
  inspect(dir,d=>{d.prepare("INSERT INTO family_children(a_id,b_id,naming_actor,data_json) VALUES(1,2,1,?)").run(JSON.stringify({name:"匯款子女",bornAt:Math.floor(t0/1000)-20*86400,independent:true,job:job.originalName,total:500}));},true);
  const snapshot=()=>inspect(dir,d=>Object.fromEntries(["bank_accounts","bank_ledger","bank_transfers","bank_tax_state","family_access_days","enterprise_access_days","enterprise_income_days"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]).concat([["wallet",d.prepare("SELECT user_id,bank,money FROM characters ORDER BY user_id").all()]])));
  const before=snapshot();assert.equal(before.wallet[0].bank,1000000);assert.equal(before.wallet[1].bank,1000000);
  clock(srv,t0+day);
  const remittance=Math.trunc((1000*21+500*10)/4);
  const transfer={recipientName:"每日居民2",amount:100,requestId:"v44_transfer_day_1"};
  inspect(dir,d=>d.exec("CREATE TRIGGER v44_fault BEFORE INSERT ON bank_ledger WHEN NEW.action='運營公司收入' BEGIN SELECT RAISE(ABORT,'v44 enterprise ledger fault'); END;"),true);
  try{
   const failure=await call(a,"bank/transfer",transfer);assert.equal(failure.status,400);assert.match(failure.result.error,/v44 enterprise ledger fault/);assert.deepEqual(snapshot(),before);
  }finally{inspect(dir,d=>d.exec("DROP TRIGGER v44_fault"),true);}
  const paid=await call(a,"bank/transfer",transfer);assert.equal(paid.status,200,JSON.stringify(paid.result));
  const after=snapshot(),rows=after.bank_ledger.slice(before.bank_ledger.length);
  assert.equal(after.wallet[0].bank,1000000+5000+remittance+enterprise-100);
  assert.equal(after.wallet[1].bank,1000000+5000+100);
  assert.equal(after.wallet[2].bank,1000000);
  const ar=rows.filter(x=>x.user_id===1);assert.deepEqual(ar.map(x=>x.action),["普通存款利息","子女匯款←匯款子女","運營公司收入","轉帳給：每日居民2"]);
  assert.equal(ar[1].credit,remittance);assert.equal(ar[2].credit,enterprise);
  assert.equal(after.family_access_days.find(x=>x.user_id===2).last_access_day,"2026-12-01");
  assert.equal(after.enterprise_access_days.find(x=>x.user_id===2).last_access_day,"2026-12-01");
  assert.equal(after.bank_accounts.find(x=>x.user_id===2).last_interest_day,"2026-12-02");
  assert.equal((await call(a,"bank/transfer",transfer)).result.transferResult.duplicate,true);assert.deepEqual(snapshot(),after);
  const active=await call(b,"state");assert.equal(active.status,200);assert.equal(active.result.character.bank,1005100+remittance);
  const settled=snapshot();assert.equal(settled.bank_ledger.filter(x=>x.user_id===2&&x.action==="子女匯款←匯款子女").length,1);
  assert.equal((await call(b,"state")).result.character.bank,active.result.character.bank);
  await srv.stop({preserveData:true});srv=await start("multi",null,dir);
  await call(a,"state");await call(b,"state");assert.deepEqual(snapshot(),settled);
  clock(srv,t0+2*day);const next=await call(a,"state");assert.equal(next.status,200);
  const expected=settled.wallet[0].bank+Math.floor(settled.wallet[0].bank*5/1000)+Math.trunc((1000*22+500*10)/4)+enterprise;
  assert.equal(next.result.character.bank,expected);
  const end=snapshot();assert.equal(end.enterprise_income_days.length,2);assert.equal(end.bank_ledger.filter(x=>x.user_id===1&&x.action==="子女匯款←匯款子女").length,2);assert.equal(end.wallet[1].bank,settled.wallet[1].bank);
  console.log("V44_DAILY "+JSON.stringify({actualHTTP:true,rollback:true,order:true,passive:true,replay:true,restart:true,nextDay:true,controlled:true,human:false}));
 }finally{await srv.stop();}
});
test("V44 real HTTP rank receipt preserves old snapshot and does not repeat cleanup at new clock",async()=>{
 let srv=await start("multi"),dir=srv.directory;
 try{
  const [a,b,c]=await actors(srv),call=(who,path,data)=>api(srv.url,path,data,who.cookie),family=(who,data)=>call(who,"family/action",data);
  inspect(dir,d=>d.prepare("UPDATE characters SET stats_json=?").run(JSON.stringify({...defaultStats(),love:200})),true);
  for(const [i,who] of [a,b,c].entries())assert.equal((await family(who,{action:"register",input:{comment:"排行"+i},requestId:"v44_profile_"+i})).status,200);
  const iv=await family(a,{action:"invite",kind:"lover",target:2,message:"交往",requestId:"v44_rank_invite"});assert.equal(iv.status,200);
  const accepted=await family(b,{action:"accept",inviteId:iv.result.familyResult.inviteId,message:"同意",requestId:"v44_rank_accept"});assert.equal(accepted.status,200);
  const rank={action:"rank-couples",requestId:"v44_rank_first"};
  const first=await family(a,rank);assert.equal(first.status,200);assert.equal(first.result.familyResult.couples.length,1);
  const read=()=>inspect(dir,d=>({relations:d.prepare("SELECT * FROM family_relations ORDER BY id").all(),receipts:d.prepare("SELECT * FROM family_receipts ORDER BY user_id,request_id").all()}));
  const before=read();clock(srv,t0+(rules.loverExpiryDays+1)*day);
  // Date.now also governs the seven-day real session lifetime. Renew through HTTP, not DB injection.
  for(const [i,who] of [a,b].entries()){
   const login=await api(srv.url,"login",{username:"v44_actor_"+(i+1),password:"v44-password-"+(i+1)});
   assert.equal(login.status,200,JSON.stringify(login.result));assert.ok(login.cookie);who.cookie=login.cookie;
  }
  assert.deepEqual(read(),before,"login must not perform ranking cleanup or create a family receipt");
  const current=await call(a,"family/overview");assert.equal(current.status,200,JSON.stringify(current.result));assert.equal(current.result.relations.length,1);
  const replay=await family(a,rank);assert.equal(replay.status,200);assert.deepEqual(replay.result.familyResult,{...first.result.familyResult,replayed:true});assert.deepEqual(read(),before);
  assert.equal((await family(a,{...rank,action:"rank-children"})).status,400);assert.deepEqual(read(),before);
  inspect(dir,d=>d.exec("CREATE TRIGGER v44_rank_fault BEFORE INSERT ON family_receipts BEGIN SELECT RAISE(ABORT,'v44 rank receipt fault'); END;"),true);
  try{const failed=await family(a,{...rank,requestId:"v44_rank_new"});assert.equal(failed.status,400);assert.match(failed.result.error,/v44 rank receipt fault/);assert.deepEqual(read(),before);}finally{inspect(dir,d=>d.exec("DROP TRIGGER v44_rank_fault"),true);}
  const cleaned=await family(a,{...rank,requestId:"v44_rank_new"});assert.equal(cleaned.status,200);assert.deepEqual(cleaned.result.familyResult.couples,[]);assert.equal(read().relations.length,0);
  const after=read();await srv.stop({preserveData:true});srv=await start("multi",null,dir);
  assert.deepEqual((await family(a,rank)).result.familyResult,{...first.result.familyResult,replayed:true});assert.deepEqual(read(),after);
  const finalOverview=await call(b,"family/overview");assert.equal(finalOverview.status,200,JSON.stringify(finalOverview.result));assert.deepEqual(finalOverview.result.relations,[]);
  console.log("V44_RANK "+JSON.stringify({actualHTTP:true,crossTime:true,rollback:true,oldSnapshot:true,restart:true,controlled:true,human:false}));
 }finally{await srv.stop();}
});
