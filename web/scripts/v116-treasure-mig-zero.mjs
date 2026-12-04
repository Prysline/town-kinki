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
  if(!existingDirectory){writeFileSync(join(directory,"v56-clock"),String(Date.UTC(2026,11,1,4)));writeFileSync(join(directory,"v56-rolls"),"[]");}
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync,writeFileSync} from 'node:fs';import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module'; Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v56-clock','utf8')); const actual=crypto.randomInt; crypto.randomInt=function(...args){if(args.length===1&&(new Error().stack.includes('/road-travel.mjs')||new Error().stack.includes('/arcade-treasure.mjs'))){const path=process.env.DATA_DIR+'/v56-rolls',q=JSON.parse(readFileSync(path,'utf8')),entry=q.shift();if(!entry||entry[0]!==args[0])throw Error('V56 unexpected road RNG bound '+args[0]+' expected '+JSON.stringify(entry));writeFileSync(path,JSON.stringify(q));return entry[1];}return actual(...args);};syncBuiltinESMExports();"),"src/server.mjs"], {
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





import {decodeLegacyText} from "../src/engine.mjs";
import {parseOriginalTreasure} from "../src/arcade-treasure.mjs";
import {parseLegacyCouponCatalog} from "../src/coupon-catalog.mjs";
const original=p=>decodeLegacyText(readFileSync(resolve(root,"../"+p)));
const name="ミグ25",ini=original("town_ini.cgi");
assert.match(ini,/'ミグ25','0'/);
const source=parseOriginalTreasure(original("gamerand.cgi"),original("otakara.cgi"),original("dat_dir/otakara.cgi"),ini);
const pool=source.pools.gold,index=pool.findIndex(x=>x.name===name),bound=pool.length-1;
assert.ok(index>=0&&index<bound);
assert.equal(pool[index].durability,6);
const catalog=parseLegacyCouponCatalog(original("dat_dir/coupon.cgi"));
assert.equal(catalog.filter(x=>x.originalName===name).length,0);
assert.equal(catalog[8].originalName,"ポルシェ");
const rng=(srv,q)=>writeFileSync(join(srv.directory,"v56-rolls"),JSON.stringify(q));
const used=srv=>assert.deepEqual(JSON.parse(readFileSync(join(srv.directory,"v56-rolls"),"utf8")),[]);
function dbCall(srv,fn,readOnly=true){const db=new DatabaseSync(join(srv.directory,"solo.sqlite"),{readOnly});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return fn(db);}finally{db.close();}}
function snapshot(srv){return dbCall(srv,d=>({characters:d.prepare("SELECT town_id,money,stats_json FROM characters ORDER BY user_id").all(),trips:d.prepare("SELECT * FROM arcade_road_trips ORDER BY id").all(),usage:d.prepare("SELECT * FROM legacy_item_usage ORDER BY user_id,source_line").all(),items:d.prepare("SELECT * FROM legacy_inventory_items ORDER BY user_id,source_line").all(),rounds:d.prepare("SELECT * FROM arcade_treasure_rounds ORDER BY id").all(),coupons:d.prepare("SELECT * FROM character_coupons ORDER BY user_id").all(),redemptions:d.prepare("SELECT * FROM coupon_redemptions ORDER BY user_id,request_id").all()}));}
test("V116 paid original gold box MiG zero-second travel, reject fabricated coupon source, same-clock restart/replay",{timeout:90000},async()=>{
 let srv=await start("solo"),dir=srv.directory;try{
 const call=(p,b)=>api(srv.url,p,b);
 assert.equal((await call("character",{name:"金箱道路驗證",gender:"other",stats:defaultStats()})).status,200);
 for(const [column,symbol] of [[0,"ゲーセン"],[1,"クーポン"]])assert.equal((await call("map/tile",{row:0,column,symbol})).status,200);
 dbCall(srv,d=>d.prepare("UPDATE characters SET money=100000000,town_id=0").run(),false);
 const initial=snapshot(srv);assert.deepEqual(initial.items,[]);assert.deepEqual(initial.coupons,[]);
 for(const [sourceIndex,requestId] of [[8,"v116_wrong_mig"],[catalog.length,"v116_absent_mig"]]){
 const denied=await call("coupon/redeem",{sourceIndex,originalName:name,requestId});
 assert.equal(denied.status,400,JSON.stringify(denied.result));assert.match(JSON.stringify(denied.result),/原始兌換序號與商品名稱不一致/);assert.deepEqual(snapshot(srv),initial);
 }
 const reqBox={boxKey:"gold",requestId:"v116_gold_mig"};
 rng(srv,[[bound,index]]);const opened=await call("arcade/treasure/open",reqBox);assert.equal(opened.status,200,JSON.stringify(opened.result));used(srv);
 const prize=opened.result.treasureResult;assert.equal(prize.itemName,name);assert.equal(prize.price,2500000);assert.equal(prize.kind,"inventory");assert.equal(prize.replayed,false);
 const v=opened.result.roadTravel.choices.find(x=>x.sourceLine===prize.sourceLine);assert.ok(v);assert.equal(v.name,name);assert.equal(v.origin,"treasure");assert.equal(v.seconds,0);assert.equal(v.remaining,6);
 const before=snapshot(srv);assert.equal(before.characters[0].money,97500000);assert.equal(before.items.length,1);assert.equal(before.rounds.length,1);assert.deepEqual(before.coupons,[]);assert.deepEqual(before.redemptions,[]);
 assert.equal((await call("arcade/treasure/open",reqBox)).result.treasureResult.replayed,true);used(srv);assert.deepEqual(snapshot(srv),before);
 const req={toTownId:2,vehicleSourceLine:v.sourceLine,requestId:"v116_mig_zero"};
 rng(srv,[[5,4],[10,9]]);const started=await call("road/start",req);assert.equal(started.status,200,JSON.stringify(started.result));used(srv);
 const trip=started.result.roadStartResult;assert.equal(trip.seconds,0);assert.equal(trip.arrivalAt,trip.startedAt);assert.equal(trip.pending,true);assert.equal(trip.vehicleSourceLine,v.sourceLine);
 for(const k of ["accident","lost","rerouted","durabilityAfter"])assert.equal(Object.hasOwn(trip,k),false);
 const pending=snapshot(srv);assert.equal(pending.trips.length,1);assert.equal(pending.characters[0].town_id,0);
 assert.equal((await call("move",{townId:1})).status,400);assert.equal((await call("road/start",req)).result.roadStartResult.replayed,true);assert.deepEqual(snapshot(srv),pending);
 await srv.stop({preserveData:true});srv=await start("solo",null,dir);
 const {replayed,...persisted}=trip;assert.deepEqual((await call("state")).result.roadTravel.pending,persisted);
 const arrived=await call("road/arrive",{tripId:trip.id});assert.equal(arrived.status,200,JSON.stringify(arrived.result));const done=arrived.result.roadArrivalResult;
 assert.equal(done.completedAt,trip.startedAt);assert.equal(done.pending,false);assert.equal(done.toTownId,2);assert.equal(done.accident,false);assert.equal(done.lost,false);assert.equal(done.rerouted,false);assert.equal(done.durabilityAfter,null);assert.deepEqual(done.exercise,{});
 const final=snapshot(srv);assert.equal(final.characters[0].town_id,2);assert.equal(final.characters[0].money,before.characters[0].money);
 for(const k of ["items","usage","rounds","coupons","redemptions"])assert.deepEqual(final[k],before[k]);
 assert.equal((await call("road/arrive",{tripId:trip.id})).result.roadArrivalResult.replayed,true);assert.equal((await call("road/start",req)).result.roadStartResult.replayed,true);assert.deepEqual(snapshot(srv),final);used(srv);
 console.log("V116_TREASURE_MIG "+JSON.stringify({actualHTTP:true,goldPrice:prize.price,sourceLine:v.sourceLine,seconds:0,sameClock:true,restart:true,replay:true,forgedCouponRejected:2,controlledCash:true,controlledClock:true,controlledTreasureRoadRng:true,noInventoryInjection:true,noCouponInjection:true,human:false}));
 }finally{await srv.stop();}
});
