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
  if(!existingDirectory){writeFileSync(join(directory,"v66-clock"),String(Date.UTC(2026,11,1,4)));writeFileSync(join(directory,"v66-rng"),"[]");}
  const preload="import {readFileSync,writeFileSync} from 'node:fs';Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v66-clock','utf8'));const real=Math.random;Math.random=function(){const stack=new Error().stack;if(stack.includes('/events.mjs')||stack.includes('/event-effects.mjs')){const path=process.env.DATA_DIR+'/v66-rng',queue=JSON.parse(readFileSync(path,'utf8'));if(!queue.length)throw Error('V66 unexpected event draw');const next=queue.shift();writeFileSync(path,JSON.stringify(queue));return next;}return real();};";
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
import {parseLegacyRetailCatalog} from "../src/retail.mjs";
const t0=Date.UTC(2026,11,1,4);
const original=decodeLegacyText(readFileSync(resolve(root,"../dat_dir/syouhin.cgi")));
const goods=parseLegacyRetailCatalog(original).filter(x=>x.name==="笹かまぼこ");
assert.equal(goods.length,1);
const product=goods[0];
assert.equal(product.sku,"legacy-314");
assert.equal(product.rawFields.length,33);
assert.deepEqual([product.rawFields[11],product.rawFields[12],product.rawFields[17],product.rawFields[21],product.rawFields[22]],["2","5","300","1","回"]);
assert.equal(product.unitPrice,900);

