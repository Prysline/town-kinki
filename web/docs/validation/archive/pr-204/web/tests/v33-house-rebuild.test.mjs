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

import {storeTownMap} from "../src/town-storage.mjs";
test("V33 original normal-house gate, detached manufactured stock, rebuild and replay",async()=>{
 let srv=await start("multi");
 const directory=srv.directory;
 try{
  const a=await api(srv.url,"register",{username:"maker_owner",password:"enterprise-pass-123"});
  const b=await api(srv.url,"register",{username:"maker_guest",password:"enterprise-pass-456"});
  for(const [account,name] of [[a,"製造甲"],[b,"製造乙"]]){
   assert.equal(account.status,200);
   assert.equal((await api(srv.url,"character",{name,gender:"other",stats:defaultStats()},account.cookie)).status,200);
  }
  const db=new DatabaseSync(join(directory,"multi.sqlite"));
  try{
   storeTownMap(db,3,{tiles:Array(192).fill("空地")},"web-edited");
   db.prepare("UPDATE characters SET town_id=3,money=200000000,bank=0,stats_json=?").run(JSON.stringify(Object.fromEntries(Object.keys(defaultStats()).map(k=>[k,10000]))));
  }finally{db.close();}
  const home=await api(srv.url,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},a.cookie);
  assert.equal(home.status,200,JSON.stringify(home.result));const homeId=home.result.houseResult.houseId;
  assert.equal((await api(srv.url,"house/room/config",{houseId:homeId,slots:[{type:"1",title:"產品商店",url:""}]},a.cookie)).status,200);
  assert.equal((await api(srv.url,"shop/config",{houseId:homeId,category:"書籍",title:"原創商品"},a.cookie)).status,200);
  const company=await api(srv.url,"enterprise/build",{kind:"corporation",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"maker_corp_build"},a.cookie);
  assert.equal(company.status,200,JSON.stringify(company.result));
  const id=company.result.enterpriseResult.houseId;
  const seed=new DatabaseSync(join(directory,"multi.sqlite"));
  try{
   const owner=seed.prepare("SELECT user_id FROM characters WHERE name=?").get("製造甲").user_id;
   const row=JSON.parse(seed.prepare("SELECT data_json FROM enterprise_employees WHERE owner_user_id=? AND kind='corporation'").get(owner).data_json);
   row.stats.kokugo=20000;row.foodTenths=1000;
   seed.prepare("UPDATE enterprise_employees SET data_json=? WHERE owner_user_id=? AND kind='corporation'").run(JSON.stringify(row),owner);
  }finally{seed.close();}
  const get=cookie=>api(srv.url,"enterprise/manufacture?houseId="+id,undefined,cookie);
  const run=(cookie,data)=>api(srv.url,"enterprise/manufacture",{houseId:id,...data},cookie);
  assert.equal((await get(b.cookie)).status,400);
  assert.equal((await get(a.cookie)).result.materials.stats.kokugo,2000);
  const input={name:"製造 書",stats:{kokugo:10},calorieTenths:5,stock:150,durability:1,price:10};
  const preview=await run(a.cookie,{action:"preview",input});
  assert.equal(preview.status,200,JSON.stringify(preview.result));
  const p=preview.result.enterpriseResult;assert.equal(p.quote.stock,150);
  const args={action:"produce",input,signature:p.signature,requestId:"maker_produce_01"};
  assert.equal((await run(b.cookie,args)).status,400);
  assert.equal((await run(a.cookie,{...args,signature:"bad",requestId:"maker_wrong_quote"})).status,400);
  const production=await run(a.cookie,args);
  assert.equal(production.status,200,JSON.stringify(production.result));
  const sku=production.result.enterpriseResult.sku;
  assert.equal((await run(a.cookie,{...args,requestId:"maker_same_day"})).status,400);
  const shop=await api(srv.url,"shop/visit?houseId="+homeId,undefined,b.cookie);
  assert.equal(shop.status,200,JSON.stringify(shop.result));assert.equal(shop.result.items.find(x=>x.sku===sku).stock,150);
  const bought=await api(srv.url,"shop/buy",{houseId:homeId,sku,quantity:1,payment:"cash",requestId:"maker_buy_01"},b.cookie);
  assert.equal(bought.status,200,JSON.stringify(bought.result));assert.equal(bought.result.playerStoreResult.paid,20);
  const before=bought.result.character.stats.kokugo;
  const used=await api(srv.url,"inventory/legacy/use",{sourceLine:bought.result.playerStoreResult.sourceLine,requestId:"maker_use_01"},b.cookie);
  assert.equal(used.status,200,JSON.stringify(used.result));assert.equal(used.result.character.stats.kokugo,before+10);
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  assert.equal((await run(a.cookie,args)).result.enterpriseResult.replayed,true);
  assert.equal((await api(srv.url,"shop/visit?houseId="+homeId,undefined,b.cookie)).result.items.find(x=>x.sku===sku).stock,149);
  // Sell through the real route; manufactured stock is owner-owned, detached from the deleted shop.
  assert.equal((await api(srv.url,"house/sell",{houseId:homeId},b.cookie)).status,400);
  assert.equal((await api(srv.url,"house/sell",{houseId:homeId},a.cookie)).status,200);
  assert.equal((await get(a.cookie)).status,400);
  const detached=new DatabaseSync(join(directory,"multi.sqlite"),{readOnly:true});
  let oldStock;
  try{
   oldStock={...detached.prepare("SELECT * FROM player_manufactured_stock WHERE sku=?").get(sku)};
   assert.equal(oldStock.house_id,null);assert.equal(oldStock.quantity,149);
   assert.deepEqual(detached.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{detached.close();}
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  // command.pl L143-216: with ANY remaining building, original offers only additional kinds.
  // Independent source oracle: original UI offers first-house interior only for zero buildings.
  const original=readFileSync(join(root,"..","command.pl")).toString("latin1");
  assert.match(original,/if \(\$i >= 1\)\s*\{/);
  assert.match(original,/name=tuika value=\\?"2\\?"/);
  assert.match(original,/name=matirank value="3"/);
  await api(srv.url,"state",undefined,a.cookie);
  const snapshot=()=>{
    const db=new DatabaseSync(join(directory,"multi.sqlite"),{readOnly:true});
    try{return Object.fromEntries(["houses","enterprise_buildings","player_manufactured_stock","characters","town_maps"].map(table=>[table,db.prepare("SELECT * FROM "+table).all()]));}
    finally{db.close();}
  };
  const beforeBlocked=snapshot();
  const blocked=await api(srv.url,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},a.cookie);
  assert.equal(blocked.status,400);assert.match(blocked.result.error,/第一筆一般住宅/);
  assert.deepEqual(snapshot(),beforeBlocked,"denied normal house must not mutate rows");
  console.log("V33_ORIGINAL_BUILD_GATE",JSON.stringify({remainingCompany:true,blockedStatus:blocked.status,unchanged:true}));
  assert.equal((await api(srv.url,"house/sell",{houseId:id},a.cookie)).status,200);
  const rebuilt=await api(srv.url,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},a.cookie);
  assert.equal(rebuilt.status,200,JSON.stringify(rebuilt.result));
  const rebuiltId=rebuilt.result.houseResult.houseId;assert.notEqual(rebuiltId,homeId);
  assert.equal((await api(srv.url,"house/room/config",{houseId:rebuiltId,slots:[{type:"1",title:"產品商店",url:""}]},a.cookie)).status,200);
  assert.equal((await api(srv.url,"shop/config",{houseId:rebuiltId,category:"書籍",title:"重建商品"},a.cookie)).status,200);
  const restored=await api(srv.url,"shop/visit?houseId="+rebuiltId,undefined,b.cookie);
  assert.equal(restored.status,200,JSON.stringify(restored.result));
  assert.equal(restored.result.items.find(x=>x.sku===sku).stock,149);
  const newCompany=await api(srv.url,"enterprise/build",{kind:"corporation",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"maker_corp_rebuild"},a.cookie);
  assert.equal(newCompany.status,200,JSON.stringify(newCompany.result));
  const newId=newCompany.result.enterpriseResult.houseId;assert.notEqual(newId,id);
  const overview=await api(srv.url,"enterprise/manufacture?houseId="+newId,undefined,a.cookie);assert.equal(overview.status,200);
  assert.equal(overview.result.shopHouseId,rebuiltId);assert.equal(overview.result.canProduce,false);
  assert.equal((await run(a.cookie,args)).result.enterpriseResult.replayed,true);
  const verify=new DatabaseSync(join(directory,"multi.sqlite"),{readOnly:true});
  try{
   assert.deepEqual({...verify.prepare("SELECT * FROM player_manufactured_stock WHERE sku=?").get(sku)},{...oldStock,house_id:rebuiltId});
   assert.equal(verify.prepare("SELECT COUNT(*) n FROM player_manufactured_stock WHERE sku=?").get(sku).n,1);
   assert.deepEqual(verify.prepare("PRAGMA foreign_key_check").all(),[]);
   console.log("V33_REBUILD",JSON.stringify({oldHome:homeId,newHome:rebuiltId,oldCompany:id,newCompany:newId,remainingStock:149,replay:true,foreignKeys:true,controlled:true,human:false}));
  }finally{verify.close();}
 }finally{await srv.stop();}
});

