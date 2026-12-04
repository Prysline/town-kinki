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
const treasureAppend=segment(treasureCGI,"foreach (@my_item_list){","#自分の購入物ファイルのログ更新",treasureCGI.indexOf('$monokiroku_file="./member/$k_id/mono.cgi";',treasureCGI.indexOf("sub ")));
assert.ok(treasureAppend.includes("push (@new_myitem_list,$syo_temp)")&&treasureAppend.includes("$katta_syubetu eq $syo_syubetu"));
const couponAppend=segment(couponCGI,"sub coupon_do{","#ログ更新");
assert.ok(couponAppend.includes("push @new_myitem_hairetu,$syo_temp")&&couponAppend.includes("push (@new_myitem_hairetu,$syo_temp)")&&couponAppend.includes("print OUT @new_myitem_hairetu"));
const name="ポルシェ",NOW=Date.parse("2026-11-22T12:00:00Z");
const treasure=parseOriginalTreasure(original("gamerand.cgi"),treasureCGI,original("dat_dir/otakara.cgi"),ini);
function originalAccident(dir,rows){
 const d=join(dir,"member","1");mkdirSync(d,{recursive:true});const file=join(d,"mono.cgi");
 writeFileSync(file,rows.map(f=>f.join("<>")+"<>\n").join(""),"utf8");
 const perl=[helpers,'sub lock {} sub error { die join(" ",@_); } $k_id=1; $in{"ziko_idousyudan"}="ポルシェ";',scan].join("\n");
 execFileSync("perl",["-e",perl],{cwd:dir,encoding:"utf8"});
 return readFileSync(file,"utf8").trimEnd().split(/\r?\n/).map(s=>s.split("<>").slice(0,33));
}

