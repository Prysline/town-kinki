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
test("HS-03/04 controlled real HTTP: authenticated extra build, approved cash remodel, employee open and train, old route guard, replay and restart",async()=>{
 let srv=await start("multi");
 const directory=srv.directory;
 try{
  assert.equal((await api(srv.url,"enterprise/overview?houseId=1")).status,401);
  const a=await api(srv.url,"register",{username:"enterprise_a",password:"enterprise-pass-123"});
  const b=await api(srv.url,"register",{username:"enterprise_b",password:"enterprise-pass-456"});
  for(const [account,name] of [[a,"企業甲"],[b,"企業乙"]]){
   assert.equal(account.status,200);
   assert.equal((await api(srv.url,"character",{name,gender:"other",stats:defaultStats()},account.cookie)).status,200);
  }
  const db=new DatabaseSync(join(directory,"multi.sqlite"));
  try{
   storeTownMap(db,3,{tiles:Array(192).fill("空地")},"web-edited");
   db.prepare("UPDATE characters SET town_id=3,money=200000000,bank=0").run();
  }finally{db.close();}
  const home=await api(srv.url,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},a.cookie);
  assert.equal(home.status,200,JSON.stringify(home.result));
  const quoted=await api(srv.url,"enterprise/quote?kind=operation&image=house%2Fkamakura.gif",undefined,a.cookie);
  assert.equal(quoted.status,200);assert.equal(quoted.result.total,7000000);
  const args={kind:"operation",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"enterprise_build_01",total:1,userId:2};
  const built=await api(srv.url,"enterprise/build",args,a.cookie);
  assert.equal(built.status,200,JSON.stringify(built.result));
  const id=built.result.enterpriseResult.houseId;
  assert.equal(built.result.enterpriseResult.quote.total,quoted.result.total);
  assert.equal(built.result.character.money,home.result.character.money-quoted.result.total);
  assert.equal(built.result.houses.find(h=>h.id===id).kind,"operation");
  const replay=await api(srv.url,"enterprise/build",args,a.cookie);
  assert.equal(replay.result.enterpriseResult.replayed,true);
  assert.equal(replay.result.character.money,built.result.character.money);
  const view=await api(srv.url,"enterprise/overview?houseId="+id,undefined,b.cookie);
  assert.equal(view.status,200);assert.equal(view.result.canTrain,false);
  assert.equal((await api(srv.url,"house/visit?houseId="+id,undefined,b.cookie)).status,400);
  assert.equal((await api(srv.url,"house/remodel",{houseId:id,image:"house/kamakura.gif",interiorRank:0},a.cookie)).status,400);
  const remodel={houseId:id,image:"house/kamakura.gif",requestId:"enterprise_remodel_01",total:1,now:0};
  assert.equal((await api(srv.url,"enterprise/remodel",remodel,b.cookie)).status,400);
  const changed=await api(srv.url,"enterprise/remodel",remodel,a.cookie);
  assert.equal(changed.status,200,JSON.stringify(changed.result));
  assert.equal(changed.result.enterpriseResult.quote.total,1000000);
  assert.equal(changed.result.character.money,built.result.character.money-1000000);
  assert.equal((await api(srv.url,"enterprise/remodel",remodel,a.cookie)).result.enterpriseResult.replayed,true);
  assert.equal((await api(srv.url,"enterprise/action",{houseId:id,action:"open",requestId:"enterprise_open_01"},b.cookie)).status,200);
  const train={houseId:id,action:"train",indices:[0],stat:"kokugo",amount:10,payment:"cash",requestId:"enterprise_train_01"};
  assert.equal((await api(srv.url,"enterprise/action",train,b.cookie)).status,400);
  const trained=await api(srv.url,"enterprise/action",train,a.cookie);
  assert.equal(trained.status,200,JSON.stringify(trained.result));
  assert.equal(trained.result.enterpriseResult.cost,20000);
  assert.equal(trained.result.character.money,changed.result.character.money-20000);
  const cross=await fetch(srv.url+"/api/enterprise/action",{method:"POST",headers:{"Content-Type":"application/json",Cookie:a.cookie,Origin:"https://invalid.example"},body:JSON.stringify(train)});
  assert.equal(cross.status,403);
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  const persisted=await api(srv.url,"enterprise/overview?houseId="+id,undefined,a.cookie);
  assert.equal(persisted.status,200);assert.equal(persisted.result.employees[0].stats.kokugo,1);
  assert.equal((await api(srv.url,"enterprise/action",train,a.cookie)).result.enterpriseResult.replayed,true);
  // Force the previous-day markers only in this isolated test; real HTTP drives the settlement.
  const daily=new DatabaseSync(join(directory,"multi.sqlite"));
  let ownerId,otherId,beforeBank,expected,remittance;
  try{
   ownerId=daily.prepare("SELECT user_id FROM characters WHERE name=?").get("企業甲").user_id;
   const day=daily.prepare("SELECT last_access_day FROM enterprise_access_days WHERE user_id=?").get(ownerId).last_access_day;
   const yesterday=new Date(Date.parse(day+"T00:00:00Z")-86400000).toISOString().slice(0,10);
   daily.prepare("UPDATE enterprise_access_days SET last_access_day=? WHERE user_id=?").run(yesterday,ownerId);
   daily.prepare("UPDATE bank_accounts SET last_interest_day=? WHERE user_id=?").run(yesterday,ownerId);
   daily.prepare("UPDATE bank_tax_state SET assessment_base=0,snapshot_day=? WHERE user_id=?").run(yesterday,ownerId);
   daily.prepare("UPDATE characters SET bank=1000000 WHERE user_id=?").run(ownerId);
   otherId=daily.prepare("SELECT user_id FROM characters WHERE name=?").get("企業乙").user_id;
   const child={name:"子女",bornAt:Math.floor(Date.now()/1000)-20*86400-3600,independent:true,job:"日払いバイト",total:500};
   remittance=Math.trunc((1000*20+500*10)/4);
   daily.prepare("INSERT INTO family_children(a_id,b_id,naming_actor,data_json) VALUES(?,?,?,?)").run(Math.min(ownerId,otherId),Math.max(ownerId,otherId),ownerId,JSON.stringify(child));
   for(const uid of [ownerId,otherId])daily.prepare("UPDATE family_access_days SET last_access_day=? WHERE user_id=?").run(yesterday,uid);
   beforeBank=1000000;
   expected=persisted.result.income.ownerTotal;
  }finally{daily.close();}
  const settled=await api(srv.url,"state",undefined,a.cookie);
  assert.equal(settled.status,200,JSON.stringify(settled.result));
  assert.equal(settled.result.character.bank,beforeBank+5000+remittance+expected);
  assert.equal((await api(srv.url,"state",undefined,a.cookie)).result.character.bank,settled.result.character.bank);
  const verify=new DatabaseSync(join(directory,"multi.sqlite"),{readOnly:true});
  try{
   assert.equal(verify.prepare("SELECT COUNT(*) n FROM enterprise_income_days WHERE owner_user_id=?").get(ownerId).n,1);
   const ledger=verify.prepare("SELECT action,credit FROM bank_ledger WHERE user_id=? ORDER BY id").all(ownerId);
   const childIndex=ledger.findIndex(x=>x.action==="子女匯款←子女");
   assert.ok(childIndex>0);assert.equal(ledger[childIndex].credit,remittance);
   assert.ok(ledger.findIndex(x=>x.action==="運營公司收入")>childIndex);
   assert.equal(verify.prepare("SELECT COUNT(*) n FROM bank_ledger WHERE user_id=? AND action LIKE '子女匯款%'").get(otherId).n,0);
  }finally{verify.close();}
  const second=await api(srv.url,"state",undefined,b.cookie);
  assert.equal(second.status,200);assert.equal(second.result.character.bank,remittance);
  assert.equal((await api(srv.url,"state",undefined,b.cookie)).result.character.bank,remittance);
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  assert.equal((await api(srv.url,"state",undefined,a.cookie)).result.character.bank,settled.result.character.bank);
  assert.equal((await api(srv.url,"state",undefined,b.cookie)).result.character.bank,remittance);
 }finally{await srv.stop();}
});

