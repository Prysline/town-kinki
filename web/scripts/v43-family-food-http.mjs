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
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("Date.now=()=>1796107200000;Math.random=()=>0.5;"),"src/server.mjs"], {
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



import {parseLegacyRetailCatalog} from "../src/retail.mjs";
import {decodeLegacyText} from "../src/engine.mjs";
test("V43 actual retail acquisition, child feeding, rollback, archive and reacquisition",async()=>{
 let srv=await start("multi");const directory=srv.directory,dbpath=join(directory,"multi.sqlite");
 try{
  const accounts=[];for(const i of [1,2,3]){
   const a=await api(srv.url,"register",{username:"v43_food_"+i,password:"v43-food-password-"+i});assert.equal(a.status,200);
   assert.equal((await api(srv.url,"character",{name:"育兒驗證"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);accounts.push(a);
  }
  const [a,b,c]=accounts,send=(who,route,data)=>api(srv.url,route,data,who.cookie),family=(who,data)=>send(who,"family/action",data);
  const sec=1796107200,stats=Object.fromEntries(Object.keys(defaultStats()).map(k=>[k,4]));
  const seed=new DatabaseSync(dbpath);let childId;
  try{
   const {storeTownMap}=await import("../src/town-storage.mjs");const tiles=Array(192).fill("");tiles[0]="デパ";storeTownMap(seed,0,{tiles},"web-edited");
   seed.prepare("UPDATE characters SET town_id=0,money=1000000").run();
   childId=Number(seed.prepare("INSERT INTO family_children(a_id,b_id,naming_actor,data_json) VALUES(1,2,1,?)").run(JSON.stringify({name:"驗證子女",sex:"f",bornAt:sec-16*86400,lastCareAt:sec-10801,lastFedAt:sec-10801,height:50,weight:3,stats,total:Math.trunc(68*53/50),independent:false})).lastInsertRowid);
  }finally{seed.close();}
  const cat=parseLegacyRetailCatalog(decodeLegacyText(readFileSync(resolve(root,"../dat_dir/syouhin.cgi"))));
  const foods=cat.filter(i=>i.durability===1&&i.durabilityUnit==="回"&&i.unitPrice<100000&&i.originalStock>=2&&!i.effect.includes("ギフト")&&(["食料品","ファーストフード"].includes(i.category)||i.effect.includes("食料品")||i.effect.includes("ファ"))&&i.rawFields.slice(11,17).every(x=>Number.isFinite(Number(x)))&&Number(i.rawFields[25])>0);
  assert.ok(foods.length>0,"original catalog must contain a one-use food");
  let before=(await send(a,"state")).result;let item=foods.find(i=>before.retailGoods.some(g=>g.shop==="depart1"&&g.sku===i.sku&&g.stock>=2));
  if(!item){
   item=foods[0];const stock=new DatabaseSync(dbpath);try{
    const existing=stock.prepare("SELECT sku FROM retail_stock WHERE shop='depart1' AND sku=?").get(item.sku);
    if(existing)stock.prepare("UPDATE retail_stock SET remaining=? WHERE shop='depart1' AND sku=?").run(item.originalStock,item.sku);
    else stock.prepare("UPDATE retail_stock SET sku=?,remaining=? WHERE shop='depart1' AND sku=(SELECT sku FROM retail_stock WHERE shop='depart1' ORDER BY position LIMIT 1)").run(item.sku,item.originalStock);
   }finally{stock.close();}
   console.log("V43 controlled retail stock fixture "+item.sku);
   before=(await send(a,"state")).result;
  }
  assert.ok(before.retailGoods.some(g=>g.sku===item.sku&&g.shop==="depart1"&&g.stock>=2));
  const buy=id=>send(a,"retail/buy",{shop:"depart1",sku:item.sku,quantity:1,requestId:id});
  const bought=await buy("v43_purchase_1");assert.equal(bought.status,200,JSON.stringify(bought.result));
  assert.equal(bought.result.character.money,before.character.money-item.unitPrice);
  const line=bought.result.retailResult.sourceLine;
  const read=()=>{const d=new DatabaseSync(dbpath,{readOnly:true});try{
   assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(),[]);
   return {children:d.prepare("SELECT * FROM family_children ORDER BY id").all(),inventory:d.prepare("SELECT * FROM legacy_inventory_items ORDER BY id").all(),usage:d.prepare("SELECT * FROM legacy_item_usage ORDER BY user_id,source_line").all(),exhausted:d.prepare("SELECT * FROM family_food_exhausted ORDER BY item_id").all(),receipts:d.prepare("SELECT * FROM family_receipts ORDER BY user_id,request_id").all(),purchases:d.prepare("SELECT * FROM retail_purchases ORDER BY id").all(),wallet:d.prepare("SELECT user_id,money,bank,stats_json FROM characters ORDER BY user_id").all()};
  }finally{d.close();}};
  const purchased=read(),food=purchased.inventory.find(i=>i.user_id===1&&i.source_line===line);assert.ok(food);
  assert.equal(purchased.exhausted.length,0);assert.equal(purchased.purchases.length,1);
  assert.deepEqual((await send(a,"family/overview")).result.feedingFoods,[{name:item.name,rows:1}]);
  assert.deepEqual((await send(b,"family/overview")).result.feedingFoods,[]);
  const feed={action:"feed",childId,name:item.name,requestId:"v43_feed_1"};
  assert.equal((await family(c,feed)).status,400);assert.equal((await family(b,feed)).status,400);
  assert.deepEqual(read(),purchased);
  const fault=new DatabaseSync(dbpath);try{
   fault.exec("CREATE TRIGGER v43_feed_fault BEFORE INSERT ON family_receipts BEGIN SELECT RAISE(ABORT,'v43 receipt fault'); END");
   const failed=await family(a,feed);assert.equal(failed.status,400);assert.match(failed.result.error,/v43 receipt fault/);assert.deepEqual(read(),purchased);
  }finally{fault.exec("DROP TRIGGER IF EXISTS v43_feed_fault");fault.close();}
  const fed=await family(a,feed);assert.equal(fed.status,200,JSON.stringify(fed.result));
  const out=fed.result.familyResult,raw=JSON.parse(food.raw_fields_json),height=50+0.8*1.5*raw.slice(11,17).reduce((n,v)=>n+Number(v),0)/10,weight=3+0.8*Number(raw[25])/1000;
  assert.equal(out.rows,1);assert.deepEqual(out.consumed,[{sourceLine:line,remaining:0}]);assert.ok(Math.abs(out.height-height)<1e-9);assert.ok(Math.abs(out.weight-weight)<1e-9);assert.equal(out.total,Math.trunc(68*(height+weight)/50));
  const after=read();assert.deepEqual(after.inventory,purchased.inventory);assert.deepEqual(after.wallet,purchased.wallet);assert.equal(after.exhausted.length,1);assert.equal(after.exhausted[0].item_id,food.id);
  assert.equal(after.usage.find(x=>x.user_id===1&&x.source_line===line).remaining,0);
  const child=JSON.parse(after.children[0].data_json);assert.equal(child.lastFedAt,sec);assert.equal(child.lastCareAt,sec);assert.equal(child.lastCareActor,1);
  assert.deepEqual(child.stats,stats);
  assert.ok(!fed.result.legacyInventory.some(i=>i.sourceLine===line));
  assert.ok(!fed.result.legacyItemActions.some(i=>i.sourceLine===line));
  assert.deepEqual((await send(a,"family/overview")).result.feedingFoods,[]);
  assert.equal((await family(a,feed)).result.familyResult.replayed,true);assert.deepEqual(read(),after);
  assert.equal((await family(a,{...feed,requestId:"v43_cooldown"})).status,400);assert.deepEqual(read(),after);
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  assert.deepEqual(read(),after);assert.equal((await family(a,feed)).result.familyResult.replayed,true);
  const rebought=await buy("v43_purchase_2");assert.equal(rebought.status,200,JSON.stringify(rebought.result));assert.notEqual(rebought.result.retailResult.sourceLine,line);
  assert.deepEqual((await send(a,"family/overview")).result.feedingFoods,[{name:item.name,rows:1}]);assert.deepEqual(read().exhausted,after.exhausted);
  console.log("V43_FAMILY_FEED "+JSON.stringify({purchase:true,source:item.sku,name:item.name,age:16,serverAgeAdaptation:true,rollback:true,replay:true,archive:true,reacquisition:true,restart:true,controlled:true,human:false}));
 }finally{await srv.stop();}
});