const t0=Date.UTC(2026,11,1,4),day=86400000;
const index=treasure.pools.special.findIndex(x=>x.name===name),bound=treasure.pools.special.length-1;
assert.ok(index>=0&&index<bound);
assert.match(original("event.pl"),/if \(\$event_rand == 30\)\s*\{\s*\$my_rand = int\(rand\(5\)\)\+1;\s*&coupon_get\(\$my_rand\);/);
const rng=(srv,file,values)=>writeFileSync(join(srv.directory,file),JSON.stringify(values));
const used=(srv,file)=>assert.deepEqual(JSON.parse(readFileSync(join(srv.directory,file),"utf8")),[]);
const clock=(srv,t)=>writeFileSync(join(srv.directory,"v57-clock"),String(t));
function inspect(srv,write=false,fn=null){const db=new DatabaseSync(join(srv.directory,"solo.sqlite"),{readOnly:!write});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return fn?fn(db):{characters:db.prepare("SELECT town_id,money,stats_json FROM characters ORDER BY user_id").all(),...Object.fromEntries(["character_coupons","character_events","legacy_inventory_items","legacy_item_usage","arcade_treasure_rounds","coupon_redemptions","arcade_road_trips"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))};}finally{db.close();}}
for(const order of [["treasure","coupon"],["coupon","treasure"]])test("V115 formal HTTP two same-name eligible Porsche: "+order.join(" then "),{timeout:90000},async()=>{
 let srv=await start("solo"),dir=srv.directory;try{
 const call=(p,b)=>api(srv.url,p,b);
 const c=await call("character",{name:"雙車來源居民",gender:"other",stats:defaultStats()});assert.equal(c.status,200,JSON.stringify(c.result));
 for(const [column,symbol] of [[0,"ゲーセン"],[1,"クーポン"]])assert.equal((await call("map/tile",{row:0,column,symbol})).status,200);
 inspect(srv,true,d=>d.prepare("UPDATE characters SET money=100000000").run());
 assert.deepEqual(inspect(srv).character_coupons,[]);
 for(let i=1;i<=5;i++){clock(srv,t0+i*day);rng(srv,"v115-dual-event",[0,(30-.5)/44,.999]);const s=await call("state");assert.equal(s.status,200,JSON.stringify(s.result));assert.equal(s.result.couponBalance,5*i);used(srv,"v115-dual-event");}
 const earned=inspect(srv);assert.equal(earned.character_events.length,5);assert.ok(earned.character_events.every(e=>e.original_id===30&&JSON.parse(e.effects_json).coupons===5));
 const acquired=[];
 const requestTreasure={boxKey:"special",requestId:"v115_dual_treasure"},requestCoupon={sourceIndex:8,originalName:name,requestId:"v115_dual_coupon"};
 for(const kind of order){if(kind==="treasure"){rng(srv,"v115-dual-roll",[[bound,index]]);const x=await call("arcade/treasure/open",requestTreasure);assert.equal(x.status,200,JSON.stringify(x.result));const t=x.result.treasureResult;assert.equal(t.itemName,name);assert.equal(t.kind,"inventory");assert.equal(t.price,500000);assert.equal(t.replayed,false);acquired.push(t.sourceLine);used(srv,"v115-dual-roll");}else{const x=await call("coupon/redeem",requestCoupon);assert.equal(x.status,200,JSON.stringify(x.result));const t=x.result.couponResult;assert.equal(t.couponCost,25);assert.equal(t.originalName,name);assert.equal(t.replayed,false);acquired.push(t.sourceLine);}}
 const before=inspect(srv),rows=before.legacy_inventory_items;assert.equal(rows.length,2);assert.deepEqual(rows.map(r=>r.source_line),acquired);assert.equal(before.arcade_treasure_rounds.length,1);assert.equal(before.coupon_redemptions.length,1);assert.equal(before.character_coupons[0].quantity,0);assert.equal(before.characters[0].money,99500000);
 const choices=(await call("state")).result.roadTravel.choices.filter(c=>c.name===name);assert.deepEqual(choices.map(c=>c.sourceLine),acquired);assert.deepEqual(choices.map(c=>c.origin),order);assert.ok(choices.every(c=>c.remaining>1&&c.seconds===3&&c.category!=="ギフト"));
 const raw=rows.map(r=>JSON.parse(r.raw_fields_json));assert.ok(raw.every(f=>f.length===33));assert.notEqual(raw[0][0],raw[1][0]);
 const oracleDir=mkdtempSync(join(tmpdir(),"v115-perl-"));let actualPerl;try{actualPerl=originalAccident(oracleDir,raw);}finally{rmSync(oracleDir,{recursive:true,force:true});}
 const expected=raw.map((r,i)=>{const f=[...r];if(i===0)f[21]=String(Number(f[21])-1);f[29]=f[29].replaceAll("<","&lt;").replaceAll(">","&gt;");return f;});assert.deepEqual(actualPerl,expected);
 const req={toTownId:1,vehicleSourceLine:acquired[1],requestId:"v115_dual_second"};rng(srv,"v115-dual-roll",[[5,4],[10,0]]);
 const started=await call("road/start",req);assert.equal(started.status,200,JSON.stringify(started.result));used(srv,"v115-dual-roll");const trip=started.result.roadStartResult;assert.equal(trip.vehicleSourceLine,acquired[1]);assert.equal(trip.seconds,3);assert.equal(trip.pending,true);
 for(const key of ["accident","lost","rerouted","durabilityAfter"])assert.equal(Object.hasOwn(trip,key),false);
 const pending=inspect(srv);assert.deepEqual(pending.legacy_inventory_items,rows);assert.equal(pending.legacy_item_usage.length,1);assert.equal(pending.legacy_item_usage[0].source_line,acquired[1]);assert.equal(pending.legacy_item_usage[0].remaining,choices[1].remaining-1);
 assert.equal((await call("road/start",req)).result.roadStartResult.replayed,true);assert.equal((await call("road/start",{...req,vehicleSourceLine:acquired[0]})).status,400);assert.equal((await call("road/arrive",{tripId:trip.id})).status,400);assert.deepEqual(inspect(srv),pending);
 await srv.stop({preserveData:true});srv=await start("solo",null,dir);
 assert.deepEqual(inspect(srv),pending);clock(srv,t0+5*day+3001);const arrived=await call("road/arrive",{tripId:trip.id});assert.equal(arrived.status,200,JSON.stringify(arrived.result));const done=arrived.result.roadArrivalResult;assert.equal(done.accident,true);assert.equal(done.lost,false);assert.equal(done.rerouted,false);assert.equal(done.toTownId,1);assert.equal(done.durabilityAfter,choices[1].remaining-1);
 const final=inspect(srv);assert.deepEqual(final.legacy_inventory_items,rows);assert.deepEqual(final.legacy_item_usage,pending.legacy_item_usage);assert.deepEqual(final.character_coupons,before.character_coupons);assert.deepEqual(final.character_events,before.character_events);assert.deepEqual(final.arcade_treasure_rounds,before.arcade_treasure_rounds);assert.deepEqual(final.coupon_redemptions,before.coupon_redemptions);assert.equal(final.characters[0].money,before.characters[0].money);
 assert.equal((await call("road/arrive",{tripId:trip.id})).result.roadArrivalResult.replayed,true);assert.equal((await call("road/start",req)).result.roadStartResult.replayed,true);assert.deepEqual(inspect(srv),final);used(srv,"v115-dual-roll");used(srv,"v115-dual-event");
 console.log("V115_DUAL_HTTP "+JSON.stringify({order,acquired,originalBefore:raw.map(f=>Number(f[21])),originalAfter:actualPerl.map(f=>Number(f[21])),webSelected:acquired[1],webAfter:choices.map((c,i)=>c.remaining-(i===1?1:0)),sourceDifference:true,actualHTTP:true,event30Awards:25,noCouponInjection:true,noInventoryInjection:true,controlledClock:true,controlledEventTreasureRoadRng:true,controlledInitialCash:true,originalFileScan:true,lockStub:true,processRestart:true,replay:true,human:false}));
 }finally{await srv.stop();}
});
