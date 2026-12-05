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





const original=readFileSync(resolve(root,"../event.pl"),"utf8");
assert.match(original,/if \(\$event_rand == 30\)\s*\{\s*\$my_rand = int\(rand\(5\)\)\+1;\s*&coupon_get\(\$my_rand\);/);
const t0=Date.UTC(2026,11,1,4),day=86400000;
function inspect(srv){
 const db=new DatabaseSync(join(srv.directory,"multi.sqlite"),{readOnly:true});try{
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 return {characters:db.prepare("SELECT user_id,last_event_day FROM characters ORDER BY user_id").all(),coupons:db.prepare("SELECT user_id,quantity FROM character_coupons ORDER BY user_id").all(),events:db.prepare("SELECT user_id,day,original_id,effects_json FROM character_events ORDER BY id").all()};
 }finally{db.close();}
}
const balance=(snap,id)=>snap.coupons.find(c=>c.user_id===id)?.quantity??0;
test("V115 natural coupon RNG: 8 legal accounts x 44 calendar days, original #30 award conservation, restart",{timeout:240000},async()=>{
 let srv=await start("multi"),dir=srv.directory;try{
 const actors=[];for(let i=1;i<=8;i++){
 const credentials={username:"v115_coupon_"+i,password:"v115-coupon-password-"+i};
 const reg=await api(srv.url,"register",credentials);assert.equal(reg.status,200,JSON.stringify(reg.result));assert.ok(reg.cookie);
 const c=await api(srv.url,"character",{name:"自然券居民"+i,gender:"other",stats:defaultStats()},reg.cookie);assert.equal(c.status,200,JSON.stringify(c.result));assert.equal(c.result.couponBalance,0);
 actors.push({credentials,cookie:reg.cookie,loginDay:0});
 }
 let previous=inspect(srv);assert.equal(previous.characters.length,8);assert.deepEqual(previous.coupons,[]);assert.deepEqual(previous.events,[]);
 const hits=[],otherAwards=[];let samples=0,expiredSessions=0,receivedTransfers=0;
 for(let d=1;d<=44;d++){
 writeFileSync(join(dir,"v57-clock"),String(t0+d*day));const expectedDay=new Date(t0+d*day).toISOString().slice(0,10);
 for(const [i,a] of actors.entries()){
 const id=i+1, before=inspect(srv);
 let state;
 if(d===a.loginDay+7){
  const expired=await api(srv.url,"state",undefined,a.cookie);
  assert.equal(expired.status,200);assert.equal(expired.result.user,null);assert.equal(expired.result.character,null);assert.deepEqual(inspect(srv),before);
  state=await api(srv.url,"login",a.credentials);assert.equal(state.status,200,JSON.stringify(state.result));assert.ok(state.cookie);assert.notEqual(state.cookie,a.cookie);
  a.cookie=state.cookie;a.loginDay=d;expiredSessions++;
 }else state=await api(srv.url,"state",undefined,a.cookie);
 assert.equal(state.status,200,JSON.stringify(state.result));assert.equal(state.result.user?.username,a.credentials.username);assert.ok(state.result.character);
 const after=inspect(srv);
 assert.equal(after.characters.find(c=>c.user_id===id).last_event_day,expectedDay);
 assert.deepEqual(after.characters.filter(c=>c.user_id!==id),before.characters.filter(c=>c.user_id!==id));
 assert.deepEqual(after.events.slice(0,before.events.length),before.events);
 const appended=after.events.slice(before.events.length),events=appended.filter(e=>e.user_id===id),received=appended.filter(e=>e.user_id!==id);
 const diag=JSON.stringify({day:expectedDay,actor:id,appended});
 assert.ok(events.length<=1,diag);assert.ok(received.length<=1,diag);assert.ok(appended.every(e=>e.day===expectedDay),diag);
 if(received.length){
  assert.equal(events.length,1,diag);
  const actor=events[0],recipient=received[0],aEffect=JSON.parse(actor.effects_json),rEffect=JSON.parse(recipient.effects_json);
  assert.ok([28,36,37].includes(actor.original_id),diag);assert.equal(recipient.original_id,actor.original_id,diag);
  assert.ok(before.characters.some(c=>c.user_id===recipient.user_id),diag);
  assert.equal(aEffect.transfer.status,"transferred",diag);assert.equal(rEffect.transfer.status,"received",diag);
  assert.equal(rEffect.transfer.kind,aEffect.transfer.kind,diag);assert.equal(rEffect.transfer.amount,aEffect.transfer.amount,diag);
  assert.equal(rEffect.bank,-aEffect.transfer.money,diag);assert.equal(Object.hasOwn(rEffect,"coupons"),false,diag);
  receivedTransfers++;console.log("V117_RECIPROCAL_TRANSFER "+diag);
 }else if(events.length){assert.notEqual(JSON.parse(events[0].effects_json).transfer?.status,"transferred",diag);}
 
 let award=0;for(const e of events){const effects=JSON.parse(e.effects_json);if(e.original_id===30){assert.ok(Number.isInteger(effects.coupons)&&effects.coupons>=1&&effects.coupons<=5);hits.push({day:expectedDay,user:id,award:effects.coupons});console.log("V115_COUPON_HIT "+JSON.stringify(hits.at(-1)));}
 if(Object.hasOwn(effects,"coupons")){assert.ok([30,35].includes(e.original_id));assert.ok(Number.isInteger(effects.coupons)&&effects.coupons>=1&&effects.coupons<=(e.original_id===30?5:15));award+=effects.coupons;if(e.original_id!==30)otherAwards.push({day:expectedDay,user:id,award:effects.coupons,originalId:e.original_id});}}
 assert.equal(balance(after,id),balance(before,id)+award);assert.equal(state.result.couponBalance,balance(after,id));for(const c of before.characters.filter(c=>c.user_id!==id))assert.equal(balance(after,c.user_id),balance(before,c.user_id));
 const repeat=await api(srv.url,"state",undefined,a.cookie);assert.equal(repeat.status,200);assert.equal(repeat.result.user?.username,a.credentials.username);assert.equal(repeat.result.couponBalance,balance(after,id));assert.deepEqual(inspect(srv),after);samples++;
 }
 previous=inspect(srv);
 if(d===22){await srv.stop({preserveData:true});srv=await start("multi",null,dir);for(const a of actors){const login=await api(srv.url,"login",a.credentials);assert.equal(login.status,200,JSON.stringify(login.result));a.cookie=login.cookie;assert.ok(a.cookie);assert.equal(login.result.user?.username,a.credentials.username);a.loginDay=d;}assert.deepEqual(inspect(srv),previous);}
 }
 const final=inspect(srv);assert.equal(samples,352);assert.equal(expiredSessions,48);
 const total=final.coupons.reduce((a,c)=>a+c.quantity,0), awards=[...hits,...otherAwards].reduce((a,c)=>a+c.award,0);
 assert.equal(total,awards);console.log("V115_NATURAL_COUPON "+JSON.stringify({samples,actors:8,days:44,expiredSessions,receivedTransfers,hit30:hits.length,hits,otherAwards,total,actualHTTP:true,realRng:true,controlledClock:true,noCouponInjection:true,noInventoryInjection:true,worldReselection:false,restart:true,human:false,probabilityProof:false,original30Status:hits.length?"observed":"pending-no-hit"}));
 }finally{await srv.stop();}
});
