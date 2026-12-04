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





const ini=readFileSync(resolve(root,"../town_lib.pl"),"utf8");
assert.match(ini,/\$matiidou_time2 = 5;/);
assert.match(ini,/\$money -= 500;/);
const snapshot=srv=>{const db=new DatabaseSync(join(srv.directory,"multi.sqlite"),{readOnly:true});try{
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 return {characters:db.prepare("SELECT user_id,town_id,money,bank,stats_json FROM characters ORDER BY user_id").all(),trips:db.prepare("SELECT * FROM arcade_road_trips ORDER BY id").all(),usage:db.prepare("SELECT * FROM legacy_item_usage ORDER BY user_id,source_line").all(),items:db.prepare("SELECT * FROM legacy_inventory_items ORDER BY user_id,source_line").all()};
}finally{db.close();}};
test("V115 multi road bus: legal registration, real wall clock, own fare and trip, restart and replay",{timeout:90000},async()=>{
 let srv=await start("multi",null,null,{V57_REAL_TIME:"1"});const dir=srv.directory;
 try{
 const actors=[];for(const i of [1,2]){
   const credentials={username:"v115_road_"+i,password:"v115-road-password-"+i};
   const a=await api(srv.url,"register",credentials);assert.equal(a.status,200,JSON.stringify(a.result));assert.ok(a.cookie);
   const c=await api(srv.url,"character",{name:"公路居民"+i,gender:"other",stats:defaultStats()},a.cookie);assert.equal(c.status,200,JSON.stringify(c.result));actors.push({credentials,cookie:a.cookie});
 }
 const call=(i,p,b)=>api(srv.url,p,b,actors[i].cookie);
 const initial=snapshot(srv);assert.equal(initial.characters.length,2);assert.deepEqual(initial.trips,[]);assert.ok(initial.characters.every(c=>c.money>=500&&c.town_id===0));
 const request={toTownId:1,byBus:true,requestId:"v115_shared_bus"}, startedWall=Date.now();
 const a=await call(0,"road/start",request);assert.equal(a.status,200,JSON.stringify(a.result));
 const aTrip=a.result.roadStartResult;assert.equal(aTrip.seconds,5);assert.equal(aTrip.farePaid,500);assert.equal(aTrip.pending,true);assert.equal(aTrip.replayed,false);
 const aOnly=snapshot(srv);assert.equal(aOnly.characters[0].money,initial.characters[0].money-500);assert.deepEqual(aOnly.characters[1],initial.characters[1]);
 const early=await call(0,"road/arrive",{tripId:aTrip.id});assert.equal(early.status,400,JSON.stringify(early.result));assert.deepEqual(snapshot(srv),aOnly);
 const b=await call(1,"road/start",request);assert.equal(b.status,200,JSON.stringify(b.result));const bTrip=b.result.roadStartResult;
 assert.notEqual(aTrip.id,bTrip.id);assert.equal(bTrip.seconds,5);assert.equal(bTrip.farePaid,500);assert.equal(bTrip.pending,true);assert.equal(bTrip.replayed,false);
 for(const t of [aTrip,bTrip]){assert.equal(t.toTownId,1);assert.equal(t.fromTownId,0);assert.deepEqual(t.exercise,{});for(const k of ["accident","lost","rerouted","durabilityAfter"])assert.equal(Object.hasOwn(t,k),false);}
 const pending=snapshot(srv);assert.equal(pending.trips.length,2);assert.deepEqual(pending.characters.map(c=>c.money),initial.characters.map(c=>c.money-500));assert.deepEqual(pending.characters.map(c=>c.town_id),[0,0]);
 for(const i of [0,1]){assert.equal((await call(i,"road/start",request)).result.roadStartResult.replayed,true);const bad=await call(i,"road/start",{...request,toTownId:2});assert.equal(bad.status,400,JSON.stringify(bad.result));}
 assert.equal((await call(1,"road/arrive",{tripId:aTrip.id})).status,400);assert.equal((await call(0,"road/arrive",{tripId:bTrip.id})).status,400);assert.equal((await api(srv.url,"road/arrive",{tripId:aTrip.id})).status,401);
 assert.deepEqual(snapshot(srv),pending);
 await srv.stop({preserveData:true});srv=await start("multi",null,dir,{V57_REAL_TIME:"1"});
 for(const i of [0,1]){const logged=await api(srv.url,"login",actors[i].credentials);assert.equal(logged.status,200,JSON.stringify(logged.result));actors[i].cookie=logged.cookie;assert.ok(logged.cookie);const s=await call(i,"state");assert.equal(s.status,200);const {replayed,...t}=i===0?aTrip:bTrip;assert.deepEqual(s.result.roadTravel.pending,t);}
 assert.deepEqual(snapshot(srv),pending);
 const clock=await call(1,"state");assert.equal(clock.status,200);assert.ok(Number.isFinite(clock.result.gameTimeMs));await delay(Math.max(0,Math.max(aTrip.arrivalAt,bTrip.arrivalAt)-clock.result.gameTimeMs)+150);
 assert.equal((await call(1,"road/arrive",{tripId:aTrip.id})).status,400);assert.deepEqual(snapshot(srv),pending);
 const doneA=await call(0,"road/arrive",{tripId:aTrip.id});assert.equal(doneA.status,200,JSON.stringify(doneA.result));const afterA=snapshot(srv);assert.deepEqual(afterA.characters[1],pending.characters[1]);assert.equal((await call(1,"state")).result.roadTravel.pending.id,bTrip.id);
 const doneB=await call(1,"road/arrive",{tripId:bTrip.id});assert.equal(doneB.status,200,JSON.stringify(doneB.result));for(const x of [doneA,doneB]){const t=x.result.roadArrivalResult;assert.equal(t.pending,false);assert.equal(t.toTownId,1);assert.equal(t.farePaid,500);assert.equal(t.accident,false);assert.equal(t.lost,false);assert.equal(t.rerouted,false);assert.equal(t.durabilityAfter,null);assert.deepEqual(t.exercise,{});}
 const final=snapshot(srv);assert.deepEqual(final.characters.map(c=>c.town_id),[1,1]);assert.deepEqual(final.characters.map(c=>c.money),initial.characters.map(c=>c.money-500));assert.deepEqual(final.characters.map(c=>[c.bank,c.stats_json]),initial.characters.map(c=>[c.bank,c.stats_json]));assert.deepEqual(final.items,initial.items);assert.deepEqual(final.usage,initial.usage);assert.equal(final.trips.length,2);
 for(const i of [0,1]){assert.equal((await call(i,"road/arrive",{tripId:i===0?aTrip.id:bTrip.id})).result.roadArrivalResult.replayed,true);assert.equal((await call(i,"road/start",request)).result.roadStartResult.replayed,true);}
 assert.deepEqual(snapshot(srv),final);assert.ok(Date.now()-startedWall>=5000);
 console.log("V115_MULTI_ROAD "+JSON.stringify({actualHTTP:true,realWallClock:true,realRng:true,busRngNotNeeded:true,legalRegistration:true,fixture:false,human:false,actors:2,sameRequestId:true,foreignArrivalDenied:true,unauthenticatedDenied:true,earlyDenied:true,processRestart:true,replay:true,fares:[500,500],wallMs:Date.now()-startedWall}));
 }finally{await srv.stop();}
});
