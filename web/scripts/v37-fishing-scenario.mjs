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
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module';import {readFileSync} from 'node:fs';import {join} from 'node:path';Date.now=()=>1796107200000;Math.random=()=>0.5;crypto.randomInt=(...args)=>{const cb=typeof args.at(-1)==='function'?args.pop():null;const [min,max]=args.length===1?[0,args[0]]:args;if(!Number.isSafeInteger(min)||!Number.isSafeInteger(max)||max<=min)throw RangeError('bounds');let miss=false;try{miss=readFileSync(join(process.env.DATA_DIR,'v37-roll'),'utf8')==='miss';}catch{}const v=miss&&max-min===7?min+1:min;if(cb){queueMicrotask(()=>cb(null,v));return;}return v;};syncBuiltinESMExports();"),"src/server.mjs"], {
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


test("V37 true HTTP buy, miss and catch, cooldown, actor isolation, sale and restart",async()=>{
 let srv=await start("multi");const dir=srv.directory;
 try{
  const actors=[];
  for(const i of [1,2]){
   const r=await api(srv.url,"register",{username:"v37_fish_"+i,password:"v37-fishing-test-"+i});assert.equal(r.status,200);
   const made=await api(srv.url,"character",{name:"釣魚驗證"+i,gender:"other",stats:defaultStats()},r.cookie);assert.equal(made.status,200);
   actors.push({cookie:r.cookie,now:made.result.gameTimeMs});
  }
  const [a,b]=actors;
  const db=new DatabaseSync(join(dir,"multi.sqlite"));
  try{
   const {storeTownMap}=await import("../src/town-storage.mjs");
   const tiles=Array(192).fill("");tiles[0]="販売1";tiles[1]="釣り";storeTownMap(db,0,{tiles},"web-edited");
   db.prepare("UPDATE characters SET town_id=0").run();
  }finally{db.close();}
  const get=async cookie=>(await api(srv.url,"state",undefined,cookie)).result;
  const post=(route,data,cookie=a.cookie)=>api(srv.url,route,data,cookie);
  const rows=()=>{const d=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:true});try{assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(),[]);return {assets:d.prepare("SELECT user_id,money,bank FROM characters ORDER BY user_id").all(),...Object.fromEntries(["fishing_stock_day","fishing_bait_stock","fishing_cooldown","fishing_transactions","legacy_inventory_items","legacy_item_usage"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))};}finally{d.close();}};
  const initial=await get(a.cookie);const shrimp=initial.fishing.baitGoods.find(x=>x.name==="小エビ");assert.equal(shrimp.price,100);assert.equal(shrimp.stock,50);
  const buy={sku:shrimp.sku,requestId:"v37_bait_first"};const initialRows=rows();
  assert.equal((await api(srv.url,"fishing/bait/buy",buy)).status,401);
  const aBuy=await post("fishing/bait/buy",buy);assert.equal(aBuy.status,200);assert.equal(aBuy.result.character.money,initial.character.money-100);
  const line=aBuy.result.fishingResult.sourceLine;assert.equal((await post("fishing/bait/buy",buy)).result.fishingResult.replayed,true);
  const before=rows();
  assert.equal((await post("fishing/cast",{sourceLine:line,requestId:"v37_cross_actor"},b.cookie)).status,400);assert.deepEqual(rows(),before);
  const bBuy=await post("fishing/bait/buy",{...buy,requestId:"v37_bait_other"},b.cookie);assert.equal(bBuy.status,200);
  assert.equal(bBuy.result.fishing.baitGoods.find(x=>x.sku===shrimp.sku).stock,48);
  writeFileSync(join(dir,"v37-roll"),"miss");
  const miss=await post("fishing/cast",{sourceLine:bBuy.result.fishingResult.sourceLine,requestId:"v37_cast_miss"},b.cookie);assert.equal(miss.status,200);assert.equal(miss.result.fishingResult.caught,false);assert.equal(miss.result.fishing.baitOptions.length,0);
  writeFileSync(join(dir,"v37-roll"),"win");
  const cast={sourceLine:line,requestId:"v37_cast_win"};
  const beforeFault=rows(),fault=new DatabaseSync(join(dir,"multi.sqlite"));try{
   fault.exec("CREATE TRIGGER v37_fish_fault BEFORE INSERT ON legacy_inventory_items WHEN NEW.category='魚' BEGIN SELECT RAISE(ABORT,'v37 fault');END;");
   const failed=await post("fishing/cast",cast);assert.equal(failed.status,400);assert.match(failed.result.error,/v37 fault/);assert.deepEqual(rows(),beforeFault);
  }finally{fault.exec("DROP TRIGGER IF EXISTS v37_fish_fault");fault.close();}
  const won=await post("fishing/cast",cast);assert.equal(won.status,200);assert.equal(won.result.fishingResult.caught,true);assert.equal(won.result.fishingResult.catchName,"小魚");assert.equal(won.result.fishingResult.readyAt,a.now+100000);
  const fish=won.result.fishingResult.catchSourceLine;assert.ok(fish);
  const caught=rows();assert.equal((await post("fishing/cast",{sourceLine:fish,requestId:"v37_cooldown"})).status,400);assert.deepEqual(rows(),caught);
  assert.equal((await post("fishing/sell",{sourceLine:fish,requestId:"v37_other_fish"},b.cookie)).status,400);assert.deepEqual(rows(),caught);
  const sell={sourceLine:fish,requestId:"v37_sell_fish",price:999999};
  const sale=await post("fishing/sell",sell);assert.equal(sale.status,200);assert.equal(sale.result.fishingResult.paid,51);assert.equal(sale.result.character.money,initial.character.money-100+51);
  const sold=rows();assert.equal(sold.fishing_transactions.length,5);
  await srv.stop({preserveData:true});srv=await start("multi",null,dir);
  for(const [route,payload] of [["fishing/bait/buy",buy],["fishing/cast",cast],["fishing/sell",sell]]){const replay=await post(route,payload);assert.equal(replay.status,200);assert.equal(replay.result.fishingResult.replayed,true);}
  assert.deepEqual(rows(),sold);
  const other=await get(b.cookie);assert.equal(other.fishing.sellOptions.length,0);assert.equal(other.fishing.history.length,2);
  assert.equal(sold.assets[1].money,initialRows.assets[1].money-100);
  console.log("V37_DIFF "+Buffer.from(JSON.stringify({rows:sold,a:(await get(a.cookie)).fishing,b:other.fishing}),"utf8").toString("base64"));
 }finally{await srv.stop();}
});
