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
  if(!existingDirectory){writeFileSync(join(directory,"v62-clock"),String(Date.UTC(2026,11,1,4)));writeFileSync(join(directory,"v62-roll"),"0");}
  const preload="import {readFileSync} from 'node:fs';import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module';Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v62-clock','utf8'));const original=crypto.randomInt;crypto.randomInt=function(...args){if(args.length===1&&new Error().stack.includes('/arcade-treasure.mjs')){const n=args[0];if(n!==38)throw Error('unexpected gold RNG bound '+n);return Number(readFileSync(process.env.DATA_DIR+'/v62-roll','utf8'));}return original(...args);};syncBuiltinESMExports();";
  const child=spawn(process.execPath,["--import","data:text/javascript,"+encodeURIComponent(preload),"src/server.mjs"],{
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




import {storeTownMap} from "../src/town-storage.mjs";
import {decodeLegacyText} from "../src/engine.mjs";
const source=name=>decodeLegacyText(readFileSync(resolve(root,"../"+name)));
const goods=source("dat_dir/syouhin.cgi").split(/\r?\n/).map(line=>line.split("<>"));

const recipes=source("dat_dir/gousei.cgi").trim().split(/\r?\n/).map((line,i)=>{const f=line.split("<>").slice(0,33),[name,formula]=f[1].split("=");return {key:"craft-"+(i+1),name,f,ingredients:formula.split("+").map(p=>{const [name,quantity]=p.split(":");return {name,quantity:Number(quantity)};})};});
assert.equal(recipes.length,12);assert.equal(recipes[5].name,"アイスクリーム");


const goldPool=source("dat_dir/otakara.cgi").split(/\r?\n/).map(x=>x.split("<>")).filter(x=>x[0]==="金の箱");
assert.equal(goldPool.length,39);const gold=goldPool[0];assert.equal(gold[1],"金塊");assert.equal(gold[9],"ステータス");assert.equal(Number(gold[17]),50000000);assert.ok([2,3,4,5,6,7,8,10,11,12,13,14,15,16,18,19,20].every(i=>gold[i]==="0"));
const migIndex=goldPool.findIndex(x=>x[1]==="ミグ25");assert.equal(migIndex,7);assert.equal(goldPool[migIndex][21],"6");
assert.ok(source("otakara.cgi").includes('if ($syo_kouka ne "無"'));assert.ok(source("otakara.cgi").includes('&takara_sutetasu;'));assert.ok(source("otakara.cgi").includes('if ($print_messe eq "")'));assert.ok(source("otakara.cgi").includes('$money += $syo_nedan;'));
assert.ok(!goods.some(x=>x[1]==="金塊"));assert.deepEqual(recipes[11].ingredients,[{name:"金塊",quantity:5},{name:"ミグ25",quantity:5}]);
test("V62 gold box five actual cash awards and MiG inventory: pure gold MiG recipe unavailable without gold inventory",async()=>{
 let srv=await start("solo"),dir=srv.directory;
 try{
 const sql=(fn,write=false)=>{const db=new DatabaseSync(join(dir,"solo.sqlite"),{readOnly:!write});try{return fn(db);}finally{db.close();}};
 const call=(path,data)=>api(srv.url,path,data);assert.equal((await call("character",{name:"金塊來源居民",gender:"other",stats:defaultStats()})).status,200);
 for(const [column,symbol] of [[0,"ゲーセン"],[1,"合成"]])assert.equal((await call("map/tile",{row:0,column,symbol})).status,200);
 sql(d=>d.prepare("UPDATE characters SET money=3000000").run(),true);
 const snap=()=>sql(d=>({money:d.prepare("SELECT money FROM characters").get().money,...Object.fromEntries(["arcade_treasure_rounds","legacy_inventory_items","legacy_item_usage","crafting_transactions"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))}));
 const t0=Date.UTC(2026,11,1,4),requests=[];
 for(let i=0;i<5;i++){writeFileSync(join(dir,"v62-clock"),String(t0+i*300000));const before=snap(),req={boxKey:"gold",requestId:"v62_gold_"+i};const p=await call("arcade/treasure/open",req);assert.equal(p.status,200,JSON.stringify(p.result));const r=p.result.treasureResult;assert.equal(r.itemName,"金塊");assert.equal(r.kind,"status");assert.equal(r.rewardCash,50000000);assert.equal(r.price,2500000);assert.equal(r.sourceLine,null);assert.equal(p.result.character.money,before.money+47500000);const after=snap();assert.deepEqual(after.legacy_inventory_items,[]);assert.equal(after.arcade_treasure_rounds.length,i+1);assert.equal((await call("arcade/treasure/open",req)).result.treasureResult.replayed,true);assert.deepEqual(snap(),after);requests.push(req);}
 writeFileSync(join(dir,"v62-clock"),String(t0+5*300000));writeFileSync(join(dir,"v62-roll"),String(migIndex));const req={boxKey:"gold",requestId:"v62_mig_draw"};const p=await call("arcade/treasure/open",req);assert.equal(p.status,200,JSON.stringify(p.result));const r=p.result.treasureResult;assert.equal(r.itemName,"ミグ25");assert.equal(r.kind,"inventory");assert.ok(r.sourceLine);const formula=p.result.crafting.recipes.find(x=>x.key==="craft-12");assert.deepEqual(formula.ingredients.map(x=>[x.name,x.owned,x.quantity]),[["金塊",0,5],["ミグ25",6,5]]);assert.equal(formula.maxBatches,0);const before=snap();assert.equal((await call("crafting/make",{recipeKey:"craft-12",quantity:1,requestId:"v62_gold_mig"})).status,400);assert.deepEqual(snap(),before);assert.equal(before.arcade_treasure_rounds.length,6);assert.equal(before.legacy_inventory_items.length,1);
 await srv.stop({preserveData:true});srv=await start("solo",null,dir);for(const x of [...requests,req])assert.equal((await call("arcade/treasure/open",x)).result.treasureResult.replayed,true);assert.deepEqual(snap(),before);
 console.log("V62_GOLD_SOURCE "+JSON.stringify({actualHTTP:true,goldDraws:5,cashPerGold:50000000,goldInventory:0,migInventory:6,recipe12Available:false,controlledRng:true,controlledClock:true,controlledInitialCash:true,noInventoryInjection:true,restart:true,replay:true,human:false,otherGoldSourcesUnresolved:true}));
 }finally{await srv.stop();}
});