test("HS-04 real HTTP company board: join approval, member privacy, dismissal and restart",async()=>{
 let srv=await start("multi");
 const directory=srv.directory;
 try{
  const a=await api(srv.url,"register",{username:"board_owner",password:"enterprise-pass-123"});
  const b=await api(srv.url,"register",{username:"board_guest",password:"enterprise-pass-456"});
  for(const [account,name] of [[a,"屋主甲"],[b,"訪客乙"]]){
   assert.equal(account.status,200);
   assert.equal((await api(srv.url,"character",{name,gender:"other",stats:defaultStats()},account.cookie)).status,200);
  }
  const db=new DatabaseSync(join(directory,"multi.sqlite"));
  try{
   storeTownMap(db,3,{tiles:Array(192).fill("空地")},"web-edited");
   db.prepare("UPDATE characters SET town_id=3,money=200000000,bank=0,stats_json=?").run(JSON.stringify(Object.fromEntries(Object.keys(defaultStats()).map(k=>[k,10000]))));
  }finally{db.close();}
  const home=await api(srv.url,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},a.cookie);
  assert.equal(home.status,200,JSON.stringify(home.result));
  const company=await api(srv.url,"enterprise/build",{kind:"corporation",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"company_board_build"},a.cookie);
  assert.equal(company.status,200,JSON.stringify(company.result));
  const id=company.result.enterpriseResult.houseId,view=cookie=>api(srv.url,"enterprise/overview?houseId="+id,undefined,cookie);
  const run=(cookie,data)=>api(srv.url,"enterprise/action",{houseId:id,...data},cookie);
  assert.equal((await view(b.cookie)).result.board.member,null);
  assert.equal((await run(b.cookie,{action:"board-post",board:"member",body:"private",requestId:"unauth_board_01"})).status,400);
  const joinRequest={action:"board-post",board:"public",body:"加入公司",status:"join",requestId:"join_company_02"};
  const j=await run(b.cookie,joinRequest);assert.equal(j.status,200,JSON.stringify(j.result));
  assert.equal((await run(b.cookie,joinRequest)).result.enterpriseResult.replayed,true);
  const approve={action:"board-approve",board:"public",seq:j.result.enterpriseResult.seq,requestId:"approve_company_02"};
  assert.equal((await run(b.cookie,{...approve,userId:1})).status,400);
  assert.equal((await run(a.cookie,approve)).status,200);
  assert.equal((await view(b.cookie)).result.employeeLimit,6);
  assert.equal((await run(b.cookie,{action:"board-post",board:"member",body:"公司會員訊息",requestId:"member_board_02"})).status,200);
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  const persisted=(await view(b.cookie)).result;
  assert.equal(persisted.canTrain,true);assert.equal(persisted.board.member[0].body,"公司會員訊息");
  const targetId=persisted.board.officers.find(o=>o.id!==persisted.board.ownerId).id;
  const dismiss={action:"board-dismiss",targetId,body:"退會公告",requestId:"dismiss_company_02"};
  assert.equal((await run(b.cookie,dismiss)).status,400);
  assert.equal((await run(a.cookie,dismiss)).status,200);
  const after=(await view(b.cookie)).result;
  assert.equal(after.canTrain,false);assert.equal(after.employeeLimit,3);assert.equal(after.board.member,null);
  assert.equal(after.board.public[0].status,"dismissed");
 }finally{await srv.stop();}
});

