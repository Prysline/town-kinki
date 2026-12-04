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
  if(!existingDirectory){writeFileSync(join(directory,"v57-clock"),String(Date.UTC(2026,11,1,4)));for(const file of ["v115-dual-roll","v115-dual-event"])writeFileSync(join(directory,file),"[]");}
  const args=["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync,writeFileSync} from 'node:fs';import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module';Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v57-clock','utf8'));function next(file,bound){const p=process.env.DATA_DIR+'/'+file,q=JSON.parse(readFileSync(p,'utf8'));if(!q.length)throw Error('V115 unexpected RNG '+file);const v=q.shift();if(bound!==undefined&&v[0]!==bound)throw Error('V115 unexpected RNG bound '+bound+' expected '+JSON.stringify(v));writeFileSync(p,JSON.stringify(q));return bound===undefined?v:v[1];}const realMath=Math.random;Math.random=function(){const s=new Error().stack;if(s.includes('/events.mjs')||s.includes('/event-effects.mjs'))return next('v115-dual-event');return realMath();};const realCrypto=crypto.randomInt;crypto.randomInt=function(...args){const s=new Error().stack;if(args.length===1&&(s.includes('/arcade-treasure.mjs')||s.includes('/road-travel.mjs')))return next('v115-dual-roll',args[0]);return realCrypto(...args);};syncBuiltinESMExports();"),"src/server.mjs"];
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






