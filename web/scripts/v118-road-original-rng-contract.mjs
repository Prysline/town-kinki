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
  if(!existingDirectory){writeFileSync(join(directory,"v51-clock"),String(Date.UTC(2026,11,1,4)));writeFileSync(join(directory,"v51-rolls"),"[]");}
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync,writeFileSync} from 'node:fs';import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module'; Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v51-clock','utf8')); const actual=crypto.randomInt; crypto.randomInt=function(...args){if(args.length===1&&new Error().stack.includes('/road-travel.mjs')){const path=process.env.DATA_DIR+'/v51-rolls',q=JSON.parse(readFileSync(path,'utf8')),entry=q.shift();if(!entry||entry[0]!==args[0])throw Error('V51 unexpected road RNG bound '+args[0]+' expected '+JSON.stringify(entry));writeFileSync(path,JSON.stringify(q));return entry[1];}return actual(...args);};syncBuiltinESMExports();"),"src/server.mjs"], {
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




const dbCall=(srv,fn,readOnly=false)=>{const db=new DatabaseSync(join(srv.directory,"solo.sqlite"),{readOnly});try{return fn(db);}finally{db.close();}};
const rng=(srv,values)=>writeFileSync(join(srv.directory,"v51-rolls"),JSON.stringify(values));
const used=srv=>assert.deepEqual(JSON.parse(readFileSync(join(srv.directory,"v51-rolls"),"utf8")),[]);
const advance=(srv,ms)=>{const p=join(srv.directory,"v51-clock");writeFileSync(p,String(Number(readFileSync(p,"utf8"))+ms));};
const source=n=>readFileSync(resolve(root,"../"+n),"utf8");
const lib=source("town_lib.pl"),maker=source("town_maker.cgi");
const bicycle=lib.split("elsif($ziko_idousyudan eq '自転車')")[1].split("&temp_routin")[0];
const thresholds=[...bicycle.matchAll(/if\s*\(\$(?:tairyku|kenkou|speed|wanryoku|kyakuryoku)_up <= (\d+)\)/g)].map(m=>Number(m[1]));
assert.deepEqual(thresholds,[3,3,5,5,5]);
assert.match(maker,/\$syo_syubetu ne\s+"ギフト"\s*&&\s*\$syo_taikyuu > 0/);
async function setup(srv,skus=[]){
 const call=(route,data)=>api(srv.url,route,data);
 assert.equal((await call("character",{name:"道路原版驗證",gender:"other",stats:defaultStats()})).status,200);
 assert.equal((await call("map/tile",{row:0,column:0,symbol:"デパ"})).status,200);
 dbCall(srv,d=>{d.prepare("UPDATE characters SET money=200000000,town_id=0").run();
  for(const sku of skus){const existing=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' AND sku=?").get(sku);
   if(!existing){const rows=d.prepare("SELECT position,sku FROM retail_stock WHERE shop='depart1' ORDER BY position").all();const slot=rows.find(x=>!skus.includes(x.sku));assert.ok(slot);d.prepare("UPDATE retail_stock SET sku=?,remaining=10 WHERE shop='depart1' AND position=?").run(sku,slot.position);}
   else d.prepare("UPDATE retail_stock SET remaining=10 WHERE shop='depart1' AND position=?").run(existing.position);
  }});
 const purchased=new Map();
 for(const sku of skus){const x=await call("retail/buy",{shop:"depart1",sku,quantity:1,requestId:"v51_buy_"+sku});assert.equal(x.status,200,JSON.stringify(x.result));assert.ok(x.result.retailResult.paid>0);const v=x.result.roadTravel.choices.find(y=>y.sourceLine===x.result.retailResult.sourceLine);assert.ok(v);assert.equal(v.origin,"retail");purchased.set(sku,v);}
 return purchased;
}
function snapshot(srv){return dbCall(srv,d=>({characters:d.prepare("SELECT town_id,stats_json,money FROM characters ORDER BY user_id").all(),trips:d.prepare("SELECT * FROM arcade_road_trips ORDER BY id").all(),usage:d.prepare("SELECT * FROM legacy_item_usage ORDER BY user_id,source_line").all(),items:d.prepare("SELECT * FROM legacy_inventory_items ORDER BY user_id,source_line").all()}),true);}
async function runTrip(srv,payload,rolls,seconds,expected){
 const call=(route,data)=>api(srv.url,route,data);
 rng(srv,rolls);
 const before=snapshot(srv),started=await call("road/start",payload);assert.equal(started.status,200,JSON.stringify(started.result));used(srv);
 const trip=started.result.roadStartResult;assert.equal(trip.replayed,false);assert.equal(trip.seconds,seconds);assert.equal(trip.pending,true);assert.equal(trip.toTownId,payload.toTownId);
 for(const k of ["accident","lost","rerouted","durabilityAfter"])assert.equal(Object.hasOwn(trip,k),false,k+" must not be disclosed while pending");
 const pending=snapshot(srv);assert.equal(pending.trips.length,before.trips.length+1);assert.equal(pending.characters[0].town_id,before.characters[0].town_id);
 assert.equal((await call("road/start",payload)).result.roadStartResult.replayed,true);used(srv);assert.deepEqual(snapshot(srv),pending);
 assert.equal((await call("road/arrive",{tripId:trip.id})).status,400);assert.equal((await call("move",{townId:(payload.toTownId+1)%4})).status,400);
 const dir=srv.directory;await srv.stop({preserveData:true});const resumed=await start("solo",null,dir);
 try{
  const again=await api(resumed.url,"state");assert.equal(again.status,200);const {replayed,...persistedTrip}=trip;assert.equal(replayed,false);assert.deepEqual(again.result.roadTravel.pending,persistedTrip);
  advance(resumed,seconds*1000+1);
  const arrived=await api(resumed.url,"road/arrive",{tripId:trip.id});assert.equal(arrived.status,200,JSON.stringify(arrived.result));
  const done=arrived.result.roadArrivalResult;for(const [key,value] of Object.entries(expected))assert.deepEqual(done[key],value,key);
  const final=snapshot(resumed);assert.equal(arrived.result.character.townId,done.toTownId);
  assert.equal((await api(resumed.url,"road/arrive",{tripId:trip.id})).result.roadArrivalResult.replayed,true);assert.deepEqual(snapshot(resumed),final);used(resumed);
  return {before,final,done,state:arrived.result};
 }finally{await resumed.stop();}
}
test("V51 walk: actual original lost-only retains destination and five training rolls, HTTP replay/restart",async()=>{
 const srv=await start("solo");try{await setup(srv);
  const x=await runTrip(srv,{toTownId:1,requestId:"v51_walk"},[[5,0],[15,0],[15,4],[15,5],[15,14],[15,2],[10,0],[4,2]],10,{lost:true,rerouted:false,accident:false,toTownId:1,exercise:{tairyoku:1,kenkou:5,kyakuryoku:3}});
  assert.deepEqual(x.final.usage,x.before.usage);const a=JSON.parse(x.before.characters[0].stats_json),b=JSON.parse(x.final.characters[0].stats_json);for(const k of Object.keys(a))assert.equal(b[k],a[k]+(x.done.exercise[k]??0));
  console.log("V51_WALK "+JSON.stringify({controlled:true,human:false,actualHTTP:true,training:x.done.exercise,restoredCrashDraw:0,restoredUnusedLostTownDraw:2}));
 }finally{await srv.stop();}
});
test("V51 ordinary legally purchased car and roller: accident reroutes and final durability becomes zero, replay/restart",async()=>{
 const srv=await start("solo");try{const v=await setup(srv,["legacy-331","legacy-338"]);const car=v.get("legacy-331");
  // Controlled remaining-one boundary; original row and actual purchase receipt remain intact.
  dbCall(srv,d=>d.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(1,?,1,0) ON CONFLICT(user_id,source_line) DO UPDATE SET remaining=1").run(car.sourceLine));
  const x=await runTrip(srv,{toTownId:1,vehicleSourceLine:car.sourceLine,requestId:"v51_car_01"},[[10,0],[4,2]],7,{lost:true,rerouted:true,accident:true,toTownId:2,durabilityAfter:0,exercise:{}});
  assert.equal(x.final.usage.find(r=>r.source_line===car.sourceLine).remaining,0);assert.equal(x.state.roadTravel.choices.some(r=>r.sourceLine===car.sourceLine),false);
  assert.deepEqual(x.final.items,x.before.items);console.log("V51_CAR "+JSON.stringify({controlled:true,human:false,legalPurchase:true,accident:true,reroute:true,destroyed:true}));
 }finally{await srv.stop();}
});
test("V51 source differential: original bicycle arms and legs <=5, actual paid bicycle, no accident",async()=>{
 const srv=await start("solo");try{const bike=(await setup(srv,["legacy-334"])).get("legacy-334");
  const x=await runTrip(srv,{toTownId:1,vehicleSourceLine:bike.sourceLine,requestId:"v51_bike"},[[5,4],[15,2],[15,3],[15,4],[15,3],[15,4],[10,9]],15,{lost:false,rerouted:false,accident:false,toTownId:1});
  const keys=["tairyoku","kenkou","speed","wanryoku","kyakuryoku"],draws=[3,4,5,4,5],expected=Object.fromEntries(keys.flatMap((k,i)=>draws[i]<=thresholds[i]?[[k,draws[i]]]:[]));
  console.log("V51_BICYCLE_DIFF "+JSON.stringify({original:expected,actual:x.done.exercise,controlled:true,human:false}));
  assert.deepEqual(x.done.exercise,expected,"frozen original arm/leg threshold, do not weaken");const before=JSON.parse(x.before.characters[0].stats_json),after=JSON.parse(x.final.characters[0].stats_json);for(const k of keys)assert.equal(after[k],before[k]+(expected[k]??0));
 }finally{await srv.stop();}
});
test("V51 source differential: accident must not debit original ギフト category sole matching vehicle",async()=>{
 const srv=await start("solo");try{const gift=(await setup(srv,["legacy-396"])).get("legacy-396");assert.equal(gift.category,"ギフト");
  const x=await runTrip(srv,{toTownId:1,vehicleSourceLine:gift.sourceLine,requestId:"v51_gift"},[[5,4],[10,0]],10,{lost:false,rerouted:false,accident:true,toTownId:1});
  const row=x.state.roadTravel.choices.find(r=>r.sourceLine===gift.sourceLine);
  console.log("V51_GIFT_DIFF "+JSON.stringify({original:gift.remaining,actual:row?.remaining??0,usage:x.final.usage,controlled:true,human:false}));
  assert.equal(row?.remaining,gift.remaining,"frozen accident debit excludes ギフト row");
  assert.deepEqual(x.final.usage,x.before.usage);assert.deepEqual(x.final.items,x.before.items);
 }finally{await srv.stop();}
});

test("V51 source fourth town: legally purchased roller does not force lost or consume lost RNG",async()=>{
 const srv=await start("solo");try{const v=await setup(srv,["legacy-331","legacy-338"]);const car=v.get("legacy-331");assert.ok(v.get("legacy-338"));
  // Controlled departure town; held roller and car are real paid retail purchases.
  dbCall(srv,d=>d.prepare("UPDATE characters SET town_id=3 WHERE user_id=1").run());
  const x=await runTrip(srv,{toTownId:1,vehicleSourceLine:car.sourceLine,requestId:"v51_fourth_town"},[[10,9]],7,{fromTownId:3,toTownId:1,lost:false,rerouted:false,accident:false,durabilityAfter:null,exercise:{}});
  assert.equal(x.before.characters[0].town_id,3);assert.equal(x.final.characters[0].town_id,1);assert.deepEqual(x.final.usage,x.before.usage);assert.deepEqual(x.final.items,x.before.items);
  console.log("V51_FOURTH_TOWN "+JSON.stringify({controlled:true,human:false,actualHTTP:true,legalPurchase:true,lost:false,rollerHeld:true}));
 }finally{await srv.stop();}
});

// Frozen header always rolls accident, then bus overrides. Frozen maker
// suppresses walking accident, and draws an otherwise unused town for lost-only.
assert.match(lib,/\$randed = int \(rand\(\$ziko_kakuritu\)\+1\);/);
assert.match(lib,/if \(\$ziko_idousyudan eq 'バス'\)\{\$ziko_flag  = "off";\}/);
assert.match(maker,/\$in\{'ziko_flag'\} eq "on" && \$in\{'ziko_idousyudan'\} ne "徒歩"/);
const lostParts=maker.split("if ($in{'maigo'} eq 'yes')");
assert.equal(lostParts.length,3);
assert.match(lostParts[1],/\$no_rand=int\(rand\(4\)\);\s*\$in\{'town_no'\} = \$no_rand;/);
assert.match(lostParts[2],/\$no_rand=int\(rand\(4\)\);/);
assert.ok(!lostParts[2].split("&event_happen;")[0].includes("$in{'town_no'} = $no_rand;"));
for(const scenario of [
 {name:"bus ordinary",skus:[],town:0,rolls:[[5,0],[10,0]],to:2},
 {name:"bus held roller",skus:["legacy-338"],town:0,rolls:[[10,0]],to:2},
 {name:"bus fourth town",skus:["legacy-338"],town:3,rolls:[[10,0]],to:1}
]){
 test("V118 original bus ignored rolls: "+scenario.name,async()=>{
  const srv=await start("solo");try{
   const bought=await setup(srv,scenario.skus);
   if(scenario.skus.length)assert.ok(bought.get("legacy-338"));
   if(scenario.town===3)dbCall(srv,d=>d.prepare("UPDATE characters SET town_id=3 WHERE user_id=1").run());
   const x=await runTrip(srv,{toTownId:scenario.to,byBus:true,requestId:"v118_"+scenario.name.replaceAll(" ","_")},scenario.rolls,5,{fromTownId:scenario.town,toTownId:scenario.to,lost:false,rerouted:false,accident:false,durabilityAfter:null,exercise:{},byBus:true,farePaid:500,vehicleName:"バス"});
   assert.equal(x.final.characters[0].money,x.before.characters[0].money-500);
   assert.equal(x.final.characters[0].stats_json,x.before.characters[0].stats_json);
   assert.deepEqual(x.final.usage,x.before.usage);assert.deepEqual(x.final.items,x.before.items);
   assert.equal(x.final.characters[0].town_id,scenario.to);
   console.log("V118_BUS_ORIGINAL_RNG "+JSON.stringify({name:scenario.name,draws:scenario.rolls,actualHTTP:true,controlled:true,human:false,exactQueueConsumed:true,ignoredAccident:true,ignoredLost:true,fare:500}));
  }finally{await srv.stop();}
 });
}