test("HS-03 real HTTP resale store: private listing, price authority, whole transfer and persisted receipt",async()=>{
 let srv=await start("multi");
 const directory=srv.directory;
 try{
  const a=await api(srv.url,"register",{username:"resale_owner",password:"enterprise-pass-123"});
  const b=await api(srv.url,"register",{username:"resale_guest",password:"enterprise-pass-456"});
  for(const [account,name] of [[a,"闇市甲"],[b,"闇市乙"]]){
   assert.equal(account.status,200);
   assert.equal((await api(srv.url,"character",{name,gender:"other",stats:defaultStats()},account.cookie)).status,200);
  }
  let itemId,storageId;
  const db=new DatabaseSync(join(directory,"multi.sqlite"));
  try{
   storeTownMap(db,3,{tiles:Array(192).fill("空地")},"web-edited");
   db.prepare("UPDATE characters SET town_id=3,money=200000000,bank=0,stats_json=?").run(JSON.stringify(Object.fromEntries(Object.keys(defaultStats()).map(k=>[k,10000]))));
   const owner=db.prepare("SELECT user_id FROM characters WHERE name=?").get("闇市甲").user_id;
   const put=(name,line)=>{
    const f=Array(33).fill("0");f[0]="書籍";f[1]=name;f[9]="無";f[17]="1000";f[21]="10";f[22]="回";f[23]="10";f[30]=String(Math.floor(Date.now()/1000)-120);f[31]="100";
    return Number(db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,'__web_store__',?,?,?,?,?,?,?,?,?)").run(owner,line,f[0],f[1],f[9],10,"回",Number(f[30]),0,JSON.stringify(f)).lastInsertRowid);
   };
   itemId=put("販賣書",6000001);storageId=put("倉庫書",6000002);
  }finally{db.close();}
  const home=await api(srv.url,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},a.cookie);
  assert.equal(home.status,200,JSON.stringify(home.result));
  const shop=await api(srv.url,"enterprise/build",{kind:"resale",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"resale_http_build"},a.cookie);
  assert.equal(shop.status,200,JSON.stringify(shop.result));
  const houseId=shop.result.enterpriseResult.houseId;
  const view=cookie=>api(srv.url,"enterprise/resale?houseId="+houseId,undefined,cookie);
  const run=(cookie,data)=>api(srv.url,"enterprise/resale",{houseId,...data},cookie);
  assert.equal((await view(a.cookie)).result.sources.length,2);
  assert.equal((await view(b.cookie)).result.sources.length,0);
  assert.equal((await run(b.cookie,{action:"list",itemId,price:1,requestId:"resale_no_acl"})).status,400);
  const listing=await run(a.cookie,{action:"list",itemId,price:2000,requestId:"resale_http_list"});
  const stored=await run(a.cookie,{action:"store",itemId:storageId,requestId:"resale_http_store"});
  assert.equal(listing.status,200,JSON.stringify(listing.result));assert.equal(stored.status,200,JSON.stringify(stored.result));
  assert.equal((await view(b.cookie)).result.items.length,1);
  assert.equal((await run(b.cookie,{action:"buy",listingId:stored.result.enterpriseResult.listingId,requestId:"resale_private_deny"})).status,400);
  const before=(await api(srv.url,"state",undefined,b.cookie)).result.character.money;
  const args={action:"buy",listingId:listing.result.enterpriseResult.listingId,price:1,requestId:"resale_http_buy"};
  const bought=await run(b.cookie,args);
  assert.equal(bought.status,200,JSON.stringify(bought.result));assert.equal(bought.result.enterpriseResult.cashDebit,2000);
  assert.equal(bought.result.character.money,before-2000);
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  assert.equal((await run(b.cookie,args)).result.enterpriseResult.replayed,true);
  assert.equal((await view(b.cookie)).result.items.length,0);
  const retrieved=await run(a.cookie,{action:"buy",listingId:stored.result.enterpriseResult.listingId,requestId:"resale_http_retrieve"});
  assert.equal(retrieved.status,200);assert.equal(retrieved.result.enterpriseResult.cashDebit,0);
 }finally{await srv.stop();}
});

