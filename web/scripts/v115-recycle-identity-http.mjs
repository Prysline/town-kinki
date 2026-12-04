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





const t0=Date.UTC(2026,11,1,4);
const clock=(srv,t)=>writeFileSync(join(srv.directory,"v57-clock"),String(t));
function snap(srv){const db=new DatabaseSync(join(srv.directory,"solo.sqlite"),{readOnly:true});try{
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 return {characters:db.prepare("SELECT user_id,money,bank FROM characters ORDER BY user_id").all(),...Object.fromEntries(["retail_purchases","legacy_inventory_items","legacy_item_usage","recycle_listings","recycle_transactions"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))};
}finally{db.close();}}
test("V115 real HTTP recycle sell-buy-sell-buy: old receipt must not identify the new item after legal deletion",{timeout:90000},async()=>{
 let srv=await start("solo"),dir=srv.directory;try{
 const call=(p,b)=>api(srv.url,p,b);
 assert.equal((await call("character",{name:"回收身份居民",gender:"other",stats:defaultStats()})).status,200);
 for(const [column,symbol] of [[0,"自販機"],[1,"リサイ"]])assert.equal((await call("map/tile",{row:0,column,symbol})).status,200);
 const initial=await call("state");assert.equal(initial.status,200);
 const product=initial.result.vendingGoods.find(x=>x.unit==="回"&&x.price>0&&x.price<=1000&&x.stock>=1);assert.ok(product,"setup: actual vending shelf contains an affordable count-based item");
 const purchase={shop:"vending",sku:product.sku,quantity:1,requestId:"v115_recycle_legal_purchase"};
 const bought=await call("retail/buy",purchase);assert.equal(bought.status,200,JSON.stringify(bought.result));const line=bought.result.retailResult.sourceLine;
 const retail=snap(srv);assert.equal(retail.legacy_inventory_items.length,1);assert.equal(retail.retail_purchases.length,1);assert.equal(retail.legacy_inventory_items[0].source_line,line);
 const sell1={sourceLine:line,requestId:"v115_recycle_sell_1"};
 assert.equal((await call("recycle/sell",sell1)).status,400);assert.deepEqual(snap(srv),retail);
 clock(srv,t0+1800001);const ready=(await call("state")).result.recycleSellable.find(x=>x.sourceLine===line);assert.equal(ready.canSell,true);
 const sold=await call("recycle/sell",sell1);assert.equal(sold.status,200,JSON.stringify(sold.result));assert.equal(sold.result.recycleResult.amount,ready.payout);assert.deepEqual(snap(srv).legacy_inventory_items,[]);
 const listing1=sold.result.recycleListings[0];assert.equal(listing1.name,product.name);
 const buy1={listingId:listing1.id,requestId:"v115_recycle_buy_1"};const b1=await call("recycle/buy",buy1);assert.equal(b1.status,200,JSON.stringify(b1.result));assert.equal(b1.result.recycleResult.amount,-listing1.price);const oldLine=b1.result.recycleResult.sourceLine;
 const first=snap(srv),oldItem=first.legacy_inventory_items[0];assert.equal(oldItem.source_line,oldLine);assert.equal(oldItem.original_id,"__web_recycle__");assert.notEqual(oldItem.id,retail.legacy_inventory_items[0].id);
 const sell2={sourceLine:oldLine,requestId:"v115_recycle_sell_2"};assert.equal((await call("recycle/sell",sell2)).status,400);assert.deepEqual(snap(srv),first);
 clock(srv,t0+3600002);const secondReady=(await call("state")).result.recycleSellable.find(x=>x.sourceLine===oldLine);assert.equal(secondReady.canSell,true);
 const s2=await call("recycle/sell",sell2);assert.equal(s2.status,200,JSON.stringify(s2.result));assert.equal(s2.result.recycleResult.amount,secondReady.payout);assert.deepEqual(snap(srv).legacy_inventory_items,[]);
 const listing2=s2.result.recycleListings[0];assert.notEqual(listing1.id,listing2.id);assert.equal(listing2.name,product.name);
 const buy2={listingId:listing2.id,requestId:"v115_recycle_buy_2"};const b2=await call("recycle/buy",buy2);assert.equal(b2.status,200,JSON.stringify(b2.result));const newLine=b2.result.recycleResult.sourceLine;const final=snap(srv);const newItem=final.legacy_inventory_items[0];
 assert.notEqual(newItem.id,oldItem.id);assert.equal(newItem.source_line,newLine);assert.equal(final.recycle_transactions.length,4);assert.equal(final.recycle_listings.length,2);assert.ok(final.recycle_listings.every(x=>x.status==="sold"));
 assert.equal(final.characters[0].money,retail.characters[0].money+ready.payout-listing1.price+secondReady.payout-listing2.price);
 await srv.stop({preserveData:true});srv=await start("solo",null,dir);assert.deepEqual(snap(srv),final);
 for(const [p,req,expectedLine] of [["sell",sell1,line],["buy",buy1,oldLine],["sell",sell2,oldLine],["buy",buy2,newLine]]){const z=await call("recycle/"+p,req);assert.equal(z.status,200,JSON.stringify(z.result));assert.equal(z.result.recycleResult.replayed,true);assert.equal(z.result.recycleResult.sourceLine,expectedLine);assert.deepEqual(snap(srv),final);}
 console.log("V115_RECYCLE_IDENTITY "+JSON.stringify({sku:product.sku,initialLine:line,oldLine,newLine,oldItemId:oldItem.id,newItemId:newItem.id,oldReceiptAliasesNew:oldLine===newLine,actualHTTP:true,legalPurchase:true,legalRemoval:true,controlledClock:true,realShelfRng:true,noInventoryInjection:true,noMoneyInjection:true,processRestart:true,replay:true,human:false}));
 assert.notEqual(newLine,oldLine,"committed old recycle receipt must not alias newly purchased item");
 }finally{await srv.stop();}
});
