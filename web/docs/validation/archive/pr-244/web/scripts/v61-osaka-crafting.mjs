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
  if(!existingDirectory){writeFileSync(join(directory,"v61-clock"),String(Date.UTC(2026,11,1,4)));writeFileSync(join(directory,"v61-roll"),"0");}
  const preload="import {readFileSync} from 'node:fs';import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module';Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v61-clock','utf8'));const original=crypto.randomInt;crypto.randomInt=function(...args){if(args.length===1&&new Error().stack.includes('/osaka-challenge-core.mjs')){const n=args[0];return n===4?Number(readFileSync(process.env.DATA_DIR+'/v61-roll','utf8')):0;}return original(...args);};syncBuiltinESMExports();";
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

const original=source("obatyan.cgi");
assert.ok(original.includes("ゲットアイテム<>おばちゃんの力"));
const items=[[239,1],[435,3],[382,1],[100,3]].map(([n,quantity])=>({sku:"legacy-"+n,quantity,f:goods[n-1]}));
const t0=Date.UTC(2026,11,1,4);
test("V61 Osaka actual prize acquisition plus paid materials -> four rare original recipes",async()=>{
 let srv=await start("multi",null,null,{OSAKA_NPC_POLICY:"auto"}),dir=srv.directory;
 try{
 const sql=(fn,write=false)=>{const db=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:!write});try{return fn(db);}finally{db.close();}};
 const a=await api(srv.url,"register",{username:"v61_actor",password:"v61-password"});assert.equal(a.status,200);const call=(path,data)=>api(srv.url,path,data,a.cookie);
 assert.equal((await call("character",{name:"大阪合成居民",gender:"other",stats:defaultStats()})).status,200);
 sql(d=>{const tiles=Array(192).fill("空地");tiles[0]="デパ";tiles[1]="合成";tiles[2]="おばちゃん";tiles[3]="おばちゃん強";storeTownMap(d,0,{tiles},"web-edited");d.prepare("UPDATE characters SET money=1000000,stats_json=?,body_energy=1000000,brain_energy=1000000").run(JSON.stringify(Object.fromEntries(Object.keys(defaultStats()).map(k=>[k,1000000]))));},true);
 const state=async()=>{const s=await call("state");assert.equal(s.status,200,JSON.stringify(s.result));return s.result;};
 const initial=await state();assert.equal(initial.osaka.catalogReady,true);assert.equal(initial.osaka.locations.strong,true);
 const snap=()=>sql(d=>Object.fromEntries(["osaka_battles","retail_purchases","legacy_inventory_items","legacy_item_usage","crafting_transactions"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
 assert.deepEqual(snap().legacy_inventory_items,[]);
 for(let i=0;i<2;i++){writeFileSync(join(dir,"v61-clock"),String(t0+i*5000));const request={mode:"strong",requestId:"v61_osaka_"+i};const b=await call("osaka/play",request);assert.equal(b.status,200,JSON.stringify(b.result));assert.equal(b.result.osakaResult.outcome,"win");assert.equal(b.result.osakaResult.prizeIndex,0);assert.equal(b.result.osakaResult.reward.name,"おばちゃんの力");assert.equal(b.result.osakaResult.reward.granted,true);const rows=snap();assert.equal(rows.osaka_battles.length,i+1);assert.equal(rows.legacy_inventory_items.find(x=>x.original_name==="おばちゃんの力").durability,(i+1)*5);assert.equal((await call("osaka/play",request)).result.osakaResult.replayed,true);assert.deepEqual(snap(),rows);}
 const afterAwards=snap();assert.equal(afterAwards.legacy_inventory_items.length,1);
 sql(d=>{const wanted=items.map(x=>x.sku);for(const {sku,quantity} of items){const found=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' AND sku=?").get(sku);if(found)d.prepare("UPDATE retail_stock SET remaining=? WHERE shop='depart1' AND sku=?").run(quantity,sku);else{const slot=d.prepare("SELECT position,sku FROM retail_stock WHERE shop='depart1' ORDER BY position").all().find(x=>!wanted.includes(x.sku));assert.ok(slot);d.prepare("UPDATE retail_stock SET sku=?,remaining=? WHERE shop='depart1' AND position=?").run(sku,quantity,slot.position);}}},true);
 let paid=0;
 for(const item of items){const p=await call("retail/buy",{shop:"depart1",sku:item.sku,quantity:item.quantity,payment:"cash",requestId:"v61_buy_"+item.sku});assert.equal(p.status,200,JSON.stringify(p.result));assert.equal(p.result.retailResult.paid,Number(item.f[17])*3*item.quantity);paid+=p.result.retailResult.paid;}
 const preCraft=await state(),money=preCraft.character.money;const remaining=new Map([["おばちゃんの力",10],...items.map(x=>[x.f[1],Number(x.f[21])*x.quantity])]);
 const receipts=[];
 for(const r of recipes.slice(7,11)){const opt=(await state()).crafting.recipes.find(x=>x.key===r.key);assert.ok(opt.maxBatches>=1,JSON.stringify(opt));assert.deepEqual(opt.ingredients.map(x=>[x.name,x.owned]),r.ingredients.map(x=>[x.name,remaining.get(x.name)]));const req={recipeKey:r.key,quantity:1,requestId:"v61_"+r.key};const p=await call("crafting/make",req);assert.equal(p.status,200,JSON.stringify(p.result));assert.equal(p.result.character.money,money);const out=p.result.craftingResult;assert.equal(out.name,r.name);assert.equal(out.fee,0);assert.equal(out.addedDurability,Number(r.f[21]));const rows=snap(),receipt=rows.crafting_transactions.at(-1),product=rows.legacy_inventory_items.find(x=>x.source_line===out.sourceLine);const expected=[...r.f];expected[1]=r.name;expected[30]=String(Math.floor(receipt.created_at/1000));assert.deepEqual(JSON.parse(product.raw_fields_json),expected);for(const ingredient of r.ingredients)remaining.set(ingredient.name,remaining.get(ingredient.name)-ingredient.quantity);for(const ingredient of r.ingredients)assert.equal(p.result.crafting.recipes.flatMap(x=>x.ingredients).find(x=>x.name===ingredient.name).owned,remaining.get(ingredient.name));assert.equal((await call("crafting/make",req)).result.craftingResult.replayed,true);assert.deepEqual(snap(),rows);receipts.push(req);}
 const final=snap();assert.equal(final.crafting_transactions.length,4);assert.equal(final.osaka_battles.length,2);assert.equal(final.retail_purchases.length,4);const award=final.legacy_inventory_items.find(x=>x.original_name==="おばちゃんの力");assert.equal(final.legacy_item_usage.find(x=>x.source_line===award.source_line).remaining,2);
 await srv.stop({preserveData:true});srv=await start("multi",null,dir,{OSAKA_NPC_POLICY:"auto"});for(const req of receipts)assert.equal((await call("crafting/make",req)).result.craftingResult.replayed,true);assert.deepEqual(snap(),final);
 console.log("V61_OSAKA_CRAFT "+JSON.stringify({actualHTTP:true,osakaWins:2,crafted:4,paidReceipts:4,paid,noInventoryInjection:true,controlledStats:true,controlledShelf:true,controlledClock:true,controlledOsakaRng:true,npcSource:initial.osaka.npcSource,remainingPower:2,restart:true,replay:true,human:false}));
 }finally{await srv.stop();}
});
