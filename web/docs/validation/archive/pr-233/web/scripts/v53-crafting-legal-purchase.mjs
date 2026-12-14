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
  if(!existingDirectory)writeFileSync(join(directory,"v53-clock"),String(Date.UTC(2026,11,1,4)));
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync} from 'node:fs'; Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v53-clock','utf8')); Math.random=()=>0.5;"),"src/server.mjs"], {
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
const recipe=source("dat_dir/gousei.cgi").split(/\r?\n/).map(line=>line.split("<>")).find(r=>r[1]==="アイスコーヒー=冷蔵庫:1+コーヒー:1");
assert.ok(recipe);assert.equal(recipe[21],"1");assert.equal(recipe[22],"回");
const sourceItems=[262,265].map(n=>({sku:"legacy-"+n,fields:goods[n-1]}));
assert.deepEqual(sourceItems.map(x=>[x.fields[0],x.fields[1],x.fields[21],x.fields[22]]),[["合成","冷蔵庫","15","回"],["合成","コーヒー","1","回"]]);
assert.match(source("command.pl"),/if\s*\(\$syo_syubetu eq "食"\)\{next;\}/);
const t0=Date.UTC(2026,11,1,4);
test("V53 real legal source purchases then original crafting via authenticated HTTP, exact receipts, isolation, rollback, restart",async()=>{
 let srv=await start("multi"),dir=srv.directory;
 try{
  const sql=(fn,write=false)=>{const db=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:!write});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return fn(db);}finally{db.close();}};
  const actors=[];for(const i of [1,2]){const a=await api(srv.url,"register",{username:"v53_actor_"+i,password:"v53-password-"+i});assert.equal(a.status,200);assert.equal((await api(srv.url,"character",{name:"合成居民"+i,gender:"other",stats:defaultStats()},a.cookie)).status,200);actors.push(a);}
  const [a,b]=actors,call=(who,path,data)=>api(srv.url,path,data,who.cookie),state=async who=>{const r=await call(who,"state");assert.equal(r.status,200,JSON.stringify(r.result));return r.result;};
  sql(d=>{const tiles=Array(192).fill("空地");tiles[0]="デパ";tiles[1]="合成";storeTownMap(d,0,{tiles},"web-edited");d.prepare("UPDATE characters SET money=1000000,town_id=0").run();},true);
  const initial=await state(a),r=initial.crafting.recipes.find(x=>x.name==="アイスコーヒー");assert.ok(r);assert.equal(r.maxBatches,0);
  const buyRequests=sourceItems.map(x=>({shop:"depart1",sku:x.sku,quantity:1,payment:"cash",requestId:"v53_buy_"+x.sku}));
  // Controlled shelf placement only. Original stock=0 is clamped to 1 by original depart_gamen.
  // No inventory, purchase receipt or crafting output inserted by the harness.
  sql(d=>{const wanted=sourceItems.map(x=>x.sku);for(const sku of wanted){const found=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' AND sku=?").get(sku);
    if(found)d.prepare("UPDATE retail_stock SET remaining=1 WHERE shop='depart1' AND sku=?").run(sku);
    else{const replace=d.prepare("SELECT position,sku FROM retail_stock WHERE shop='depart1' ORDER BY position").all().find(x=>!wanted.includes(x.sku));assert.ok(replace);d.prepare("UPDATE retail_stock SET sku=?,remaining=1 WHERE shop='depart1' AND position=?").run(sku,replace.position);}
  }},true);
  const snap=()=>sql(d=>({wallet:d.prepare("SELECT user_id,money FROM characters ORDER BY user_id").all(),...Object.fromEntries(["retail_stock","retail_purchases","legacy_inventory_items","legacy_item_usage","crafting_transactions"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))}));
  const before=snap();assert.deepEqual(before.retail_purchases,[]);assert.deepEqual(before.legacy_inventory_items,[]);
  const bought=[];for(const [i,request] of buyRequests.entries()){const response=await call(a,"retail/buy",request);assert.equal(response.status,200,JSON.stringify(response.result));const result=response.result.retailResult;assert.equal(result.paid,Number(sourceItems[i].fields[17])*3);assert.equal(result.replayed,false);bought.push(result);}
  const paid=snap();assert.equal(paid.retail_purchases.length,2);assert.equal(paid.legacy_inventory_items.length,2);assert.equal(paid.wallet[0].money,before.wallet[0].money-bought.reduce((sum,v)=>sum+v.paid,0));assert.equal(paid.wallet[1].money,before.wallet[1].money);
  for(const [i,v] of bought.entries()){const receipt=paid.retail_purchases.find(x=>x.sku===v.sku),item=paid.legacy_inventory_items.find(x=>x.source_line===v.sourceLine);assert.equal(receipt.user_id,1);assert.equal(receipt.source_line,v.sourceLine);assert.equal(receipt.paid,v.paid);assert.equal(item.original_id,"__web_retail__");assert.equal(item.original_name,sourceItems[i].fields[1]);assert.equal(item.durability,Number(sourceItems[i].fields[21]));assert.equal(JSON.parse(item.raw_fields_json).length,33);assert.equal(paid.retail_stock.find(x=>x.shop==="depart1"&&x.sku===v.sku).remaining,0);assert.equal((await call(a,"retail/buy",buyRequests[i])).result.retailResult.replayed,true);}
  assert.deepEqual(snap(),paid);
  const ready=(await state(a)).crafting.recipes.find(x=>x.key===r.key);assert.equal(ready.maxBatches,1);assert.deepEqual(ready.ingredients.map(x=>[x.name,x.owned]),[["冷蔵庫",15],["コーヒー",1]]);
  const request={recipeKey:r.key,quantity:1,requestId:"v53_craft_01"};
  assert.equal((await call(b,"crafting/make",request)).status,400);assert.equal((await call(a,"crafting/make",{...request,quantity:2})).status,400);assert.deepEqual(snap(),paid);
  sql(d=>d.exec("CREATE TRIGGER v53_fault BEFORE INSERT ON crafting_transactions BEGIN SELECT RAISE(ABORT,'v53 craft receipt fault'); END;"),true);
  try{const fail=await call(a,"crafting/make",request);assert.equal(fail.status,400);assert.match(fail.result.error,/v53 craft receipt fault/);assert.deepEqual(snap(),paid);}finally{sql(d=>d.exec("DROP TRIGGER v53_fault"),true);}
  const crafted=await call(a,"crafting/make",request);assert.equal(crafted.status,200,JSON.stringify(crafted.result));const out=crafted.result.craftingResult;assert.equal(out.name,"アイスコーヒー");assert.equal(out.addedDurability,1);assert.equal(out.fee,0);
  const final=snap();assert.deepEqual(final.wallet,paid.wallet);assert.deepEqual(final.retail_purchases,paid.retail_purchases);assert.equal(final.crafting_transactions.length,1);assert.equal(final.legacy_item_usage.find(x=>x.source_line===bought[0].sourceLine).remaining,14);assert.equal(final.legacy_item_usage.find(x=>x.source_line===bought[1].sourceLine).remaining,0);
  const product=final.legacy_inventory_items.find(x=>x.source_line===out.sourceLine);assert.equal(product.original_id,"__web_crafting__");assert.equal(product.durability,1);const raw=JSON.parse(product.raw_fields_json);const expected=recipe.slice(0,33);expected[1]="アイスコーヒー";expected[30]=String(t0/1000);assert.deepEqual(raw,expected);
  assert.equal((await call(a,"crafting/make",request)).result.craftingResult.replayed,true);assert.equal((await call(a,"crafting/make",{...request,quantity:2})).status,400);assert.deepEqual(snap(),final);
  await srv.stop({preserveData:true});srv=await start("multi",null,dir);assert.equal((await call(a,"crafting/make",request)).result.craftingResult.replayed,true);assert.deepEqual(snap(),final);
  assert.equal((await state(b)).legacyInventory.some(x=>x.name==="アイスコーヒー"),false);
  console.log("V53_LEGAL_CRAFT "+JSON.stringify({actualHTTP:true,legalPurchase:true,purchaseReceipts:2,controlledShelf:true,controlledMoney:true,controlledClock:true,noInventoryInjection:true,rollback:true,replay:true,restart:true,human:false}));
 }finally{await srv.stop();}
});
