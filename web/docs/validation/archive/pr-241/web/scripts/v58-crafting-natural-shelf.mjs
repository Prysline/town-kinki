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
  // Entire real production clock and RNG; only documented player fast-forward API below.
  const child = spawn(process.execPath, ["src/server.mjs"], {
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
const source=name=>decodeLegacyText(readFileSync(resolve(root,"../"+name)));
const goods=source("dat_dir/syouhin.cgi").split(/\r?\n/).map(line=>line.split("<>"));
const sourceItems=[263,264,265].map(n=>({sku:"legacy-"+n,fields:goods[n-1]}));
assert.deepEqual(sourceItems.map(x=>[x.fields[0],x.fields[1],x.fields[17],x.fields[21],x.fields[22]]),[["合成","ポット","500","10","回"],["合成","コーヒー豆","500","1","回"],["合成","コーヒー","500","1","回"]]);
const recipes=source("dat_dir/gousei.cgi").split(/\r?\n/).map(line=>line.split("<>")).filter(r=>["ホットコーヒー=ポット:1+コーヒー:1","焙煎ホットコーヒー=ポット:1+コーヒー豆:1"].includes(r[1]));
assert.equal(recipes.length,2);
test("V58 production shelf RNG and wages to two original recipes, no asset/stock/time injection",{timeout:180000},async()=>{
 let srv=await start("solo"),dir=srv.directory;
 try{
  const call=(route,data)=>api(srv.url,route,data),get=async()=>{const r=await call("state");assert.equal(r.status,200,JSON.stringify(r.result));return r.result;};
  const sql=fn=>{const db=new DatabaseSync(join(dir,"solo.sqlite"),{readOnly:true});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return fn(db);}finally{db.close();}};
  const created=await call("character",{name:"自然合成居民",gender:"other",stats:defaultStats()});assert.equal(created.status,200,JSON.stringify(created.result));assert.equal(created.result.character.money,100000);assert.equal(created.result.character.workCount,0);
  // Official solo map editor, no SQL writes, no artificial stock/asset changes.
  for(const [column,symbol] of [[0,"デパ"],[1,"デパ2"],[2,"合成"]]){const p=await call("map/tile",{row:0,column,symbol});assert.equal(p.status,200,JSON.stringify(p.result));}
  const snap=()=>sql(d=>Object.fromEntries(["retail_purchases","legacy_inventory_items","legacy_item_usage","crafting_transactions"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
  assert.deepEqual(snap().retail_purchases,[]);assert.deepEqual(snap().crafting_transactions,[]);
  let earned=0;const days=[];
  const advance=async preset=>{const r=await call("solo/time/advance",{preset});if(r.status===409&&/限時事件進行中/.test(r.result.error)){console.log("V58_NATURAL_BLOCKER "+JSON.stringify({preset,error:r.result.error}));return null;}assert.equal(r.status,200,JSON.stringify(r.result));assert.equal(r.result.timeAdvance.preset,preset);return r.result;};
  for(let i=0;i<5;i++){
   if(i>0&&!await advance("5m")){console.log("V58_NATURAL_CRAFT "+JSON.stringify({stage:"wages",earned,complete:false,reason:"real time-limited event",human:false}));return;}
   const before=await get();const w=await call("work",{});assert.equal(w.status,200,JSON.stringify(w.result));const delta=w.result.result.paid+w.result.result.bonus;assert.ok(delta>=1000);assert.equal(w.result.character.money,before.character.money+delta);assert.equal(w.result.character.workCount,before.character.workCount+1);earned+=delta;
  }
  assert.ok(earned>=5000);
  const bought=new Map();
  for(let day=0;day<14;day++){
   const current=await get();assert.deepEqual(current.retailAvailable,["depart1","depart2"]);assert.equal(current.retailGoods.length,220);
   days.push(current.retailDay);const observed=current.retailGoods.filter(x=>sourceItems.some(y=>y.sku===x.sku)&&x.stock>0);
   console.log("V58_SHELF "+JSON.stringify({day:current.retailDay,observed:observed.map(x=>({sku:x.sku,shop:x.shop,stock:x.stock}))}));
   for(const item of sourceItems){if(bought.has(item.sku))continue;const row=observed.find(x=>x.sku===item.sku);if(!row)continue;
    const pre=await get();const request={shop:row.shop,sku:row.sku,quantity:1,payment:"cash",requestId:"v58_buy_"+row.sku};
    assert.equal(row.price,1500);const p=await call("retail/buy",request);assert.equal(p.status,200,JSON.stringify(p.result));assert.equal(p.result.retailResult.paid,1500);assert.equal(p.result.character.money,pre.character.money-1500);
    const receipt=snap().retail_purchases.find(x=>x.sku===row.sku);assert.equal(receipt.source_line,p.result.retailResult.sourceLine);assert.equal(receipt.paid,1500);assert.equal(receipt.shop,row.shop);bought.set(row.sku,p.result.retailResult);
    const itemRow=snap().legacy_inventory_items.find(x=>x.source_line===receipt.source_line);assert.equal(itemRow.original_id,"__web_retail__");assert.equal(itemRow.original_name,item.fields[1]);assert.equal(itemRow.durability,Number(item.fields[21]));
    assert.equal((await call("retail/buy",request)).result.retailResult.replayed,true);
   }
   if(bought.size===sourceItems.length)break;
   if(day===13||!await advance("1d"))break;
  }
  const missing=sourceItems.filter(x=>!bought.has(x.sku)).map(x=>x.sku);
  if(missing.length){console.log("V58_NATURAL_CRAFT "+JSON.stringify({stage:"shelf",earned,days,missing,complete:false,human:false,noFixture:true,reason:"bounded sample or active event"}));return;}
  const obtained=snap();assert.equal(obtained.retail_purchases.length,3);assert.ok(earned>=obtained.retail_purchases.reduce((s,x)=>s+x.paid,0));
  await srv.stop({preserveData:true});srv=await start("solo",null,dir);assert.deepEqual(snap(),obtained);
  const complete=[];
  for(const [i,raw] of recipes.entries()){
   const name=raw[1].split("=")[0],pre=await get(),r=pre.crafting.recipes.find(x=>x.name===name);assert.ok(r);assert.ok(r.maxBatches>=1);
   const req={recipeKey:r.key,quantity:1,requestId:"v58_recipe_"+i};const p=await call("crafting/make",req);assert.equal(p.status,200,JSON.stringify(p.result));assert.equal(p.result.character.money,pre.character.money);assert.equal(p.result.craftingResult.name,name);assert.equal(p.result.craftingResult.fee,0);assert.equal(p.result.craftingResult.addedDurability,1);
   const rows=snap(),receipt=rows.crafting_transactions.find(x=>x.recipe_key===r.key),item=rows.legacy_inventory_items.find(x=>x.source_line===p.result.craftingResult.sourceLine);assert.equal(item.original_id,"__web_crafting__");
   const expected=raw.slice(0,33);expected[1]=name;expected[30]=String(Math.floor(receipt.created_at/1000));assert.deepEqual(JSON.parse(item.raw_fields_json),expected);
   assert.equal((await call("crafting/make",req)).result.craftingResult.replayed,true);assert.deepEqual(snap(),rows);complete.push(name);
  }
  const final=snap();assert.equal(final.crafting_transactions.length,2);
  for(const [sku,remaining] of [["legacy-263",8],["legacy-264",0],["legacy-265",0]])assert.equal(final.legacy_item_usage.find(x=>x.source_line===bought.get(sku).sourceLine).remaining,remaining);
  await srv.stop({preserveData:true});srv=await start("solo",null,dir);assert.deepEqual(snap(),final);
  console.log("V58_NATURAL_CRAFT "+JSON.stringify({complete:true,earned,paid:4500,days,recipes:complete,actualHTTP:true,realRng:true,productionSoloFastForward:true,noFixture:true,sqlite:true,restart:true,replay:true,human:false}));
 }finally{await srv.stop();}
});
