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
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync,writeFileSync} from 'node:fs';import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module'; Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v56-clock','utf8')); const actual=crypto.randomInt; crypto.randomInt=function(...args){if(args.length===1&&new Error().stack.includes('/road-travel.mjs')){const path=process.env.DATA_DIR+'/v56-rolls',q=JSON.parse(readFileSync(path,'utf8')),entry=q.shift();if(!entry||entry[0]!==args[0])throw Error('V56 unexpected road RNG bound '+args[0]+' expected '+JSON.stringify(entry));writeFileSync(path,JSON.stringify(q));return entry[1];}return actual(...args);};syncBuiltinESMExports();"),"src/server.mjs"], {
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
const rng=(srv,values)=>writeFileSync(join(srv.directory,"v56-rolls"),JSON.stringify(values));
const used=srv=>assert.deepEqual(JSON.parse(readFileSync(join(srv.directory,"v56-rolls"),"utf8")),[]);
const advance=(srv,ms)=>{const p=join(srv.directory,"v56-clock");writeFileSync(p,String(Number(readFileSync(p,"utf8"))+ms));};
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
 dbCall(srv,d=>{d.prepare("UPDATE characters SET money=300000000,town_id=0").run();
  for(const sku of skus){const existing=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' AND sku=?").get(sku);
   if(!existing){const rows=d.prepare("SELECT position,sku FROM retail_stock WHERE shop='depart1' ORDER BY position").all();const slot=rows.find(x=>!skus.includes(x.sku));assert.ok(slot);d.prepare("UPDATE retail_stock SET sku=?,remaining=10 WHERE shop='depart1' AND position=?").run(sku,slot.position);}
   else d.prepare("UPDATE retail_stock SET remaining=10 WHERE shop='depart1' AND position=?").run(existing.position);
  }});
 const purchased=new Map();
 for(const sku of skus){const x=await call("retail/buy",{shop:"depart1",sku,quantity:1,requestId:"v56_buy_"+sku});assert.equal(x.status,200,JSON.stringify(x.result));assert.ok(x.result.retailResult.paid>0);const v=x.result.roadTravel.choices.find(y=>y.sourceLine===x.result.retailResult.sourceLine);assert.ok(v);assert.equal(v.origin,"retail");purchased.set(sku,v);}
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

