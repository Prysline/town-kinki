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
  const child = spawn(process.execPath, ["src/server.mjs"], {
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

// V82: real HTTP against an isolated production server. Controlled SQLite
// sickness/expiry and fault triggers, not human play or a natural 30-day wait.
test("V82 healthcare production HTTP: owner coverage, fault rollback, same ID replay, restart and expiry",{timeout:120000},async()=>{
  let srv=await start("multi");
  const directory=srv.directory;
  const query=(fn,write=false)=>{const db=new DatabaseSync(join(directory,"multi.sqlite"),{readOnly:!write});try{db.exec("PRAGMA busy_timeout=5000");return fn(db);}finally{db.close();}};
  const ledger=()=>query(db=>({
    characters:db.prepare("SELECT user_id,name,money,bank,health_index FROM characters ORDER BY user_id").all().map(r=>({...r})),
    coverage:db.prepare("SELECT * FROM inventory_items ORDER BY user_id,item_key").all().map(r=>({...r})),
    purchases:db.prepare("SELECT * FROM inventory_purchases ORDER BY id").all().map(r=>({...r}))
  }));
  const users=[{username:"v82healthalice",password:"v82-health-alice-secret",name:"醫療甲"},{username:"v82healthbob",password:"v82-health-bob-secret",name:"醫療乙"}];
  const request={quantity:1,requestId:"v82_health_insurance_01"};
  const call=(route,data,cookie)=>api(srv.url,route,data,cookie);
  const balances=()=>ledger().characters.map(r=>[r.money,r.bank,r.health_index]);
  try{
    for(const u of users){
      const reg=await call("register",{username:u.username,password:u.password});assert.equal(reg.status,200);assert.ok(reg.cookie);u.cookie=reg.cookie;
      const c=await call("character",{name:u.name,gender:"other",stats:defaultStats()},u.cookie);assert.equal(c.status,200);
      assert.equal(c.result.hospital.price,10000);
    }
    assert.deepEqual(balances(),[[100000,0,50],[100000,0,50]]);
    const startLedger=ledger();
    assert.equal((await call("inventory/insurance/buy",request)).status,401);
    assert.equal((await call("hospital/treat",{})).status,401);
    assert.deepEqual(ledger(),startLedger);
    query(db=>db.exec("CREATE TRIGGER v82_buy_fault BEFORE INSERT ON inventory_purchases BEGIN SELECT RAISE(ABORT,'v82 purchase fault'); END"),true);
    const failed=await call("inventory/insurance/buy",request,users[0].cookie);
    assert.equal(failed.status,400);assert.match(failed.result.error,/v82 purchase fault/);
    assert.deepEqual(ledger(),startLedger,"receipt failure must roll back debit and coverage");
    query(db=>db.exec("DROP TRIGGER v82_buy_fault"),true);
    const paid=await call("inventory/insurance/buy",request,users[0].cookie);
    assert.equal(paid.status,200);assert.equal(paid.result.insuranceResult.paid,10000);
    assert.equal(paid.result.insuranceResult.replayed,false);
    assert.equal(paid.result.insurance.durationDays,30);
    assert.equal(paid.result.insurance.remainingDays,30);
    assert.deepEqual(balances(),[[90000,0,50],[100000,0,50]]);
    const purchased=ledger();
    assert.equal(purchased.purchases.length,1);assert.equal(purchased.coverage.length,1);
    assert.equal(purchased.purchases[0].active_until-purchased.purchases[0].created_at,30*86400000);
    assert.equal(purchased.coverage[0].active_until,purchased.purchases[0].active_until);
    // Explicit replay, not a simulated lost response.
    const replay=await call("inventory/insurance/buy",request,users[0].cookie);
    assert.equal(replay.status,200);assert.equal(replay.result.insuranceResult.replayed,true);
    assert.equal((await call("inventory/insurance/buy",{...request,quantity:2},users[0].cookie)).status,400);
    assert.deepEqual(ledger(),purchased);
    query(db=>{assert.equal(db.prepare("UPDATE characters SET health_index=-71").run().changes,2);},true);
    const beforeTreat=ledger();
    const a=await call("state",undefined,users[0].cookie),b=await call("state",undefined,users[1].cookie);
    assert.equal(a.result.hospital.price,Math.floor(64000/3));assert.equal(b.result.hospital.price,64000);
    assert.equal(b.result.insurance.active,false);assert.deepEqual(ledger(),beforeTreat);
    query(db=>db.exec("CREATE TRIGGER v82_treat_fault BEFORE UPDATE OF health_index ON characters WHEN OLD.health_index=-71 AND NEW.health_index=50 BEGIN SELECT RAISE(ABORT,'v82 hospital fault'); END"),true);
    const bad=await call("hospital/treat",{},users[0].cookie);
    assert.equal(bad.status,409);assert.deepEqual(ledger(),beforeTreat,"production mutation must roll back on save fault");
    query(db=>db.exec("DROP TRIGGER v82_treat_fault"),true);
    const cured=await call("hospital/treat",{insured:false,discount:0},users[0].cookie);
    assert.equal(cured.status,200);assert.deepEqual(cured.result.hospitalResult,{paid:Math.floor(64000/3),previousDisease:"腦瘤"});
    assert.deepEqual(balances(),[[68667,0,50],[100000,0,-71]]);
    const outsider=await call("hospital/treat",{insured:true,hasInsurance:true,userId:1,discount:99},users[1].cookie);
    assert.equal(outsider.status,200);assert.equal(outsider.result.hospitalResult.paid,64000);
    assert.deepEqual(balances(),[[68667,0,50],[36000,0,50]]);
    const beforeRestart=ledger();
    await srv.stop({preserveData:true});srv=null;
    srv=await start("multi",null,directory);
    for(const u of users){
      const log=await call("login",{username:u.username,password:u.password});assert.equal(log.status,200);assert.ok(log.cookie);u.cookie=log.cookie;
    }
    assert.deepEqual(ledger(),beforeRestart);
    const retry=await call("inventory/insurance/buy",request,users[0].cookie);
    assert.equal(retry.status,200);assert.equal(retry.result.insuranceResult.replayed,true);assert.deepEqual(ledger(),beforeRestart);
    const separate=await call("inventory/insurance/buy",request,users[1].cookie);
    assert.equal(separate.status,200);assert.equal(separate.result.insuranceResult.replayed,false);
    assert.equal(ledger().purchases.length,2);assert.equal(ledger().coverage.length,2);
    assert.deepEqual(balances(),[[68667,0,50],[26000,0,50]]);
    query(db=>{assert.equal(db.prepare("UPDATE inventory_items SET active_until=1 WHERE user_id=?").run(purchased.coverage[0].user_id).changes,1);},true);
    const expired=await call("state",undefined,users[0].cookie);
    assert.equal(expired.result.insurance.active,false);assert.equal(expired.result.hospital.price,10000);
    const ordinary=await call("hospital/treat",{insured:true},users[0].cookie);
    assert.equal(ordinary.status,200);assert.equal(ordinary.result.hospitalResult.paid,10000);
    assert.equal((await call("state",undefined,users[1].cookie)).result.insurance.active,true);
    assert.deepEqual(balances(),[[58667,0,50],[26000,0,50]]);
    console.log("V82_HEALTHCARE "+JSON.stringify({actualHTTP:true,sqlite:true,controlledHealthAndExpiry:true,controlledFault:true,initialAssetsInjected:false,purchaseFaultStatus:failed.status,treatFaultStatus:bad.status,insurancePaid:10000,insuredTreatment:21333,uninsuredTreatment:64000,expiredTreatment:10000,ownerIsolation:true,replay:true,restart:true,finalBalances:balances(),chrome:false,human:false}));
  }finally{await srv?.stop();rmSync(directory,{force:true,recursive:true});}
});
