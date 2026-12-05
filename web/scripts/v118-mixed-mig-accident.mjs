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





import {execFileSync} from "node:child_process";
import {decodeLegacyText} from "../src/engine.mjs";
import {parseOriginalTreasure} from "../src/arcade-treasure.mjs";
const original=p=>decodeLegacyText(readFileSync(new URL("../../"+p,import.meta.url)));
const ini=original("town_ini.cgi"),lib=original("town_lib.pl"),maker=original("town_maker.cgi");
const treasureCGI=original("otakara.cgi"),couponCGI=original("coupon.cgi");
const segment=(s,a,b,from=0)=>{const i=s.indexOf(a,from),j=s.indexOf(b,i+a.length);assert.ok(i>=from&&j>i,a);return s.slice(i,j);};
const helpers=segment(lib,"sub syouhin_sprit{","#---------------ジムファイル分割");
const accidentAt=maker.indexOf('if ($in{\'ziko_flag\'} eq "on" && $in{\'ziko_idousyudan\'} ne "徒歩"){');
assert.ok(accidentAt>=0);
const scan=segment(maker,'$monokiroku_file="./member/$k_id/mono.cgi";',"if ($in{'maigo'} eq 'yes')",accidentAt);
assert.ok(scan.includes("@mycar_hairetu = <OUT>;")&&scan.includes("print OUT @new_mycar_hairetu;")&&scan.includes("$syo_taikyuu -- ;"));

