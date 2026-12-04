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
test("V90 true HTTP repriced original food provenance through split gift, mail, recycle, resale, use and restart",async()=>{
 let srv=await start("multi"),dir=srv.directory;
 try{
   const actors=[];
   for(const i of [1,2,3]){
     const a=await api(srv.url,"register",{username:"v90_provenance_"+i,password:"v90-provenance-pass-"+i});
     assert.equal(a.status,200,JSON.stringify(a.result));
     const c=await api(srv.url,"character",{name:"來源價格"+i,gender:"other",stats:defaultStats()},a.cookie);
     assert.equal(c.status,200,JSON.stringify(c.result));actors.push(a);
   }
   const [a,b,c]=actors;
   const call=(who,path,data)=>api(srv.url,path,data,who.cookie);
   async function ok(who,path,data){const r=await call(who,path,data);assert.equal(r.status,200,JSON.stringify(r.result));return r.result;}
   const sql=(fn,write=false)=>{const d=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:!write});try{assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(),[]);return fn(d);}finally{d.close();}};
   const row=(uid,line)=>sql(d=>d.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? AND source_line=?").get(uid,line));
   const fields=r=>JSON.parse(r.raw_fields_json);
   const prove=(r,price,origin,category,qty)=>{assert.ok(r);assert.equal(r.original_name,product.name);assert.equal(r.resale_source_price,300);assert.equal(r.original_id,origin);assert.equal(r.category,category);assert.equal(r.durability,qty);const f=fields(r);assert.equal(f.length,33);assert.deepEqual([f[0],f[1],f[11],f[12],f[17],f[21],f[22]],[category,product.name,"2","5",String(price),String(qty),"回"]);};
   const snap=()=>sql(d=>({characters:d.prepare("SELECT user_id,money,bank,stats_json FROM characters ORDER BY user_id").all(),...Object.fromEntries(["legacy_inventory_items","legacy_item_usage","legacy_item_use_history","retail_purchases","enterprise_resale_items","recycle_listings","recycle_transactions","gift_events","gift_mail_messages"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))}));
   const cash=uid=>sql(d=>d.prepare("SELECT money FROM characters WHERE user_id=?").get(uid).money);
   sql(d=>{const tiles=Array(192).fill("空地");tiles[2]="デパ";tiles[3]="ギフト屋";tiles[4]="リサイ";storeTownMap(d,3,{tiles},"web-edited");d.prepare("UPDATE characters SET town_id=3,money=200000000,bank=0,stats_json=?").run(JSON.stringify(Object.fromEntries(Object.keys(defaultStats()).map(k=>[k,10000]))));},true);
   assert.deepEqual(snap().legacy_inventory_items,[]);
   await ok(a,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"});
   const built=await ok(a,"enterprise/build",{kind:"resale",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"v90_resale_build"});
   const houseId=built.enterpriseResult.houseId;
   const resale=(who,data)=>ok(who,"enterprise/resale",{houseId,...data});
   const state=await ok(a,"state");assert.ok(state.retailAvailable.includes("depart1"));
   sql(d=>{const found=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' AND sku=?").get(product.sku);if(found)d.prepare("UPDATE retail_stock SET remaining=3 WHERE shop='depart1' AND sku=?").run(product.sku);else{const slot=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' ORDER BY position LIMIT 1").get();assert.ok(slot);d.prepare("UPDATE retail_stock SET sku=?,remaining=3 WHERE shop='depart1' AND position=?").run(product.sku,slot.position);}},true);
   const purchase={shop:"depart1",sku:product.sku,quantity:3,payment:"cash",requestId:"v90_paid_retail"};
   const before=cash(1);await ok(a,"retail/buy",purchase);assert.equal(cash(1),before-2700);
   const receipt=sql(d=>d.prepare("SELECT * FROM retail_purchases WHERE user_id=1 AND request_id=?").get(purchase.requestId));
   assert.equal(receipt.paid,2700);assert.equal(receipt.quantity,3);
   const initial=row(1,receipt.source_line);assert.equal(initial.resale_source_price,null);assert.equal(initial.durability,3);assert.equal(initial.category,"食料品");assert.equal(fields(initial)[17],"300");
   const listArgs={action:"list",itemId:initial.id,price:1234,requestId:"v90_first_list"};
   const denied=await call(b,"enterprise/resale",{houseId,...listArgs});assert.equal(denied.status,400);
   const basic=decodeLegacyText(readFileSync(resolve(root,"../basic.cgi")));
   const wait=Number(basic.match(/\$uritobasi_kisei\s*=\s*(\d+)\s*;/)?.[1]);
   assert.equal(wait,60);
   const firstEligible=initial.purchased_at*1000+wait*1000;
   writeFileSync(join(dir,"v66-clock"),String(firstEligible-1000));
   await ok(a,"state");const beforeInterval=snap();
   const early=await call(a,"enterprise/resale",{houseId,...listArgs});
   assert.equal(early.status,400);assert.match(early.result.error,/購入後未達販賣間隔/);assert.deepEqual(snap(),beforeInterval);
   writeFileSync(join(dir,"v66-clock"),String(firstEligible));
   const listed=(await resale(a,listArgs)).enterpriseResult;
   const shelf=sql(d=>d.prepare("SELECT * FROM enterprise_resale_items WHERE id=?").get(listed.listingId));assert.equal(shelf.source_price,300);assert.equal(fields(shelf)[17],"1234");assert.equal(row(1,initial.source_line),undefined);
   const retrieve={action:"buy",listingId:listed.listingId,requestId:"v90_owner_retrieve"};
   const retrieved=(await resale(a,retrieve)).enterpriseResult;assert.equal(retrieved.cashDebit,0);
   prove(row(1,retrieved.sourceLine),1234,"__web_resale__","食料品",3);
   const convert={sourceLine:retrieved.sourceLine,quantity:2,requestId:"v90_split_gift"};
   const beforeGift=cash(1);const converted=(await ok(a,"gift/convert",convert)).giftResult;assert.equal(cash(1),beforeGift-50000);assert.notEqual(converted.giftSourceLine,retrieved.sourceLine);
   prove(row(1,retrieved.sourceLine),1234,"__web_resale__","食料品",1);prove(row(1,converted.giftSourceLine),1234,"__web_gift__","ギフト",2);
   let saved=snap();assert.equal((await ok(a,"gift/convert",convert)).giftResult.replayed,true);assert.deepEqual(snap(),saved);
   const mail={sourceLine:converted.giftSourceLine,quantity:1,recipientName:"來源價格2",message:"來源價格傳遞",requestId:"v90_send_food"};
   const sent=(await ok(a,"gift/send",mail)).giftResult;
   const received=row(2,sent.giftSourceLine);
   prove(received,1234,"__web_gift__","ギフト商品",1);assert.equal(fields(received)[31],"0");
   prove(row(1,converted.giftSourceLine),1234,"__web_gift__","ギフト",1);
   saved=snap();assert.equal((await ok(a,"gift/send",mail)).giftResult.replayed,true);assert.deepEqual(snap(),saved);
   const sell={sourceLine:sent.giftSourceLine,requestId:"v90_recycle_sell"};
   // Exact elapsed time from the actual receipt, not an injected purchased_at.
   const ready=Math.max(t0+31*60000,received.purchased_at*1000+30*60000);
   writeFileSync(join(dir,"v66-clock"),String(ready));
   await ok(b,"state");await ok(a,"state");await ok(c,"state");
   saved=snap();
   const wrong=await call(c,"recycle/sell",sell);assert.equal(wrong.status,400);assert.deepEqual(snap(),saved);
   sql(d=>d.exec("CREATE TRIGGER v90_shelf_fault BEFORE INSERT ON recycle_listings BEGIN SELECT RAISE(ABORT,'v90 provenance shelf fault'); END"),true);
   try{const fault=await call(b,"recycle/sell",sell);assert.equal(fault.status,400);assert.match(fault.result.error,/v90 provenance shelf fault/);assert.deepEqual(snap(),saved);}finally{sql(d=>d.exec("DROP TRIGGER v90_shelf_fault"),true);}
   const sold=(await ok(b,"recycle/sell",sell)).recycleResult;assert.equal(sold.amount,0);assert.equal(row(2,sent.giftSourceLine),undefined);
   const rec=sql(d=>d.prepare("SELECT * FROM recycle_listings WHERE id=?").get(sold.newListingId));
   assert.deepEqual([rec.resale_source_price,rec.category,rec.quantity,rec.sale_price,fields(rec)[17],fields(rec)[31]],[300,"食料品",1,0,"1234","0"]);
   const buy={listingId:sold.newListingId,requestId:"v90_recycle_buy"};
   const bought=(await ok(a,"recycle/buy",buy)).recycleResult;assert.equal(bought.amount,0);
   const recovered=row(1,bought.sourceLine);prove(recovered,1234,"__web_recycle__","食料品",1);
   saved=snap();assert.equal((await ok(a,"recycle/buy",buy)).recycleResult.replayed,true);assert.deepEqual(snap(),saved);
   assert.equal((await call(c,"recycle/buy",{...buy,requestId:"v90_already_sold"})).status,400);assert.deepEqual(snap(),saved);
   writeFileSync(join(dir,"v66-clock"),String(Math.max(ready+60000,recovered.purchased_at*1000+wait*1000)));
   const relist={action:"list",itemId:recovered.id,price:2345,requestId:"v90_second_list"};
   const relisted=(await resale(a,relist)).enterpriseResult;
   const second=sql(d=>d.prepare("SELECT * FROM enterprise_resale_items WHERE id=?").get(relisted.listingId));assert.equal(second.source_price,300);assert.equal(fields(second)[17],"2345");
   const finalBuy={action:"buy",listingId:relisted.listingId,price:1,requestId:"v90_final_buy"};
   const beforeFinal=cash(3),final=(await resale(c,finalBuy)).enterpriseResult;
   assert.equal(final.cashDebit,2345);assert.equal(cash(3),beforeFinal-2345);
   const finalRow=row(3,final.sourceLine);prove(finalRow,2345,"__web_resale__","食料品",1);
   const stats=()=>sql(d=>JSON.parse(d.prepare("SELECT stats_json FROM characters WHERE user_id=3").get().stats_json));
   const beforeStats=stats(),use={sourceLine:final.sourceLine,requestId:"v90_food_use"};
   const eaten=(await ok(c,"inventory/legacy/use",use)).itemUseResult;assert.equal(eaten.replayed,false);
   for(const key of Object.keys(beforeStats))assert.equal(stats()[key],beforeStats[key]+(key==="tairyoku"?2:key==="kenkou"?5:0),key);
   assert.equal(sql(d=>d.prepare("SELECT remaining FROM legacy_item_usage WHERE user_id=3 AND source_line=?").get(final.sourceLine).remaining),0);
   assert.equal(sql(d=>d.prepare("SELECT COUNT(*) n FROM legacy_item_use_history WHERE user_id=3").get().n),1);
   saved=snap();assert.equal((await ok(c,"inventory/legacy/use",use)).itemUseResult.replayed,true);assert.deepEqual(snap(),saved);
   await srv.stop({preserveData:true});srv=await start("multi",null,dir);
   assert.deepEqual(snap(),saved);
   assert.equal((await resale(c,finalBuy)).enterpriseResult.replayed,true);
   assert.equal((await ok(c,"inventory/legacy/use",use)).itemUseResult.replayed,true);
   assert.equal((await ok(a,"recycle/buy",buy)).recycleResult.replayed,true);
   assert.deepEqual(snap(),saved);
   assert.deepEqual(JSON.parse(readFileSync(join(dir,"v66-rng"),"utf8")),[]);
   console.log("V90_PROVENANCE "+JSON.stringify({sourcePrice:300,prices:[1234,2345],retailPaid:2700,conversionFee:50000,recyclePayout:0,finalDebit:2345,statDelta:{tairyoku:2,kenkou:5},actualHTTP:true,sqlite:true,noInventoryInjection:true,controlledShelf:true,controlledMoney:true,controlledStats:true,controlledClock:true,rollback:true,replay:true,restart:true,chrome:false,human:false}));
 }finally{await srv.stop();}
});