test("HS-04 controlled HTTP manufacture: own shop, preview, daily production, actual purchase/use and replay across restart",async()=>{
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
  const soldHome=await api(srv.url,"house/sell",{houseId:homeId},a.cookie);
  assert.equal(soldHome.status,200);
  assert.deepEqual(soldHome.result.houses.map(h=>h.kind),["corporation"]);
  assert.equal(soldHome.result.houseCatalog.maxNormalHouses,1);
  assert.equal(soldHome.result.enterpriseCatalog.maxBuildings,5);
  assert.equal(soldHome.result.houseCatalog.canBuild,false);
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
  const blocked=await api(srv.url,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},a.cookie);
  assert.equal(blocked.status,400);assert.match(blocked.result.error,/第一筆一般住宅/);
  const soldLast=await api(srv.url,"house/sell",{houseId:id},a.cookie);
  assert.equal(soldLast.status,200);
  assert.deepEqual(soldLast.result.houses,[]);
  assert.equal(soldLast.result.houseCatalog.canBuild,true);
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
  }finally{verify.close();}
 }finally{await srv.stop();}
});

test("HS-03 controlled HTTP credit resale: actor card, exact bank debit, seller credit and restart replay",async()=>{
 let srv=await start("multi");
 const directory=srv.directory;
 try{
  const a=await api(srv.url,"register",{username:"credit_seller",password:"enterprise-pass-123"});
  const b=await api(srv.url,"register",{username:"credit_buyer",password:"enterprise-pass-456"});
  for(const [account,name] of [[a,"信用甲"],[b,"信用乙"]]){
   assert.equal(account.status,200);
   assert.equal((await api(srv.url,"character",{name,gender:"other",stats:defaultStats()},account.cookie)).status,200);
  }
  let itemId;
  const db=new DatabaseSync(join(directory,"multi.sqlite"));
  try{
   storeTownMap(db,3,{tiles:Array(192).fill("空地")},"web-edited");
   db.prepare("UPDATE characters SET town_id=3,money=200000000,bank=10000000,stats_json=?").run(JSON.stringify(Object.fromEntries(Object.keys(defaultStats()).map(k=>[k,10000]))));
   const owner=db.prepare("SELECT user_id FROM characters WHERE name='信用甲'").get().user_id;
   const buyer=db.prepare("SELECT user_id FROM characters WHERE name='信用乙'").get().user_id;
   const put=(uid,line,{name,category,effect,unit,durability,elapsed})=>{
    const f=Array(33).fill("0");f[0]=category;f[1]=name;f[9]=effect;f[17]="1000";f[21]=String(durability);f[22]=unit;f[23]="10";f[30]=String(Math.floor(Date.now()/1000)-elapsed);f[31]="100";
    return Number(db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,'__web_retail__',?,?,?,?,?,?,?,?,?)").run(uid,line,f[0],f[1],f[9],durability,unit,Number(f[30]),0,JSON.stringify(f)).lastInsertRowid);
   };
   itemId=put(owner,6100001,{name:"信用販賣書",category:"書籍",effect:"無",unit:"回",durability:10,elapsed:120});
   const card={name:"クレジットカード",category:"日用品",effect:"クレジット",unit:"日",durability:10,elapsed:120};
   put(owner,6100002,card);put(buyer,6100003,card);put(buyer,6100004,{...card,durability:1,elapsed:90000});
  }finally{db.close();}
  const home=await api(srv.url,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},a.cookie);
  assert.equal(home.status,200,JSON.stringify(home.result));
  const shop=await api(srv.url,"enterprise/build",{kind:"resale",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"credit_resale_build"},a.cookie);
  assert.equal(shop.status,200,JSON.stringify(shop.result));
  const houseId=shop.result.enterpriseResult.houseId,run=(cookie,data)=>api(srv.url,"enterprise/resale",{houseId,...data},cookie);
  const listing=await run(a.cookie,{action:"list",itemId,price:3000,requestId:"credit_resale_list"});
  assert.equal(listing.status,200,JSON.stringify(listing.result));
  const state=async cookie=>(await api(srv.url,"state",undefined,cookie)).result.character;
  const beforeA=await state(a.cookie),beforeB=await state(b.cookie);
  const args={action:"buy",listingId:listing.result.enterpriseResult.listingId,payment:"credit",price:1,userId:1};
  for(const cardSourceLine of [6100002,6100004,999]){
   const rejected=await run(b.cookie,{...args,cardSourceLine,requestId:"credit_reject_"+cardSourceLine});
   assert.equal(rejected.status,400,JSON.stringify(rejected.result));
  }
  assert.equal((await state(a.cookie)).bank,beforeA.bank);assert.equal((await state(b.cookie)).bank,beforeB.bank);
  assert.equal((await state(b.cookie)).money,beforeB.money);
  const good={...args,cardSourceLine:6100003,requestId:"credit_resale_buy"};
  const bought=await run(b.cookie,good);
  assert.equal(bought.status,200,JSON.stringify(bought.result));
  assert.equal(bought.result.enterpriseResult.bankDebit,3000);assert.equal(bought.result.enterpriseResult.cashDebit,0);
  assert.equal(bought.result.character.bank,beforeB.bank-3000);
  assert.equal(bought.result.character.money,beforeB.money);
  assert.equal((await state(a.cookie)).bank,beforeA.bank+3000);
  const sourceLine=bought.result.enterpriseResult.sourceLine;
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  const replay=await run(b.cookie,good);
  assert.equal(replay.status,200);assert.equal(replay.result.enterpriseResult.replayed,true);
  assert.equal(replay.result.enterpriseResult.sourceLine,sourceLine);
  assert.equal((await state(b.cookie)).bank,beforeB.bank-3000);assert.equal((await state(a.cookie)).bank,beforeA.bank+3000);
  const verify=new DatabaseSync(join(directory,"multi.sqlite"),{readOnly:true});
  try{
   const seller=verify.prepare("SELECT user_id FROM characters WHERE name='信用甲'").get().user_id;
   const buyer=verify.prepare("SELECT user_id FROM characters WHERE name='信用乙'").get().user_id;
   assert.deepEqual({...verify.prepare("SELECT COUNT(*) n,SUM(debit) debit FROM bank_ledger WHERE user_id=? AND action='持有物販賣店信用付款'").get(buyer)},{n:1,debit:3000});
   assert.deepEqual({...verify.prepare("SELECT COUNT(*) n,SUM(credit) credit FROM bank_ledger WHERE user_id=? AND action='持有物販賣店收入'").get(seller)},{n:1,credit:3000});
   assert.equal(verify.prepare("SELECT COUNT(*) n FROM legacy_inventory_items WHERE user_id=? AND source_line=?").get(buyer,sourceLine).n,1);
   assert.equal(verify.prepare("SELECT COUNT(*) n FROM legacy_inventory_items WHERE id=?").get(itemId).n,0);
  }finally{verify.close();}
 }finally{await srv.stop();}
});