import {parseWholesaleCatalog} from "../src/wholesale.mjs";
const legacyCatalog=parseWholesaleCatalog(original);
async function world(){
 const srv=await start("multi"),dir=srv.directory;
 const sql=(fn,write=false)=>{const d=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:!write});try{assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(),[]);return fn(d);}finally{d.close();}};
 const row=(uid,line)=>sql(d=>d.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? AND source_line=?").get(uid,line));
 const fields=r=>JSON.parse(r.raw_fields_json);
 const snap=()=>sql(d=>({characters:d.prepare("SELECT user_id,money,bank,stats_json FROM characters ORDER BY user_id").all(),...Object.fromEntries(["legacy_inventory_items","legacy_item_usage","legacy_item_use_history","retail_purchases","enterprise_resale_items","recycle_listings","recycle_transactions","gift_events","gift_mail_messages","player_shop_stock","player_shop_sales"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))}));
 const actors=[];
 try{
  for(const i of [1,2,3]){
   const reg=await api(srv.url,"register",{username:"v94_null_"+i,password:"v94-test-password-"+i});
   assert.equal(reg.status,200,JSON.stringify(reg.result));
   const c=await api(srv.url,"character",{name:"來源驗證"+i,gender:"other",stats:defaultStats()},reg.cookie);
   assert.equal(c.status,200,JSON.stringify(c.result));actors.push(reg);
  }
  const call=(who,path,data)=>api(srv.url,path,data,who.cookie);
  const ok=async(who,path,data)=>{const r=await call(who,path,data);assert.equal(r.status,200,path+" "+JSON.stringify(r.result).slice(0,500));return r.result;};
  sql(d=>{const tiles=Array(192).fill("空地");tiles[2]="デパ";tiles[3]="ギフト屋";tiles[4]="リサイ";tiles[5]="問屋";storeTownMap(d,3,{tiles},"web-edited");d.prepare("UPDATE characters SET town_id=3,money=200000000,bank=100000000,stats_json=?").run(JSON.stringify(Object.fromEntries(Object.keys(defaultStats()).map(k=>[k,10000]))));},true);
  const [a,b,c]=actors;
  assert.deepEqual(snap().legacy_inventory_items,[]);
  const h=await ok(a,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"});
  const shopId=h.houses[0].id;
  const built=await ok(a,"enterprise/build",{kind:"resale",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"v94_build_resale"});
  const houseId=built.enterpriseResult.houseId;
  for(const who of actors)await ok(who,"state");
  return {srv,dir,sql,row,fields,snap,actors,call,ok,shopId,houseId};
 }catch(e){await srv.stop();throw e;}
}
test("V94 true HTTP historical gift recycle resale NULL must never infer original price",async()=>{
 const w=await world();let srv=w.srv;
 const {dir,sql,row,fields,snap,actors,houseId}=w;const [a,b,c]=actors;
 const call=(who,path,data)=>api(srv.url,path,data,who.cookie);
 const ok=async(who,path,data)=>{const r=await call(who,path,data);assert.equal(r.status,200,path+" "+JSON.stringify(r.result).slice(0,500));return r.result;};
 const res=(who,args)=>ok(who,"enterprise/resale",{houseId,...args});
 const clock=ms=>writeFileSync(join(dir,"v66-clock"),String(ms));
 const cash=uid=>sql(d=>d.prepare("SELECT money FROM characters WHERE user_id=?").get(uid).money);
 const bank=uid=>sql(d=>d.prepare("SELECT bank FROM characters WHERE user_id=?").get(uid).bank);
 const listing=id=>sql(d=>d.prepare("SELECT * FROM enterprise_resale_items WHERE id=?").get(id));
 const legacy=(origin,line,category,price,qty=1)=>{
  const f=[...product.rawFields];f[0]=category;f[17]=String(price);f[21]=String(qty);f[26]="0";f[30]=String(Math.floor(t0/1000)-3600);f[31]=category==="ギフト商品"?"0":"300";
  if(category==="ギフト商品")f[9]="食料品";
  sql(d=>d.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(1,?,?,?,?,?,?,?,?,0,?)").run(origin,line,f[0],f[1],f[9],qty,f[22],Number(f[30]),JSON.stringify(f)),true);
  const r=row(1,line);assert.equal(r.resale_source_price,null);return r;
 };
 const invariant=(r,price,category,qty=1)=>{
  assert.ok(r);assert.equal(r.resale_source_price,null);assert.equal(r.original_name,product.name);assert.equal(r.category,category);assert.equal(r.durability,qty);
  const f=fields(r);assert.equal(f.length,33);assert.deepEqual([f[0],f[1],f[11],f[12],f[17],f[21],f[22]],[category,product.name,"2","5",String(price),String(qty),"回"]);
 };
 try{
  // Explicit historical migration fixtures, NOT claimed player acquisitions.
  const origins=[["__web_gift__","ギフト商品",300],["__web_recycle__","食料品",1234],["__web_resale__","食料品",1234]];
  let ms=t0;const finalReceipts=[];
  for(const [i,[origin,category,price]] of origins.entries()){
   const item=legacy(origin,6300001+i,category,price);invariant(item,price,category);
   const args={action:"list",itemId:item.id,price:2345,requestId:"v94_old_list_"+i};
   let before=snap();
   assert.equal((await call(b,"enterprise/resale",{houseId,...args})).status,400);assert.deepEqual(snap(),before);
   if(i===0){
    sql(d=>d.exec("CREATE TRIGGER v94_list_fault BEFORE INSERT ON enterprise_resale_items BEGIN SELECT RAISE(ABORT,'v94 null list fault'); END"),true);
    try{const fault=await call(a,"enterprise/resale",{houseId,...args});assert.equal(fault.status,400);assert.match(fault.result.error,/v94 null list fault/);assert.deepEqual(snap(),before);}
    finally{sql(d=>d.exec("DROP TRIGGER v94_list_fault"),true);}
   }
   const l=(await res(a,args)).enterpriseResult;
   assert.equal(listing(l.listingId).source_price,null);assert.equal(fields(listing(l.listingId))[17],"2345");assert.equal(row(1,item.source_line),undefined);
   before=snap();assert.equal((await res(a,args)).enterpriseResult.replayed,true);assert.deepEqual(snap(),before);
   const buy={action:"buy",listingId:l.listingId,requestId:"v94_owner_buy_"+i};
   const bought=(await res(a,buy)).enterpriseResult;assert.equal(bought.cashDebit,0);
   const held=row(1,bought.sourceLine);invariant(held,2345,category);
   ms=Math.max(ms+60000,(held.purchased_at+60)*1000);clock(ms);
   const second=(await res(a,{action:"list",itemId:held.id,price:3456,requestId:"v94_old_relist_"+i})).enterpriseResult;
   assert.equal(listing(second.listingId).source_price,null);
   const pay={action:"buy",listingId:second.listingId,requestId:"v94_guest_buy_"+i};
   const buyerCash=cash(3),sellerBank=bank(1);
   const bought2=(await res(c,pay)).enterpriseResult;assert.equal(bought2.cashDebit,3456);assert.equal(cash(3),buyerCash-3456);assert.equal(bank(1),sellerBank+3456);
   invariant(row(3,bought2.sourceLine),3456,category);finalReceipts.push({pay,line:bought2.sourceLine,category});
   before=snap();assert.equal((await res(c,pay)).enterpriseResult.replayed,true);assert.deepEqual(snap(),before);
  }
  // Unknown source must also remain unknown through actual split gift and recycling.
  const old=legacy("__web_resale__",6300010,"食料品",1234,2);
  const gift=(await ok(a,"gift/convert",{sourceLine:old.source_line,quantity:1,requestId:"v94_old_gift"})).giftResult;
  invariant(row(1,old.source_line),1234,"食料品");invariant(row(1,gift.giftSourceLine),1234,"ギフト");
  const sent=(await ok(a,"gift/send",{sourceLine:gift.giftSourceLine,quantity:1,recipientName:"來源驗證2",message:"缺證不補價",requestId:"v94_old_send"})).giftResult;
  const received=row(2,sent.giftSourceLine);invariant(received,1234,"ギフト商品");assert.equal(fields(received)[31],"0");
  clock(Math.max(ms+31*60000,(received.purchased_at+30*60)*1000));
  for(const who of actors)await ok(who,"state");
  const sell=(await ok(b,"recycle/sell",{sourceLine:sent.giftSourceLine,requestId:"v94_old_recycle"})).recycleResult;
  const shelf=sql(d=>d.prepare("SELECT * FROM recycle_listings WHERE id=?").get(sell.newListingId));
  assert.equal(shelf.resale_source_price,null);assert.equal(fields(shelf)[17],"1234");assert.equal(sell.amount,0);
  const getBack={listingId:sell.newListingId,requestId:"v94_old_recycle_buy"};
  const recovered=(await ok(a,"recycle/buy",getBack)).recycleResult;
  invariant(row(1,recovered.sourceLine),1234,"食料品");
  const saved=snap();await srv.stop({preserveData:true});srv=await start("multi",null,dir);
  assert.deepEqual(snap(),saved);
  for(const x of finalReceipts){assert.equal((await res(c,x.pay)).enterpriseResult.replayed,true);invariant(row(3,x.line),3456,x.category);}
  assert.equal((await ok(a,"recycle/buy",getBack)).recycleResult.replayed,true);assert.deepEqual(snap(),saved);
  console.log("V94_HISTORICAL_NULL "+JSON.stringify({origins:origins.map(x=>x[0]),initialPrices:origins.map(x=>x[2]),reprices:[2345,3456],nullPreserved:true,immutableEffectFields:true,actualBuyerCash:true,sellerBank:true,crossDenied:true,faultRollback:true,giftRecycle:true,replayRestart:true,controlledHistoricalRows:true,actualHTTP:true,sqlite:true,human:false}));
 }finally{await srv.stop();}
});
test("V94 actual direct retail and own player store receipts preserve provable catalogue f17 on split gift and recycle",async()=>{
 const w=await world();let srv=w.srv;
 const {dir,sql,row,fields,snap,actors,shopId}=w;const [a,b,c]=actors;
 const ok=async(who,path,data)=>{const r=await api(srv.url,path,data,who.cookie);assert.equal(r.status,200,path+" "+JSON.stringify(r.result).slice(0,500));return r.result;};
 const cash=uid=>sql(d=>d.prepare("SELECT money FROM characters WHERE user_id=?").get(uid).money);
 const prove=(r,price)=>{assert.ok(r);assert.equal(r.resale_source_price,price);assert.equal(fields(r)[17],String(price));};
 try{
  const state=await ok(a,"state");assert.ok(state.retailAvailable.includes("depart1"));
  sql(d=>{const found=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' AND sku=?").get(product.sku);if(found)d.prepare("UPDATE retail_stock SET remaining=3 WHERE shop='depart1' AND sku=?").run(product.sku);else{const slot=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' ORDER BY position LIMIT 1").get();assert.ok(slot);d.prepare("UPDATE retail_stock SET sku=?,remaining=3 WHERE shop='depart1' AND position=?").run(product.sku,slot.position);}},true);
  const cash0=cash(1);await ok(a,"retail/buy",{shop:"depart1",sku:product.sku,quantity:3,payment:"cash",requestId:"v94_direct_retail"});
  assert.equal(cash(1),cash0-2700);
  const receipt=sql(d=>d.prepare("SELECT * FROM retail_purchases WHERE user_id=1 AND request_id='v94_direct_retail'").get());
  assert.equal(receipt.paid,2700);const retail=row(1,receipt.source_line);
  assert.equal(retail.original_id,"__web_retail__");assert.equal(retail.resale_source_price,null);assert.equal(fields(retail)[17],"300");
  const gift=(await ok(a,"gift/convert",{sourceLine:retail.source_line,quantity:1,requestId:"v94_retail_gift"})).giftResult;
  prove(row(1,gift.giftSourceLine),300);
  const sent=(await ok(a,"gift/send",{sourceLine:gift.giftSourceLine,quantity:1,recipientName:"來源驗證2",message:"直購可證",requestId:"v94_retail_send"})).giftResult;
  prove(row(2,sent.giftSourceLine),300);
  await ok(a,"house/room/config",{houseId:shopId,slots:[{type:"1",title:"來源商店"}]});
  const shop=await ok(a,"state");assert.equal(shop.wholesaleAvailable,true);
  const pick=shop.wholesaleGoods.find(x=>{const p=legacyCatalog.find(y=>y.sku===x.sku);return p&&p.unit==="回"&&p.durability>0&&p.durability<=100&&p.name!=="クーポン"&&shop.shopCategories.includes(x.category)&&!["スーパー","ギフト"].includes(x.category)&&x.price>=10&&x.price<=10000&&x.stock>=2;});
  assert.ok(pick,"原版問屋當日貨架須有合法可轉禮回耐久商品");
  const originalStore=legacyCatalog.find(x=>x.sku===pick.sku);assert.equal(originalStore.basePrice,pick.price);
  await ok(a,"shop/config",{houseId:shopId,category:pick.category,title:"來源商店"});
  await ok(a,"wholesale/buy",{houseId:shopId,sku:pick.sku,quantity:2,requestId:"v94_wholesale"});
  const view=await ok(a,"shop/visit?houseId="+shopId);const listed=view.items.find(x=>x.sku===pick.sku);assert.ok(listed);
  const beforeStore=cash(1);
  const bought=(await ok(a,"shop/buy",{houseId:shopId,sku:pick.sku,quantity:2,payment:"cash",requestId:"v94_own_store_buy"})).playerStoreResult;
  assert.equal(bought.paid,listed.price*2);assert.equal(cash(1),beforeStore-bought.paid);
  const store=row(1,bought.sourceLine);assert.equal(store.original_id,"__web_store__");assert.equal(store.resale_source_price,null);assert.equal(fields(store)[17],String(originalStore.basePrice));
  const split=(await ok(a,"gift/convert",{sourceLine:store.source_line,quantity:originalStore.durability,requestId:"v94_store_gift"})).giftResult;
  prove(row(1,split.giftSourceLine),originalStore.basePrice);
  const sent2=(await ok(a,"gift/send",{sourceLine:split.giftSourceLine,quantity:originalStore.durability,recipientName:"來源驗證3",message:"自店直購",requestId:"v94_store_send"})).giftResult;
  prove(row(3,sent2.giftSourceLine),originalStore.basePrice);
  writeFileSync(join(dir,"v66-clock"),String(t0+31*60000));
  for(const who of actors)await ok(who,"state");
  for(const [who,line,price,id] of [[a,retail.source_line,300,"retail"],[a,store.source_line,originalStore.basePrice,"store"]]){
   const sale=(await ok(who,"recycle/sell",{sourceLine:line,requestId:"v94_direct_recycle_"+id})).recycleResult;
   const shelf=sql(d=>d.prepare("SELECT * FROM recycle_listings WHERE id=?").get(sale.newListingId));
   assert.equal(shelf.resale_source_price,price);assert.equal(fields(shelf)[17],String(price));
   const got=(await ok(who,"recycle/buy",{listingId:sale.newListingId,requestId:"v94_direct_rebuy_"+id})).recycleResult;
   prove(row(1,got.sourceLine),price);
  }
  const saved=snap();await srv.stop({preserveData:true});srv=await start("multi",null,dir);assert.deepEqual(snap(),saved);
  assert.deepEqual(JSON.parse(readFileSync(join(dir,"v66-rng"),"utf8")),[]);
  console.log("V94_DIRECT_PROVENANCE "+JSON.stringify({retailSource:300,retailPaid:2700,storeSku:pick.sku,storeSource:originalStore.basePrice,storePaid:bought.paid,ownStore:true,actualPurchase:true,splitGiftMail:true,recycle:true,restart:true,noInventoryInjection:true,controlledShelfMoneyClock:true,actualHTTP:true,sqlite:true,human:false}));
 }finally{await srv.stop();}
});