import {decodeLegacyText} from "../src/engine.mjs";
import {parseLegacyCouponCatalog} from "../src/coupon-catalog.mjs";
const source=n=>decodeLegacyText(readFileSync(resolve(root,"../"+n)));
const coupons=parseLegacyCouponCatalog(source("dat_dir/coupon.cgi"));
assert.deepEqual(coupons.filter(x=>[8,9,10,11,12].includes(x.sourceIndex)).map(x=>[x.sourceIndex,x.originalName,x.requiredCoupons]),[[8,"ポルシェ",25],[9,"フェラーリ",25],[10,"ジャガー",25],[11,"キャデラック",25],[12,"ロータスヨーロッパ",25]]);
assert.ok(!coupons.some(x=>x.originalName==="ミグ25"));
const ini=source("town_ini.cgi");assert.match(ini,/'ミグ25','0'/);
for(const [name,seconds] of [["ポルシェ",3],["フェラーリ",2],["ジャガー",4],["キャデラック",6],["ロータスヨーロッパ",4]])assert.ok(ini.includes("'"+name+"','"+seconds+"'"));
const goldPool=source("dat_dir/otakara.cgi").split(/\r?\n/).map(l=>l.split("<>")).filter(f=>f[0]==="金の箱");
assert.equal(goldPool.length,39);assert.equal(goldPool[0][1],"金塊");assert.equal(goldPool[0][9],"ステータス");assert.equal(goldPool[7][1],"ミグ25");assert.equal(goldPool[7][21],"6");
const t0=Date.UTC(2026,11,1,4),day=86400000;
const rng=(srv,file,q)=>writeFileSync(join(srv.directory,file),JSON.stringify(q));
const used=(srv,file)=>assert.deepEqual(JSON.parse(readFileSync(join(srv.directory,file),"utf8")),[]);
const clock=(srv,t)=>writeFileSync(join(srv.directory,"v57-clock"),String(t));
function snap(srv,fn=null){const db=new DatabaseSync(join(srv.directory,"solo.sqlite"),{readOnly:!fn});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return fn?fn(db):{characters:db.prepare("SELECT user_id,town_id,money,stats_json FROM characters ORDER BY user_id").all(),...Object.fromEntries(["character_coupons","character_events","legacy_inventory_items","legacy_item_usage","arcade_treasure_rounds","coupon_redemptions","arcade_road_trips","crafting_transactions"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))};}finally{db.close();}}
test("V115 formal gold-box zero-second MiG and nonexistent coupon reward rejection",{timeout:90000},async()=>{
 let srv=await start("solo"),dir=srv.directory;try{
 const call=(p,b)=>api(srv.url,p,b);
 const c=await call("character",{name:"零秒來源居民",gender:"other",stats:defaultStats()});assert.equal(c.status,200,JSON.stringify(c.result));
 for(const [column,symbol] of [[0,"ゲーセン"],[1,"クーポン"],[2,"合成"]])assert.equal((await call("map/tile",{row:0,column,symbol})).status,200);
 snap(srv,d=>d.prepare("UPDATE characters SET money=3000000").run());
 for(let i=1;i<=5;i++){clock(srv,t0+i*day);rng(srv,"v115-dual-event",[0,(30-.5)/44,.999]);const s=await call("state");assert.equal(s.status,200,JSON.stringify(s.result));assert.equal(s.result.couponBalance,i*5);used(srv,"v115-dual-event");}
 const earned=snap(srv);assert.equal(earned.character_events.length,5);assert.deepEqual(earned.legacy_inventory_items,[]);assert.equal(earned.character_coupons[0].quantity,25);
 for(const sourceIndex of [0,8,9,10,11,12,coupons.length]){const bad=await call("coupon/redeem",{sourceIndex,originalName:"ミグ25",requestId:"v115_invalid_mig_"+sourceIndex});assert.equal(bad.status,400,JSON.stringify(bad.result));assert.match(JSON.stringify(bad.result),/序號與商品名稱不一致/);assert.deepEqual(snap(srv),earned);}
 const cashReq={boxKey:"gold",requestId:"v115_gold_cash"};rng(srv,"v115-dual-roll",[[38,0]]);
 const cash=await call("arcade/treasure/open",cashReq);assert.equal(cash.status,200,JSON.stringify(cash.result));used(srv,"v115-dual-roll");const cr=cash.result.treasureResult;assert.equal(cr.itemName,"金塊");assert.equal(cr.kind,"status");assert.equal(cr.rewardCash,50000000);assert.equal(cr.sourceLine,null);assert.equal(cash.result.character.money,50500000);
 const cashState=snap(srv);assert.deepEqual(cashState.legacy_inventory_items,[]);assert.equal((await call("arcade/treasure/open",cashReq)).result.treasureResult.replayed,true);assert.deepEqual(snap(srv),cashState);
 clock(srv,t0+5*day+300000);const migReq={boxKey:"gold",requestId:"v115_gold_mig"};rng(srv,"v115-dual-roll",[[38,7]]);
 const mig=await call("arcade/treasure/open",migReq);assert.equal(mig.status,200,JSON.stringify(mig.result));used(srv,"v115-dual-roll");const mr=mig.result.treasureResult;assert.equal(mr.itemName,"ミグ25");assert.equal(mr.kind,"inventory");assert.equal(mr.price,2500000);assert.ok(mr.sourceLine);
 const v=mig.result.roadTravel.choices.find(x=>x.sourceLine===mr.sourceLine);assert.equal(v.origin,"treasure");assert.equal(v.seconds,0);assert.equal(v.remaining,6);const formula=mig.result.crafting.recipes.find(x=>x.key==="craft-12");assert.deepEqual(formula.ingredients.map(x=>[x.name,x.owned,x.quantity]),[["金塊",0,5],["ミグ25",6,5]]);assert.equal(formula.maxBatches,0);
 const before=snap(srv);assert.equal(before.legacy_inventory_items.length,1);assert.equal(before.arcade_treasure_rounds.length,2);assert.deepEqual(before.coupon_redemptions,[]);assert.equal(before.character_coupons[0].quantity,25);
 assert.equal((await call("crafting/make",{recipeKey:"craft-12",quantity:1,requestId:"v115_no_gold_material"})).status,400);assert.deepEqual(snap(srv),before);
 const req={toTownId:2,vehicleSourceLine:v.sourceLine,requestId:"v115_zero_mig_trip"};rng(srv,"v115-dual-roll",[[5,4],[10,9]]);
 const startTrip=await call("road/start",req);assert.equal(startTrip.status,200,JSON.stringify(startTrip.result));used(srv,"v115-dual-roll");const trip=startTrip.result.roadStartResult;assert.equal(trip.vehicleName,"ミグ25");assert.equal(trip.pending,true);assert.equal(trip.seconds,0);assert.equal(trip.startedAt,trip.arrivalAt);assert.equal(trip.farePaid,0);for(const k of ["accident","lost","rerouted","durabilityAfter"])assert.equal(Object.hasOwn(trip,k),false);
 const pending=snap(srv);assert.equal(pending.characters[0].town_id,0);assert.deepEqual(pending.legacy_item_usage,before.legacy_item_usage);assert.deepEqual(pending.legacy_inventory_items,before.legacy_inventory_items);
 assert.equal((await call("road/start",req)).result.roadStartResult.replayed,true);assert.equal((await call("move",{townId:1})).status,400);assert.deepEqual(snap(srv),pending);
 await srv.stop({preserveData:true});srv=await start("solo",null,dir);
 const {replayed,...pendingTrip}=trip;assert.deepEqual((await call("state")).result.roadTravel.pending,pendingTrip);assert.deepEqual(snap(srv),pending);
 const arrived=await call("road/arrive",{tripId:trip.id});assert.equal(arrived.status,200,JSON.stringify(arrived.result));const done=arrived.result.roadArrivalResult;assert.equal(done.pending,false);assert.equal(done.completedAt,trip.startedAt);assert.equal(done.toTownId,2);assert.equal(done.accident,false);assert.equal(done.lost,false);assert.equal(done.rerouted,false);assert.equal(done.durabilityAfter,null);assert.deepEqual(done.exercise,{});
 const final=snap(srv);assert.equal(final.characters[0].town_id,2);assert.equal(final.characters[0].money,before.characters[0].money);for(const k of ["legacy_inventory_items","legacy_item_usage","arcade_treasure_rounds","coupon_redemptions","character_coupons","character_events","crafting_transactions"])assert.deepEqual(final[k],before[k]);
 assert.equal((await call("road/arrive",{tripId:trip.id})).result.roadArrivalResult.replayed,true);assert.equal((await call("road/start",req)).result.roadStartResult.replayed,true);assert.equal((await call("arcade/treasure/open",cashReq)).result.treasureResult.replayed,true);assert.equal((await call("arcade/treasure/open",migReq)).result.treasureResult.replayed,true);assert.deepEqual(snap(srv),final);used(srv,"v115-dual-roll");used(srv,"v115-dual-event");
 console.log("V115_ZERO_MIG_SOURCE "+JSON.stringify({actualHTTP:true,couponInvalidCases:7,couponBalance:25,source:"treasure",cashGold:50000000,goldInventory:0,migRemaining:6,recipe12Blocked:true,seconds:0,sameClockArrival:true,processRestart:true,replay:true,controlledInitialCash:true,controlledClock:true,controlledRng:true,noInventoryInjection:true,noCouponInjection:true,human:false}));
 }finally{await srv.stop();}
});