const name="ミグ25",sku="legacy-393";
const treasure=parseOriginalTreasure(original("gamerand.cgi"),treasureCGI,original("dat_dir/otakara.cgi"),ini);
assert.match(ini,/'ミグ25','0'/);
const retailRow=original("dat_dir/syouhin.cgi").split(/\r?\n/)[392].split("<>");
assert.equal(retailRow[0],"ギフト");assert.equal(retailRow[1],name);assert.equal(retailRow[21],"6");assert.equal(retailRow[17],"80000000");
const pool=treasure.pools.gold,index=pool.findIndex(x=>x.name===name),bound=pool.length-1;assert.ok(index>=0&&index<bound);assert.equal(pool[index].durability,6);
function originalAccident(dir,rows){
 const d=join(dir,"member","1");mkdirSync(d,{recursive:true});const file=join(d,"mono.cgi");
 writeFileSync(file,rows.map(f=>f.join("<>")+"<>\n").join(""),"utf8");
 const perl=[helpers,'sub lock {} sub error { die join(" ",@_); } $k_id=1; $in{"ziko_idousyudan"}="ミグ25";',scan].join("\n");
 execFileSync("perl",["-e",perl],{cwd:dir,encoding:"utf8"});
 return readFileSync(file,"utf8").trimEnd().split(/\r?\n/).map(s=>s.split("<>").slice(0,33));
}
const rng=(srv,values)=>writeFileSync(join(srv.directory,"v115-dual-roll"),JSON.stringify(values));
const used=srv=>assert.deepEqual(JSON.parse(readFileSync(join(srv.directory,"v115-dual-roll"),"utf8")),[]);
function inspect(srv,write=false,fn=null){const db=new DatabaseSync(join(srv.directory,"solo.sqlite"),{readOnly:!write});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return fn?fn(db):{characters:db.prepare("SELECT town_id,money,stats_json FROM characters ORDER BY user_id").all(),...Object.fromEntries(["character_coupons","character_events","legacy_inventory_items","legacy_item_usage","arcade_treasure_rounds","coupon_redemptions","arcade_road_trips","retail_purchases"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))};}finally{db.close();}}
for(const order of [["retail","treasure"],["treasure","retail"]])test("V118 mixed-category MiG25 source accident differential: "+order.join(" then "),{timeout:90000},async()=>{
 let srv=await start("solo"),dir=srv.directory;try{
 const call=(p,b)=>api(srv.url,p,b);
 const c=await call("character",{name:"混合載具居民",gender:"other",stats:defaultStats()});assert.equal(c.status,200,JSON.stringify(c.result));
 for(const [column,symbol] of [[0,"ゲーセン"],[1,"デパ"]])assert.equal((await call("map/tile",{row:0,column,symbol})).status,200);
 inspect(srv,true,d=>{d.prepare("UPDATE characters SET money=300000000,town_id=0").run();const existing=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' AND sku=?").get(sku);if(existing)d.prepare("UPDATE retail_stock SET remaining=10 WHERE shop='depart1' AND position=?").run(existing.position);else{const slot=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' ORDER BY position LIMIT 1").get();assert.ok(slot);d.prepare("UPDATE retail_stock SET sku=?,remaining=10 WHERE shop='depart1' AND position=?").run(sku,slot.position);}});
 const initial=inspect(srv);assert.deepEqual(initial.legacy_inventory_items,[]);assert.deepEqual(initial.character_coupons,[]);
 const acquired={},paid={};
 for(const kind of order){
  if(kind==="retail"){const q={shop:"depart1",sku,quantity:1,requestId:"v118_mig_retail"};const x=await call("retail/buy",q);assert.equal(x.status,200,JSON.stringify(x.result));const t=x.result.retailResult;assert.equal(t.replayed,false);assert.equal(t.paid,Number(retailRow[17])*3);acquired.retail=t.sourceLine;paid.retail=t.paid;}
  else{rng(srv,[[bound,index]]);const q={boxKey:"gold",requestId:"v118_mig_gold"};const x=await call("arcade/treasure/open",q);assert.equal(x.status,200,JSON.stringify(x.result));const t=x.result.treasureResult;assert.equal(t.itemName,name);assert.equal(t.kind,"inventory");assert.equal(t.price,2500000);assert.equal(t.replayed,false);acquired.treasure=t.sourceLine;paid.treasure=t.price;used(srv);}
 }
 const before=inspect(srv),rows=before.legacy_inventory_items;assert.equal(rows.length,2);assert.notEqual(acquired.retail,acquired.treasure);assert.equal(before.arcade_treasure_rounds.length,1);assert.equal(before.retail_purchases.length,1);assert.equal(before.characters[0].money,300000000-paid.retail-paid.treasure);
 const choices=(await call("state")).result.roadTravel.choices.filter(c=>c.name===name);
 const gift=choices.find(c=>c.sourceLine===acquired.retail),box=choices.find(c=>c.sourceLine===acquired.treasure);
 assert.ok(gift&&box);assert.equal(gift.origin,"retail");assert.equal(gift.category,"ギフト");assert.equal(box.origin,"treasure");assert.notEqual(box.category,"ギフト");assert.equal(choices.length,2);assert.ok(choices.every(c=>c.remaining===6&&c.seconds===0));
 // Reconstruct only these two append rows in legal acquisition order, not full CGI acquisition.
 const raw=order.map(k=>JSON.parse(rows.find(r=>r.source_line===acquired[k]).raw_fields_json));
 assert.ok(raw.every(f=>f.length===33));const oracleDir=mkdtempSync(join(tmpdir(),"v118-perl-"));let actualPerl;try{actualPerl=originalAccident(oracleDir,raw);}finally{rmSync(oracleDir,{recursive:true,force:true});}
 const expected=raw.map(r=>{const f=[...r];if(f[0]!=="ギフト")f[21]=String(Number(f[21])-1);f[29]=f[29].replaceAll("<","&lt;").replaceAll(">","&gt;");return f;});assert.deepEqual(actualPerl,expected);
 const req={toTownId:1,vehicleSourceLine:gift.sourceLine,requestId:"v118_gift_crash"};
 rng(srv,[[5,4],[10,0]]);const start1=await call("road/start",req);assert.equal(start1.status,200,JSON.stringify(start1.result));used(srv);const trip=start1.result.roadStartResult;
 assert.equal(trip.seconds,0);assert.equal(trip.startedAt,trip.arrivalAt);assert.equal(trip.pending,true);
 for(const k of ["accident","lost","rerouted","durabilityAfter"])assert.equal(Object.hasOwn(trip,k),false);
 const pending=inspect(srv);assert.deepEqual(pending.legacy_item_usage,before.legacy_item_usage);assert.deepEqual(pending.legacy_inventory_items,rows);
 assert.equal((await call("road/start",req)).result.roadStartResult.replayed,true);assert.equal((await call("road/start",{...req,vehicleSourceLine:box.sourceLine})).status,400);assert.deepEqual(inspect(srv),pending);
 await srv.stop({preserveData:true});srv=await start("solo",null,dir);assert.deepEqual(inspect(srv),pending);
 const {replayed,...pendingPublic}=trip;assert.deepEqual((await call("state")).result.roadTravel.pending,pendingPublic);
 const arrived=await call("road/arrive",{tripId:trip.id});assert.equal(arrived.status,200,JSON.stringify(arrived.result));const done=arrived.result.roadArrivalResult;assert.equal(done.accident,true);assert.equal(done.durabilityAfter,null);assert.equal(done.toTownId,1);
 const observed=arrived.result.roadTravel.choices.filter(x=>x.name===name);assert.equal(observed.find(x=>x.sourceLine===gift.sourceLine).remaining,6);assert.equal(observed.find(x=>x.sourceLine===box.sourceLine).remaining,6);
 const mid=inspect(srv);assert.deepEqual(mid.legacy_item_usage,before.legacy_item_usage);assert.equal((await call("road/arrive",{tripId:trip.id})).result.roadArrivalResult.replayed,true);assert.deepEqual(inspect(srv),mid);
 // Positive control: selecting the actual non-gift row does debit it.
 const req2={toTownId:0,vehicleSourceLine:box.sourceLine,requestId:"v118_box_crash"};
 rng(srv,[[5,4],[10,0]]);const start2=await call("road/start",req2);assert.equal(start2.status,200,JSON.stringify(start2.result));used(srv);
 const end=await call("road/arrive",{tripId:start2.result.roadStartResult.id});assert.equal(end.status,200,JSON.stringify(end.result));assert.equal(end.result.roadArrivalResult.accident,true);assert.equal(end.result.roadArrivalResult.durabilityAfter,5);assert.equal(end.result.roadTravel.choices.find(x=>x.sourceLine===box.sourceLine).remaining,5);assert.equal(end.result.roadTravel.choices.find(x=>x.sourceLine===gift.sourceLine).remaining,6);
 const final=inspect(srv);assert.equal(final.legacy_item_usage.length,1);assert.equal(final.legacy_item_usage[0].source_line,box.sourceLine);assert.equal(final.legacy_item_usage[0].remaining,5);assert.equal(final.characters[0].town_id,0);assert.equal(final.characters[0].money,before.characters[0].money);
 for(const key of ["legacy_inventory_items","character_coupons","character_events","arcade_treasure_rounds","coupon_redemptions","retail_purchases"])assert.deepEqual(final[key],before[key]);
 assert.equal((await call("road/arrive",{tripId:start2.result.roadStartResult.id})).result.roadArrivalResult.replayed,true);assert.deepEqual(inspect(srv),final);
 console.log("V118_MIXED_MIG "+JSON.stringify({order,paid,acquired,originalBefore:raw.map(f=>Number(f[21])),originalAfter:actualPerl.map(f=>Number(f[21])),candidateGiftSelected:[6,6],candidateTreasureSelectedAfter:[6,5],canonicalOrder:"retail,treasure",sourceDifference:true,actualHTTP:true,noInventoryInjection:true,controlledCashStockMapClockTreasureRoadRng:true,originalFileScan:true,lockStub:true,restart:true,replay:true,human:false}));
 }finally{await srv.stop();}
});