const ini=source("town_ini.cgi");assert.match(ini,/'ミグ25','0'/);
assert.match(lib,/\$matiidou_time2 = 5;/);assert.match(lib,/\$money -= 500;/);
const lostBranches=maker.split("if ($in{'maigo'} eq 'yes')");assert.equal(lostBranches.length,3);assert.ok(lostBranches[1].includes("$in{'town_no'} = $no_rand;"));assert.ok(!lostBranches[2].split("&event_happen;")[0].includes("$in{'town_no'} = $no_rand;"));
test("V56 zero-second original MiG: real paid source, pending secrecy, immediate arrival same clock, restart and replay",async()=>{
 let srv=await start("solo"),dir=srv.directory;try{
  const v=(await setup(srv,["legacy-393"])).get("legacy-393");
  assert.equal(v.name,"ミグ25");assert.equal(v.seconds,0);assert.equal(v.remaining,6);
  const call=(route,data)=>api(srv.url,route,data);
  const payload={toTownId:2,vehicleSourceLine:v.sourceLine,requestId:"v56_mig_zero"};
  const before=snapshot(srv);rng(srv,[[5,4],[10,9]]);
  const begun=await call("road/start",payload);assert.equal(begun.status,200,JSON.stringify(begun.result));used(srv);const trip=begun.result.roadStartResult;
  assert.equal(trip.replayed,false);assert.equal(trip.seconds,0);assert.equal(trip.arrivalAt,trip.startedAt);assert.equal(trip.pending,true);assert.equal(trip.toTownId,2);
  for(const key of ["accident","lost","rerouted","durabilityAfter"])assert.equal(Object.hasOwn(trip,key),false);
  const pending=snapshot(srv);assert.equal(pending.trips.length,1);assert.equal(pending.characters[0].town_id,0);
  assert.equal((await call("move",{townId:1})).status,400);assert.equal((await call("road/start",payload)).result.roadStartResult.replayed,true);assert.deepEqual(snapshot(srv),pending);
  await srv.stop({preserveData:true});srv=await start("solo",null,dir);
  const {replayed,...pendingTrip}=trip;assert.deepEqual((await call("state")).result.roadTravel.pending,pendingTrip);
  const arrived=await call("road/arrive",{tripId:trip.id});assert.equal(arrived.status,200,JSON.stringify(arrived.result));const done=arrived.result.roadArrivalResult;assert.equal(done.completedAt,trip.startedAt);assert.equal(done.pending,false);assert.equal(done.toTownId,2);assert.equal(done.accident,false);assert.equal(done.lost,false);assert.equal(done.rerouted,false);assert.equal(done.durabilityAfter,null);assert.deepEqual(done.exercise,{});
  const final=snapshot(srv);assert.equal(final.characters[0].town_id,2);assert.deepEqual(final.usage,before.usage);assert.deepEqual(final.items,before.items);assert.equal((await call("road/arrive",{tripId:trip.id})).result.roadArrivalResult.replayed,true);assert.equal((await call("road/start",payload)).result.roadStartResult.replayed,true);assert.deepEqual(snapshot(srv),final);used(srv);
  console.log("V56_ZERO "+JSON.stringify({actualHTTP:true,paid:true,sameClock:true,pending:true,restart:true,replay:true,controlled:true,human:false}));
 }finally{await srv.stop();}
});
test("V56 ordinary car accident without lost: only selected durable car decreases, destination unchanged",async()=>{
 const srv=await start("solo");try{const car=(await setup(srv,["legacy-331"])).get("legacy-331");
  const x=await runTrip(srv,{toTownId:1,vehicleSourceLine:car.sourceLine,requestId:"v56_accident_only"},[[5,4],[10,0]],7,{lost:false,rerouted:false,accident:true,toTownId:1,durabilityAfter:car.remaining-1,exercise:{}});
  assert.equal(x.final.usage.find(r=>r.source_line===car.sourceLine).remaining,car.remaining-1);assert.deepEqual(x.final.items,x.before.items);assert.equal(x.final.characters[0].money,x.before.characters[0].money);
  console.log("V56_ACCIDENT_ONLY "+JSON.stringify({actualHTTP:true,paid:true,debit:1,controlled:true,human:false}));
 }finally{await srv.stop();}
});
test("V56 ordinary car lost without accident: original destination and durability unchanged",async()=>{
 const srv=await start("solo");try{const car=(await setup(srv,["legacy-331"])).get("legacy-331");
  const x=await runTrip(srv,{toTownId:1,vehicleSourceLine:car.sourceLine,requestId:"v56_lost_only"},[[5,0],[10,9]],7,{lost:true,rerouted:false,accident:false,toTownId:1,durabilityAfter:null,exercise:{}});
  assert.deepEqual(x.final.usage,x.before.usage);assert.deepEqual(x.final.items,x.before.items);assert.equal(x.state.roadTravel.choices.find(r=>r.sourceLine===car.sourceLine).remaining,car.remaining);
  console.log("V56_LOST_ONLY "+JSON.stringify({actualHTTP:true,paid:true,controlled:true,human:false}));
 }finally{await srv.stop();}
});
test("V56 ordinary car accident+lost rerolls back to requested town, still reports reroute",async()=>{
 const srv=await start("solo");try{const car=(await setup(srv,["legacy-331"])).get("legacy-331");
  const x=await runTrip(srv,{toTownId:1,vehicleSourceLine:car.sourceLine,requestId:"v56_same_reroute"},[[5,0],[10,0],[4,1]],7,{lost:true,rerouted:true,accident:true,toTownId:1,durabilityAfter:car.remaining-1,exercise:{}});
  assert.equal(x.done.requestedToTownId,1);assert.equal(x.final.usage.find(r=>r.source_line===car.sourceLine).remaining,car.remaining-1);
  console.log("V56_SAME_REROUTE "+JSON.stringify({actualHTTP:true,paid:true,controlled:true,human:false}));
 }finally{await srv.stop();}
});
test("V56 bus with held roller: no accident/lost/training, actual fare once, replay/restart",async()=>{
 const srv=await start("solo");try{const roller=(await setup(srv,["legacy-338"])).get("legacy-338");assert.ok(roller);
  const x=await runTrip(srv,{toTownId:2,byBus:true,requestId:"v56_bus_roller"},[],5,{lost:false,rerouted:false,accident:false,toTownId:2,durabilityAfter:null,exercise:{},byBus:true,farePaid:500,vehicleName:"バス"});
  assert.equal(x.final.characters[0].money,x.before.characters[0].money-500);assert.equal(x.final.characters[0].stats_json,x.before.characters[0].stats_json);assert.deepEqual(x.final.usage,x.before.usage);assert.deepEqual(x.final.items,x.before.items);
  console.log("V56_BUS_ROLLER "+JSON.stringify({actualHTTP:true,paid:true,controlled:true,human:false}));
 }finally{await srv.stop();}
});