test("A13.41 real multiplayer HTTP: repriced original food gift/recycle provenance, rejection, atomic rollback and SQLite restart",async()=>{
 const {decodeLegacyText,STAT_KEYS}=await import("../src/engine.mjs");
 const {parseLegacyRetailCatalog,ensureRetailDay}=await import("../src/retail.mjs");
 const {calendarDay}=await import("../src/training.mjs");
 const directory=mkdtempSync(join(tmpdir(),"town-a1341-"));
 const clockFile=join(directory,"clock-ms"),preload=join(directory,"test-clock.mjs");
 // Test process only: advance the real server's clock, never expose a clock or RNG API.
 const t0=Date.parse("2026-11-29T03:00:00Z");
 const advance=ms=>writeFileSync(clockFile,String(t0+ms));
 advance(0);
 writeFileSync(preload,'import {readFileSync} from "node:fs";\nDate.now=()=>Number(readFileSync('+JSON.stringify(clockFile)+',"utf8"));\n');
 const env={NODE_OPTIONS:[process.env.NODE_OPTIONS,"--import="+preload].filter(Boolean).join(" "),GAME_TIMEZONE:"Asia/Taipei"};
 let srv;
 const dbWork=(fn,readOnly=true)=>{
  const db=new DatabaseSync(join(directory,"multi.sqlite"),{readOnly});
  try{return fn(db);}finally{db.close();}
 };
 try{
  srv=await start("multi",null,directory,env);
  const accounts=[];
  const names=["來源甲","來源乙","來源丙"];
  for(let i=0;i<names.length;i++){
   const account=await api(srv.url,"register",{username:"provenance_a1341_"+i,password:"provenance-pass-123"});
   assert.equal(account.status,200,JSON.stringify(account.result));
   const created=await api(srv.url,"character",{name:names[i],gender:"other",stats:defaultStats()},account.cookie);
   assert.equal(created.status,200,JSON.stringify(created.result));
   accounts.push(account.cookie);
  }
  const call=(i,route,body)=>api(srv.url,route,body,accounts[i]);
  const post=async(i,route,body)=>{
   const r=await call(i,route,body);assert.equal(r.status,200,route+": "+JSON.stringify(r.result));return r.result;
  };
  const catalog=parseLegacyRetailCatalog(decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url))));
  const matches=catalog.filter(x=>x.name==="笹かまぼこ");
  assert.equal(matches.length,1);
  const food=matches[0];assert.equal(food.rawFields[17],"300");assert.ok(food.originalStock>=3);
  const ids=dbWork(db=>{
   const tiles=Array(192).fill("空地");tiles[2]="デパ";tiles[3]="ギフト屋";tiles[4]="リサイ";
   storeTownMap(db,3,{tiles},"web-edited");
   db.prepare("UPDATE characters SET town_id=3,money=200000000,bank=0").run();
   const ids=names.map(name=>db.prepare("SELECT user_id FROM characters WHERE name=?").get(name).user_id);
   db.prepare("UPDATE characters SET stats_json=? WHERE user_id=?").run(JSON.stringify(Object.fromEntries(STAT_KEYS.map(k=>[k,10000]))),ids[0]);
   // Control the shelf using the actual full-catalog generator; no held item or provenance is injected.
   db.exec("BEGIN IMMEDIATE");
   try{
    db.exec("DELETE FROM retail_day");
    const index=catalog.indexOf(food);
    assert.equal(ensureRetailDay(db,catalog,calendarDay(t0,"Asia/Taipei"),n=>n-1===index?0:n-1),true);
    db.exec("COMMIT");
   }catch(error){db.exec("ROLLBACK");throw error;}
   assert.equal(db.prepare("SELECT remaining FROM retail_stock WHERE shop='depart1' AND sku=?").get(food.sku).remaining,food.originalStock);
   assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_inventory_items").get().n,0);
   return ids;
  },false);
  const held=(i,line)=>dbWork(db=>db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? AND source_line=?").get(ids[i],line));
  const cash=i=>dbWork(db=>db.prepare("SELECT money FROM characters WHERE user_id=?").get(ids[i]).money);
  const stats=i=>dbWork(db=>JSON.parse(db.prepare("SELECT stats_json FROM characters WHERE user_id=?").get(ids[i]).stats_json));
  const check=(i,line,category,durability,price,origin)=>{
   const row=held(i,line);assert.ok(row);
   assert.equal(row.category,category);assert.equal(row.durability,durability);
   assert.equal(row.resale_source_price,300);assert.equal(JSON.parse(row.raw_fields_json)[17],String(price));
   if(origin)assert.equal(row.original_id,origin);
   return row;
  };
  const state=await call(0,"state");
  assert.equal(state.result.gameTimeMs,t0);
  assert.ok(state.result.retailAvailable.includes("depart1"));
  assert.equal(state.result.recycleAvailable,true);
  await post(0,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"});
  const shop=await post(0,"enterprise/build",{kind:"resale",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"a1341_build"});
  const houseId=shop.enterpriseResult.houseId;
  const resale=(i,body)=>post(i,"enterprise/resale",{houseId,...body});
  const purchase={shop:"depart1",sku:food.sku,quantity:3,requestId:"a1341_retail"};
  const before=cash(0);
  const retail=(await post(0,"retail/buy",purchase)).retailResult;
  assert.equal(retail.paid,food.unitPrice*3);assert.equal(cash(0),before-retail.paid);
  const original=held(0,retail.sourceLine);
  assert.equal(original.category,"食料品");assert.equal(original.durability,3);
  assert.equal(original.resale_source_price,null);assert.equal(JSON.parse(original.raw_fields_json)[17],"300");
  const list={action:"list",itemId:original.id,price:1234,requestId:"a1341_list"};
  assert.equal((await call(0,"enterprise/resale",{houseId,...list})).status,400);
  advance(60000);
  const listed=(await resale(0,list)).enterpriseResult;
  const retrieve={action:"buy",listingId:listed.listingId,requestId:"a1341_retrieve"};
  const retrieved=(await resale(0,retrieve)).enterpriseResult;
  check(0,retrieved.sourceLine,"食料品",3,1234,"__web_resale__");
  const split={sourceLine:retrieved.sourceLine,quantity:2,requestId:"a1341_split"};
  const gift=(await post(0,"gift/convert",split)).giftResult;
  assert.notEqual(gift.giftSourceLine,retrieved.sourceLine);
  assert.equal(gift.fee,50000);
  check(0,retrieved.sourceLine,"食料品",1,1234,"__web_resale__");
  check(0,gift.giftSourceLine,"ギフト",2,1234,"__web_gift__");
  const send={sourceLine:gift.giftSourceLine,quantity:1,recipientName:names[1],requestId:"a1341_send"};
  assert.equal((await call(2,"gift/send",send)).status,400);
  const sent=(await post(0,"gift/send",send)).giftResult;
  check(0,gift.giftSourceLine,"ギフト",1,1234,"__web_gift__");
  const received=check(1,sent.giftSourceLine,"ギフト商品",1,1234,"__web_gift__");
  assert.equal(JSON.parse(received.raw_fields_json)[31],"0");
  const sell={sourceLine:sent.giftSourceLine,requestId:"a1341_recycle_sell"};
  assert.equal((await call(1,"recycle/sell",sell)).status,400);
  advance(31*60000);
  const sellerCash=cash(1);
  dbWork(db=>db.exec("CREATE TRIGGER a1341_fault BEFORE INSERT ON recycle_listings BEGIN SELECT RAISE(ABORT,'a1341 provenance fault'); END"),false);
  const failure=await call(1,"recycle/sell",sell);
  assert.equal(failure.status,400);assert.match(failure.result.error,/a1341 provenance fault/);
  assert.deepEqual(held(1,sent.giftSourceLine),received);assert.equal(cash(1),sellerCash);
  assert.equal(dbWork(db=>db.prepare("SELECT COUNT(*) n FROM recycle_listings").get().n),0);
  assert.equal(dbWork(db=>db.prepare("SELECT COUNT(*) n FROM recycle_transactions WHERE request_id=?").get(sell.requestId).n),0);
  dbWork(db=>db.exec("DROP TRIGGER a1341_fault"),false);
  const sold=(await post(1,"recycle/sell",sell)).recycleResult;
  assert.equal(sold.amount,0);assert.equal(held(1,sent.giftSourceLine),undefined);
  const shelf=()=>dbWork(db=>db.prepare("SELECT * FROM recycle_listings WHERE id=?").get(sold.newListingId));
  const active=shelf();
  assert.equal(active.status,"active");assert.equal(active.category,"食料品");assert.equal(active.resale_source_price,300);
  assert.equal(JSON.parse(active.raw_fields_json)[17],"1234");
  await srv.stop({preserveData:true});srv=await start("multi",null,directory,env);
  assert.deepEqual(shelf(),active);
  assert.ok((await call(0,"state")).result.recycleListings.some(x=>x.id===sold.newListingId));
  assert.equal((await post(1,"recycle/sell",sell)).recycleResult.replayed,true);
  const buy={listingId:sold.newListingId,requestId:"a1341_recycle_buy"};
  const bought=(await post(0,"recycle/buy",buy)).recycleResult;
  const recycled=check(0,bought.sourceLine,"食料品",1,1234,"__web_recycle__");
  assert.equal(shelf().status,"sold");
  assert.equal((await call(2,"recycle/buy",{...buy,requestId:"a1341_duplicate_buyer"})).status,400);
  advance(32*60000);
  const relist={action:"list",itemId:recycled.id,price:2345,requestId:"a1341_relist"};
  const relisted=(await resale(0,relist)).enterpriseResult;
  const lastBuy={action:"buy",listingId:relisted.listingId,requestId:"a1341_final_buy"};
  const lastCash=cash(2);
  const final=(await resale(2,lastBuy)).enterpriseResult;
  assert.equal(final.cashDebit,2345);assert.equal(cash(2),lastCash-2345);
  check(2,final.sourceLine,"食料品",1,2345,"__web_resale__");
  const use={sourceLine:final.sourceLine,requestId:"a1341_use"};
  assert.equal((await call(1,"inventory/legacy/use",use)).status,400);
  const beforeUse=stats(2);
  const used=await post(2,"inventory/legacy/use",use);
  assert.equal(used.itemUseResult.replayed,false);assert.equal(used.itemUseResult.changes.food,true);
  const after=stats(2);
  for(const k of STAT_KEYS)assert.equal(after[k],beforeUse[k]+(k==="tairyoku"?2:k==="kenkou"?5:0),k);
  const usage=()=>dbWork(db=>db.prepare("SELECT * FROM legacy_item_usage WHERE user_id=? AND source_line=?").get(ids[2],final.sourceLine));
  const exhausted=usage();assert.equal(exhausted.remaining,0);
  const balances=ids.map((_,i)=>cash(i));
  await srv.stop({preserveData:true});srv=await start("multi",null,directory,env);
  assert.deepEqual(usage(),exhausted);assert.deepEqual(stats(2),after);
  assert.equal((await post(0,"retail/buy",purchase)).retailResult.replayed,true);
  assert.equal((await resale(0,retrieve)).enterpriseResult.replayed,true);
  assert.equal((await post(0,"gift/convert",split)).giftResult.replayed,true);
  assert.equal((await post(0,"gift/send",send)).giftResult.replayed,true);
  assert.equal((await post(0,"recycle/buy",buy)).recycleResult.replayed,true);
  assert.equal((await resale(2,lastBuy)).enterpriseResult.replayed,true);
  assert.equal((await post(2,"inventory/legacy/use",use)).itemUseResult.replayed,true);
  assert.deepEqual(ids.map((_,i)=>cash(i)),balances);
  assert.deepEqual(usage(),exhausted);assert.deepEqual(stats(2),after);
  assert.equal(dbWork(db=>db.prepare("SELECT COUNT(*) n FROM legacy_item_use_history WHERE user_id=?").get(ids[2]).n),1);
  assert.deepEqual(dbWork(db=>db.prepare("PRAGMA foreign_key_check").all()),[]);
  console.log("A1341_HTTP_PROVENANCE",JSON.stringify({actualHTTP:true,sqlite:true,controlledClock:true,controlledShelf:true,originalPrice:300,prices:[1234,2345],faultRollback:true,restarts:2,replay:true,human:false}));
 }finally{
  if(srv)await srv.stop();
  rmSync(directory,{recursive:true,force:true});
 }
});
