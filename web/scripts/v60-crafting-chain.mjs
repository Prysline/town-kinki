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
  if(!existingDirectory)writeFileSync(join(directory,"v60-clock"),String(Date.UTC(2026,11,1,4)));
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync} from 'node:fs'; Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v60-clock','utf8')); Math.random=()=>0.5;"),"src/server.mjs"], {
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
const plan=[[262,1],[263,1],[264,2],[265,3],[261,3],[292,1],[266,1]];
const items=plan.map(([n,quantity])=>({sku:"legacy-"+n,quantity,f:goods[n-1]}));
test("V60 seven original recipes via real paid retail and crafted intermediate, complete 12 formula projection",async()=>{
 let srv=await start("multi"),dir=srv.directory;
 try{
 const sql=(fn,write=false)=>{const db=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:!write});try{return fn(db);}finally{db.close();}};
 const accounts=[];for(const i of [1,2]){const a=await api(srv.url,"register",{username:"v60_actor_"+i,password:"v60-password-"+i});assert.equal(a.status,200);assert.equal((await api(srv.url,"character",{name:"合成連鎖"+i,gender:"other",stats:defaultStats()},a.cookie)).status,200);accounts.push(a);}
 const [a,b]=accounts,call=(who,path,data)=>api(srv.url,path,data,who.cookie),state=async who=>{const r=await call(who,"state");assert.equal(r.status,200,JSON.stringify(r.result));return r.result;};
 sql(d=>{const tiles=Array(192).fill("空地");tiles[0]="デパ";tiles[1]="合成";storeTownMap(d,0,{tiles},"web-edited");d.prepare("UPDATE characters SET money=1000000").run();},true);
 const initial=await state(a);assert.deepEqual(initial.crafting.recipes.map(r=>({key:r.key,name:r.name,ingredients:r.ingredients.map(({name,quantity})=>({name,quantity})),category:r.category,durability:r.durability,unit:r.unit,fee:r.fee,maxBatches:r.maxBatches})),recipes.map(r=>({key:r.key,name:r.name,ingredients:r.ingredients,category:r.f[0],durability:Number(r.f[21]),unit:r.f[22],fee:0,maxBatches:0})));
 sql(d=>{const wanted=items.map(x=>x.sku);for(const {sku,quantity} of items){const found=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' AND sku=?").get(sku);if(found)d.prepare("UPDATE retail_stock SET remaining=? WHERE shop='depart1' AND sku=?").run(quantity,sku);else{const slot=d.prepare("SELECT position,sku FROM retail_stock WHERE shop='depart1' ORDER BY position").all().find(x=>!wanted.includes(x.sku));assert.ok(slot);d.prepare("UPDATE retail_stock SET sku=?,remaining=? WHERE shop='depart1' AND position=?").run(sku,quantity,slot.position);}}},true);
 const snap=()=>sql(d=>Object.fromEntries(["retail_purchases","legacy_inventory_items","legacy_item_usage","crafting_transactions"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
 assert.deepEqual(snap().legacy_inventory_items,[]);let paid=0;const purchased=new Map();
 for(const item of items){const req={shop:"depart1",sku:item.sku,quantity:item.quantity,payment:"cash",requestId:"v60_buy_"+item.sku};const p=await call(a,"retail/buy",req);assert.equal(p.status,200,JSON.stringify(p.result));assert.equal(p.result.retailResult.paid,Number(item.f[17])*3*item.quantity);paid+=p.result.retailResult.paid;purchased.set(item.sku,p.result.retailResult.sourceLine);}
 assert.equal((await state(a)).character.money,1000000-paid);assert.equal(snap().retail_purchases.length,7);
 const expectedRemaining=new Map(items.map(x=>[x.f[1],Number(x.f[21])*x.quantity]));
 const history=[];
 for(const r of recipes.slice(0,7)){
  const before=snap(),s=await state(a),opt=s.crafting.recipes.find(x=>x.key===r.key);assert.ok(opt.maxBatches>=1,JSON.stringify(opt));assert.deepEqual(opt.ingredients.map(x=>[x.name,x.owned]),r.ingredients.map(x=>[x.name,expectedRemaining.get(x.name)]));
  const request={recipeKey:r.key,quantity:1,requestId:"v60_"+r.key};
  assert.equal((await call(b,"crafting/make",request)).status,400);assert.deepEqual(snap(),before);
  const response=await call(a,"crafting/make",request);assert.equal(response.status,200,JSON.stringify(response.result));const out=response.result.craftingResult;assert.equal(out.name,r.name);assert.equal(out.fee,0);assert.equal(out.addedDurability,Number(r.f[21]));assert.equal(out.replayed,false);
  const rows=snap(),receipt=rows.crafting_transactions.at(-1),product=rows.legacy_inventory_items.find(x=>x.user_id===1&&x.source_line===out.sourceLine);assert.equal(product.original_id,"__web_crafting__");const expect=[...r.f];expect[1]=r.name;expect[30]=String(Math.floor(receipt.created_at/1000));assert.deepEqual(JSON.parse(product.raw_fields_json),expect);
  for(const x of r.ingredients)expectedRemaining.set(x.name,expectedRemaining.get(x.name)-x.quantity);
  expectedRemaining.set(r.name,Number(r.f[21]));
  const actual=await state(a);for(const [name,n] of expectedRemaining){const owned=actual.crafting.recipes.flatMap(x=>x.ingredients).find(x=>x.name===name)?.owned;if(owned!==undefined)assert.equal(owned,n,name);}
  assert.equal(actual.character.money,1000000-paid);assert.equal((await call(a,"crafting/make",request)).result.craftingResult.replayed,true);assert.deepEqual(snap(),rows);history.push(request);
 }
 const final=snap();assert.equal(final.crafting_transactions.length,7);assert.equal(final.legacy_item_usage.find(x=>x.source_line===purchased.get("legacy-262")).remaining,12);assert.equal(final.legacy_item_usage.find(x=>x.source_line===purchased.get("legacy-263")).remaining,7);assert.equal(final.legacy_item_usage.find(x=>x.source_line===purchased.get("legacy-261")).remaining,0);
 const ice=final.legacy_inventory_items.find(x=>x.original_id==="__web_crafting__"&&x.original_name==="アイスクリーム");assert.equal(final.legacy_item_usage.find(x=>x.source_line===ice.source_line).remaining,0);
 await srv.stop({preserveData:true});srv=await start("multi",null,dir);for(const req of history)assert.equal((await call(a,"crafting/make",req)).result.craftingResult.replayed,true);assert.deepEqual(snap(),final);
 console.log("V60_CRAFT_CHAIN "+JSON.stringify({formulaCount:12,crafted:7,paidReceipts:7,paid,intermediate:true,actualHTTP:true,noInventoryInjection:true,controlledShelf:true,controlledMoney:true,controlledClock:true,replay:true,restart:true,human:false}));
 }finally{await srv.stop();}
});
