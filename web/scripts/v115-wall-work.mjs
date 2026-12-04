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
  const realTime=extraEnv.V57_REAL_TIME==="1";
  if(!existingDirectory&&!realTime)writeFileSync(join(directory,"v57-clock"),String(Date.UTC(2026,11,1,4)));
  const args=realTime?["src/server.mjs"]:["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync} from 'node:fs';Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v57-clock','utf8'));"),"src/server.mjs"];
  // No RNG patch, seed, stub or mock in either execution mode.
  const child = spawn(process.execPath,args,{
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





const source=readFileSync(resolve(root,"../dat_dir/job.cgi"),"utf8").split(/\r?\n/)[1].split("<>");
assert.deepEqual([source[1],source[18],source[19],source[25],source[26]],["日払いバイト","1000","1","10","10"]);
const original=readFileSync(resolve(root,"../basic.cgi"),"utf8");
assert.ok(original.includes("sub do_work"));
const day=ms=>new Date(ms+8*3600000).toISOString().slice(0,10);
function snap(srv){const db=new DatabaseSync(join(srv.directory,"multi.sqlite"),{readOnly:true});try{
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 return {characters:db.prepare("SELECT user_id,money,bank,job_id,work_count,job_work_count,job_experience,last_work_at,salary_payment FROM characters ORDER BY user_id").all(),ledger:db.prepare("SELECT * FROM bank_ledger ORDER BY id").all(),events:db.prepare("SELECT * FROM character_events ORDER BY id").all()};
}finally{db.close();}}
test("V115 legal multi work over real 5-minute wall clock with salary routing and process restart",{timeout:430000},async()=>{
 let srv=await start("multi",null,null,{V57_REAL_TIME:"1"}),dir=srv.directory;try{
 const started=Date.now();const today=day(started);
 assert.equal(day(started+420000),today,"setup boundary: insufficient remaining calendar day for isolated work cooldown");
 const actors=[];for(let i=1;i<=2;i++){
 const credentials={username:"v115_work_"+i,password:"v115-work-password-"+i};
 const r=await api(srv.url,"register",credentials);assert.equal(r.status,200,JSON.stringify(r.result));assert.ok(r.cookie);
 const c=await api(srv.url,"character",{name:"真鐘工作居民"+i,gender:"other",stats:defaultStats()},r.cookie);assert.equal(c.status,200,JSON.stringify(c.result));actors.push({credentials,cookie:r.cookie});
 }
 const call=(i,p,b)=>api(srv.url,p,b,actors[i].cookie);
 assert.equal((await call(1,"job/payment",{payment:"bank"})).status,200);
 let initial=snap(srv);assert.deepEqual(initial.characters.map(c=>[c.job_id,c.work_count,c.job_work_count,c.last_work_at,c.salary_payment]),[["legacy-2",0,0,0,"cash"],["legacy-2",0,0,0,"bank"]]);
 assert.deepEqual(initial.events,[]);
 function verifyWork(before,after,i,response){
 const old=before.characters[i],now=after.characters[i],result=response.result.result;
 assert.equal(response.status,200,JSON.stringify(response.result));assert.equal(result.payment,i===0?"cash":"bank");assert.equal(result.payEvery,1);assert.equal(result.pending,0);
 assert.equal(now.work_count,old.work_count+1);assert.equal(now.job_work_count,old.job_work_count+1);assert.equal(now.job_experience,old.job_experience+result.experienceGain);
 const expected=Math.trunc(Number(source[18])*(1+result.jobLevel/100*Number(source[30])));assert.equal(result.paid,expected);assert.equal(result.bonus,0);assert.equal(now.money,old.money+(i===0?result.paid:0));assert.equal(now.bank,old.bank+(i===1?result.paid:0));assert.deepEqual(after.characters[1-i],before.characters[1-i]);
 const rows=after.ledger.slice(before.ledger.length);if(i===0)assert.deepEqual(rows,[]);else{assert.equal(rows.length,1);assert.deepEqual([rows[0].user_id,rows[0].action,rows[0].debit,rows[0].credit,rows[0].balance],[now.user_id,"工作薪資",0,result.paid,now.bank]);}
 assert.deepEqual(after.events,before.events);return now.last_work_at;
 }
 const first=[];for(const i of [0,1]){const before=snap(srv);const r=await call(i,"work",{});first.push(verifyWork(before,snap(srv),i,r));}
 const afterFirst=snap(srv);for(const i of [0,1]){const r=await call(i,"work",{});assert.equal(r.status,400,JSON.stringify(r.result));assert.match(JSON.stringify(r.result),/等待/);}
 assert.deepEqual(snap(srv),afterFirst);
 const fast=await call(1,"solo/time/advance",{preset:"5m"});assert.equal(fast.status,403);assert.deepEqual(snap(srv),afterFirst);
 await srv.stop({preserveData:true});srv=await start("multi",null,dir,{V57_REAL_TIME:"1"});
 for(const a of actors){const login=await api(srv.url,"login",a.credentials);assert.equal(login.status,200,JSON.stringify(login.result));assert.ok(login.cookie);a.cookie=login.cookie;}
 assert.deepEqual(snap(srv),afterFirst);const postRestart=Date.now();
 for(const i of [0,1]){const rejected=await call(i,"work",{});assert.equal(rejected.status,400,JSON.stringify(rejected.result));assert.match(JSON.stringify(rejected.result),/等待/);}assert.deepEqual(snap(srv),afterFirst);
 const deadline=Math.max(...first)+300000;console.log("V115_WALL_WORK_WAIT "+JSON.stringify({first,deadline,postRestart,realWall:true,human:false}));
 await delay(Math.max(0,deadline-Date.now())+150);
 assert.equal(day(Date.now()),today,"real day boundary crossed; cannot attribute unchanged day settlement");
 const second=[];for(const i of [0,1]){const before=snap(srv);const r=await call(i,"work",{});second.push(verifyWork(before,snap(srv),i,r));assert.ok(second[i]-first[i]>=300000);}
 const final=snap(srv);assert.deepEqual(final.characters.map(c=>c.work_count),[2,2]);assert.equal(final.ledger.filter(x=>x.action==="工作薪資").length,2);
 for(const i of [0,1])assert.equal((await call(i,"work",{})).status,400);
 assert.deepEqual(snap(srv),final);
 console.log("V115_WALL_WORK "+JSON.stringify({first,second,elapsed:second.map((t,i)=>t-first[i]),wallMs:Date.now()-started,actors:2,works:[2,2],cashAndBank:true,processRestart:true,earlyRejectedBeforeAndAfterRestart:true,forbiddenFastForward:true,realWall:true,realRng:true,fixture:false,actualHTTP:true,human:false,limitedSingleDay:true}));
 }finally{await srv.stop();}
});
