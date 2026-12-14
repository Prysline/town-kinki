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




const dbCall=(srv,fn,readOnly=false)=>{const db=new DatabaseSync(join(srv.directory,"solo.sqlite"),{readOnly});try{return fn(db);}finally{db.close();}};
const advance=(srv,ms)=>{const p=join(srv.directory,"v57-clock");writeFileSync(p,String(Number(readFileSync(p,"utf8"))+ms));};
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
 for(const sku of skus){const x=await call("retail/buy",{shop:"depart1",sku,quantity:5,requestId:"v57_buy_"+sku});assert.equal(x.status,200,JSON.stringify(x.result));assert.ok(x.result.retailResult.paid>0);const v=x.result.roadTravel.choices.find(y=>y.sourceLine===x.result.retailResult.sourceLine);assert.ok(v);assert.equal(v.origin,"retail");purchased.set(sku,v);}
 return purchased;
}
function snapshot(srv){return dbCall(srv,d=>({characters:d.prepare("SELECT town_id,stats_json,money FROM characters ORDER BY user_id").all(),trips:d.prepare("SELECT * FROM arcade_road_trips ORDER BY id").all(),usage:d.prepare("SELECT * FROM legacy_item_usage ORDER BY user_id,source_line").all(),items:d.prepare("SELECT * FROM legacy_inventory_items ORDER BY user_id,source_line").all()}),true);}

const ini=source("town_ini.cgi");assert.match(ini,/'カローラ','7'/);assert.match(ini,/\$ziko_kakuritu\s*=\s*'10'/);
async function sample(count,realTime){
 let srv=await start("solo",null,null,{V57_REAL_TIME:realTime?"1":"0"}),dir=srv.directory;
 try{
  const v=(await setup(srv,["legacy-331"])).get("legacy-331");assert.equal(v.name,"カローラ");assert.equal(v.seconds,7);assert.equal(v.remaining,45);
  const call=(route,data)=>api(srv.url,route,data);
  const purchases=dbCall(srv,d=>d.prepare("SELECT * FROM retail_purchases").all(),true);assert.equal(purchases.length,1);assert.equal(purchases[0].quantity,5);assert.equal(purchases[0].paid,15000000);assert.equal(purchases[0].source_line,v.sourceLine);
  const initial=snapshot(srv);let remaining=v.remaining;
  const seen={ordinary:0,accidentOnly:0,lostOnly:0,both:0,fromFourth:0};
  for(let i=0;i<count;i++){
   const pre=snapshot(srv),from=pre.characters[0].town_id,to=from===0?1:0,req={toTownId:to,vehicleSourceLine:v.sourceLine,requestId:"v57_sample_"+i};
   const wall=Date.now(),r=await call("road/start",req);assert.equal(r.status,200,JSON.stringify(r.result));const p=r.result.roadStartResult;
   assert.equal(p.seconds,7);assert.equal(p.pending,true);assert.equal(p.toTownId,to);assert.equal(p.fromTownId,from);assert.equal(p.replayed,false);assert.deepEqual(p.exercise,{});
   for(const key of ["accident","lost","rerouted","durabilityAfter"])assert.equal(Object.hasOwn(p,key),false);
   const pending=snapshot(srv);assert.equal(pending.trips.length,pre.trips.length+1);assert.equal(pending.characters[0].town_id,from);
   const duplicate=await call("road/start",req);assert.equal(duplicate.status,200);assert.equal(duplicate.result.roadStartResult.replayed,true);assert.deepEqual(snapshot(srv),pending);
   const premature=await call("road/arrive",{tripId:p.id});assert.equal(premature.status,400,JSON.stringify(premature.result));
   if(realTime){const state=await call("state");assert.equal(state.status,200);await delay(Math.max(0,p.arrivalAt-state.result.gameTimeMs)+150);}
   else advance(srv,p.seconds*1000+1);
   const arrived=await call("road/arrive",{tripId:p.id});assert.equal(arrived.status,200,JSON.stringify(arrived.result));
   const out=arrived.result.roadArrivalResult;assert.equal(out.pending,false);assert.equal(out.requestedToTownId,to);assert.equal(out.fromTownId,from);assert.equal(out.rerouted,out.lost&&out.accident);
   assert.equal(typeof out.accident,"boolean");assert.equal(typeof out.lost,"boolean");
   if(from===3){seen.fromFourth++;assert.equal(out.lost,false);}
   if(out.rerouted)assert.ok(Number.isInteger(out.toTownId)&&out.toTownId>=0&&out.toTownId<=3);else assert.equal(out.toTownId,to);
   if(out.accident){remaining--;assert.equal(out.durabilityAfter,remaining);}else assert.equal(out.durabilityAfter,null);
   seen[out.accident?(out.lost?"both":"accidentOnly"):(out.lost?"lostOnly":"ordinary")]++;
   const final=snapshot(srv);assert.equal(final.characters[0].town_id,out.toTownId);assert.equal(final.characters[0].money,initial.characters[0].money);assert.equal(final.characters[0].stats_json,initial.characters[0].stats_json);assert.deepEqual(final.items,initial.items);
   assert.equal(arrived.result.roadTravel.choices.find(x=>x.sourceLine===v.sourceLine).remaining,remaining);
   assert.equal(final.usage.find(x=>x.source_line===v.sourceLine)?.remaining??v.remaining,remaining);
   assert.equal((await call("road/arrive",{tripId:p.id})).result.roadArrivalResult.replayed,true);assert.deepEqual(snapshot(srv),final);
   if(realTime)assert.ok(Date.now()-wall>=p.seconds*1000,"actual wall clock travel");
   console.log("V57_TRIP "+JSON.stringify({realTime,i,from,requested:to,actual:out.toTownId,lost:out.lost,accident:out.accident,rerouted:out.rerouted,remaining,wallMs:Date.now()-wall}));
   if(i===Math.floor(count/2)){await srv.stop({preserveData:true});srv=await start("solo",null,dir,{V57_REAL_TIME:realTime?"1":"0"});assert.deepEqual(snapshot(srv),final);}
  }
  assert.equal(seen.ordinary+seen.accidentOnly+seen.lostOnly+seen.both,count);
  const missing=["ordinary","accidentOnly","lostOnly","both"].filter(k=>seen[k]===0);
  console.log("V57_NATURAL_RNG "+JSON.stringify({count,seen,missing,actualHTTP:true,realRng:true,realTime,controlledClock:!realTime,controlledShelf:true,controlledMoney:true,human:false,notProbabilityProof:true}));
 }finally{await srv.stop();}
}
test("V57 production RNG bounded 40 road journeys with controlled clock",async()=>sample(40,false));
test("V57 production RNG and actual wall time 3 road journeys",{timeout:120000},async()=>sample(3,true));
