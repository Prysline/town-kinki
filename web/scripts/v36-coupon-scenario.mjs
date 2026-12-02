import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync,readFileSync,mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { LEGACY_CHARACTER_FIELDS } from "../src/legacy-character.mjs";
import { initLegacyInventoryTables } from "../src/legacy-inventory.mjs";
import { settleDailyIllnessEvent } from "../src/events.mjs";
import { playStreetFight } from "../src/street-fight.mjs";
import { decodeLegacyText } from "../src/engine.mjs";
import { parseLegacyRetailCatalog, ensureRetailDay, buyRetailItem } from "../src/retail.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const delay = ms => new Promise(done => setTimeout(done, ms));
async function start(mode, seed, existingDirectory = null, extraEnv = {}) {
  const directory = existingDirectory ?? mkdtempSync(join(tmpdir(), "town-web-"));
  if (seed) seed(directory);
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("Date.now=()=>1796107200000;Math.random=()=>0.5;"),"src/server.mjs"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", GAME_MODE: mode, DATA_DIR: directory, GAME_TIMEZONE:"UTC", ...extraEnv, PORT: "0" }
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

test("V36 actual HTTP event-earned coupon, concurrent last point, response loss, reopen and exact rows",async()=>{
 let srv=await start("multi");const dir=srv.directory;
 try{
  const actors=[];
  for(const i of [1,2]){
   const r=await api(srv.url,"register",{username:"v36_coupon_"+i,password:"v36-coupon-test-"+i});assert.equal(r.status,200);
   const made=await api(srv.url,"character",{name:"券驗證"+i,gender:"other",stats:defaultStats()},r.cookie);assert.equal(made.status,200);
   actors.push({cookie:r.cookie,now:made.result.gameTimeMs,day:made.result.character.lastEventDay});
  }
  const [a,b]=actors;
  const db=new DatabaseSync(join(dir,"multi.sqlite"));
  try{
   const {storeTownMap}=await import("../src/town-storage.mjs");
   db.exec("PRAGMA foreign_keys=ON");
   const tiles=Array(192).fill("");tiles[0]="クーポン";
   storeTownMap(db,0,{tiles},"web-edited");
   db.prepare("UPDATE characters SET town_id=0,last_event_day='2000-01-01' WHERE user_id=1").run();
   const rolls=[0,29.5/44,0.2];const result=settleDailyIllnessEvent(db,1,a.day,a.now,()=>rolls.shift(),"multi");
   assert.equal(result.originalId,30);assert.equal(rolls.length,0);
   assert.equal(db.prepare("SELECT quantity FROM character_coupons WHERE user_id=1").get().quantity,2);
  }finally{db.close();}
  const get=async cookie=>(await api(srv.url,"state",undefined,cookie)).result;
  const rowState=()=>{const d=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:true});try{assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(),[]);return Object.fromEntries(["character_coupons","character_events","legacy_inventory_items","coupon_redemptions"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));}finally{d.close();}};
  const payload={sourceIndex:0,originalName:"福引券",requestId:"v36_coupon_once"};
  const before=rowState();assert.equal((await get(a.cookie)).couponBalance,2);
  assert.equal((await api(srv.url,"coupon/redeem",payload)).status,401);
  assert.equal((await api(srv.url,"coupon/redeem",{...payload,userId:1},b.cookie)).status,400);
  assert.equal((await api(srv.url,"coupon/redeem",{...payload,originalName:"偽造"},a.cookie)).status,400);
  assert.deepEqual(rowState(),before);
  const post=()=>fetch(srv.url+"/api/coupon/redeem",{method:"POST",headers:{"Content-Type":"application/json",Cookie:a.cookie},body:JSON.stringify(payload)});
  const responses=await Promise.all([post(),post()]);assert.deepEqual(responses.map(x=>x.status),[200,200]);await Promise.all(responses.map(x=>x.body.cancel()));
  const once=rowState();assert.equal(once.character_coupons[0].quantity,1);assert.equal(once.coupon_redemptions.length,1);assert.equal(once.legacy_inventory_items.length,1);
  await srv.stop({preserveData:true});srv=await start("multi",null,dir);
  const replay=await api(srv.url,"coupon/redeem",payload,a.cookie);assert.equal(replay.status,200);assert.equal(replay.result.couponResult.replayed,true);assert.deepEqual(rowState(),once);
  const fault=new DatabaseSync(join(dir,"multi.sqlite"));try{
   fault.exec("CREATE TRIGGER v36_coupon_fault BEFORE INSERT ON coupon_redemptions BEGIN SELECT RAISE(ABORT,'v36 fault');END;");
   const failed=await api(srv.url,"coupon/redeem",{...payload,requestId:"v36_coupon_fault"},a.cookie);
   assert.equal(failed.status,400);assert.match(failed.result.error,/v36 fault/);assert.deepEqual(rowState(),once);
  }finally{fault.exec("DROP TRIGGER IF EXISTS v36_coupon_fault");fault.close();}
  const results=await Promise.all(["v36_coupon_last_a","v36_coupon_last_b"].map(requestId=>api(srv.url,"coupon/redeem",{...payload,requestId},a.cookie)));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
  const final=await get(a.cookie),other=await get(b.cookie),rows=rowState();
  assert.equal(final.couponBalance,0);assert.equal(final.couponRedemptions.length,2);assert.equal(other.couponBalance,0);assert.equal(other.couponRedemptions.length,0);
  assert.equal(rows.legacy_inventory_items.length,2);
  const {parseLegacyCouponCatalog}=await import("../src/coupon-catalog.mjs");
  const catalog=parseLegacyCouponCatalog(decodeLegacyText(readFileSync(join(root,"..","dat_dir","coupon.cgi"))));
  for(const item of rows.legacy_inventory_items){const raw=JSON.parse(item.raw_fields_json);assert.deepEqual(raw,catalog[0].rawFields.map((v,i)=>i===30?String(Math.floor(a.now/1000)):v));}
  // Concurrent winner request ID is not deterministic; retain both committed rows and compare everything else.
  const normalized={...rows,coupon_redemptions:rows.coupon_redemptions.map(({request_id,...row})=>row)};
  console.log("V36_DIFF "+Buffer.from(JSON.stringify({rows:normalized,actor:final.couponRedemptions,other:other.couponRedemptions}),"utf8").toString("base64"));
 }finally{await srv.stop();}
});
