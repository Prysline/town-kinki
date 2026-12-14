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
import {decodeLegacyText,parseLegacyJobs} from "../src/engine.mjs";
import {parseFamilyRules} from "../src/social-family-source.mjs";
const t0=Date.UTC(2026,11,1,4),day=86400000;
const source=name=>decodeLegacyText(readFileSync(resolve(root,"../"+name)));
const jobs=parseLegacyJobs(source("dat_dir/job.cgi"));
const rules=parseFamilyRules(source("town_ini.cgi"),source("kekkon.cgi"),source("dat_dir/love.cgi"));
const clock=(srv,t)=>writeFileSync(join(srv.directory,"v66-clock"),String(t));
async function actors(srv){
 const out=[];for(const i of [1,2,3]){
  const a=await api(srv.url,"register",{username:"v66_actor_"+i,password:"v66-password-"+i});assert.equal(a.status,200);
  assert.equal((await api(srv.url,"character",{name:"事件券居民"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);out.push(a);
 }return out;
}
function inspect(dir,sql,write=false){
 const db=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:!write});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return sql(db);}finally{db.close();}
}


const rng=(srv,values)=>writeFileSync(join(srv.directory,"v66-rng"),JSON.stringify(values));
const used=srv=>assert.deepEqual(JSON.parse(readFileSync(join(srv.directory,"v66-rng"),"utf8")),[]);
const original=new TextDecoder("utf-8",{fatal:true}).decode(readFileSync(resolve(root,"../command.pl")));
const mailDo=original.slice(original.indexOf("sub mail_do {"));
assert.ok(mailDo.indexOf("&gift_souhu_syori;")>=0);
assert.ok(mailDo.indexOf("&gift_souhu_syori;")<mailDo.indexOf("$kpoint -= $in{'okuru_kpoint'};"));
assert.ok(mailDo.includes("$aite_kpoint += $in{'okuru_kpoint'};"));
assert.match(source("event.pl"),/if \(\$event_rand == 30\)\s*\{\s*\$my_rand = int\(rand\(5\)\)\+1;\s*&coupon_get\(\$my_rand\);/);
const goods=source("dat_dir/syouhin.cgi").split(/\r?\n/).map(x=>x.split("<>"));
assert.equal(goods[264][1],"コーヒー");assert.equal(Number(goods[264][17])*3,1500);assert.equal(goods[264][21],"1");
test("V79 actual HTTP original simultaneous normal gift or active coupon plus K points, acquisition, failure and restart",async()=>{
 let srv=await start("multi"),dir=srv.directory;
 try{
   const [a,b,c]=await actors(srv),call=(who,path,data)=>api(srv.url,path,data,who.cookie);
   const state=async who=>{const r=await call(who,"state");assert.equal(r.status,200,JSON.stringify(r.result));return r.result;};
   const sql=(fn,write=false)=>inspect(dir,fn,write);
   const snap=()=>sql(d=>({balances:d.prepare("SELECT user_id,kpoint FROM characters ORDER BY user_id").all().map(x=>x.kpoint),...Object.fromEntries(["character_coupons","character_events","retail_purchases","legacy_inventory_items","legacy_item_usage","gift_events","gift_mail_messages","private_mail_events"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))}));
   sql(d=>{const tiles=Array(192).fill("空地");tiles[0]="ギフト屋";tiles[1]="クーポン";tiles[2]="デパ";storeTownMap(d,0,{tiles},"web-edited");d.prepare("UPDATE characters SET stats_json=?").run(JSON.stringify({...defaultStats(),love:200}));d.exec("UPDATE characters SET kpoint=CASE user_id WHEN 1 THEN 12 WHEN 2 THEN -4 ELSE 8 END");},true);
   for(const who of [a,b,c])assert.equal((await state(who)).couponBalance,0);
   assert.deepEqual(snap().legacy_inventory_items,[]);assert.deepEqual(snap().character_coupons,[]);
   for(const [i,who] of [a,b,c].entries())assert.equal((await call(who,"family/action",{action:"register",input:{comment:"複合附件"+i},requestId:"v79_profile_"+i})).status,200);
   clock(srv,t0+day);rng(srv,[0,(30-.5)/44,.999,.9,.9]);
   for(const [i,who] of [a,b,c].entries()){const r=await api(srv.url,"login",{username:"v66_actor_"+(i+1),password:"v66-password-"+(i+1)});assert.equal(r.status,200,JSON.stringify(r.result));assert.ok(r.cookie);who.cookie=r.cookie;assert.equal((await state(who)).couponBalance,i===0?5:0);}
   used(srv);const earned=snap();assert.deepEqual(earned.character_coupons.map(r=>[r.user_id,r.quantity]),[[1,5]]);assert.equal(earned.character_events[0].original_id,30);assert.deepEqual(JSON.parse(earned.character_events[0].effects_json),{coupons:5});
   const beforeBuy=await state(a);assert.ok(beforeBuy.retailAvailable.includes("depart1"));
   sql(d=>{const sku="legacy-265";const found=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' AND sku=?").get(sku);if(found)d.prepare("UPDATE retail_stock SET remaining=1 WHERE shop='depart1' AND sku=?").run(sku);else{const slot=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' ORDER BY position LIMIT 1").get();assert.ok(slot);d.prepare("UPDATE retail_stock SET sku=?,remaining=1 WHERE shop='depart1' AND position=?").run(sku,slot.position);}},true);
   const purchase={shop:"depart1",sku:"legacy-265",quantity:1,payment:"cash",requestId:"v79_buy_coffee"};
   const bought=await call(a,"retail/buy",purchase);assert.equal(bought.status,200,JSON.stringify(bought.result));assert.equal(bought.result.character.money,beforeBuy.character.money-1500);
   const owned=bought.result.giftSources.find(x=>x.name==="コーヒー"&&x.canConvert);assert.ok(owned);assert.equal(owned.quantity,1);
   const convert={sourceLine:owned.sourceLine,quantity:0,requestId:"v79_convert_coffee"};
   const converted=await call(a,"gift/convert",convert);assert.equal(converted.status,200,JSON.stringify(converted.result));assert.equal(converted.result.character.money,bought.result.character.money-50000);
   const gift=converted.result.giftSources.find(x=>x.name==="コーヒー"&&x.canSend);assert.ok(gift);assert.equal(gift.quantity,1);
   const ordinary={sourceLine:gift.sourceLine,quantity:1,recipientName:"事件券居民2",message:"ありがとう　普通禮品とポイント",requestId:"v79_ordinary_combo",kpointAmount:5};
   const coupon={giftCoupon:true,quantity:3,recipientName:"事件券居民3",message:"ありがとう　券とポイント",requestId:"v79_coupon_combo",kpointAmount:4};
   async function faultCheck(req,excess){
     const before=snap();
     assert.equal((await call(a,"gift/send",{...req,kpointAmount:excess})).status,400);assert.deepEqual(snap(),before);
     sql(d=>d.exec("CREATE TRIGGER v79_combo_copy_fault BEFORE UPDATE OF kpoint_amount ON gift_mail_messages WHEN NEW.direction='sent' BEGIN SELECT RAISE(ABORT,'v79 combo copy fault'); END"),true);
     const fail=await call(a,"gift/send",req);assert.equal(fail.status,400);assert.match(fail.result.error,/v79 combo copy fault/);assert.deepEqual(snap(),before);
     sql(d=>d.exec("DROP TRIGGER v79_combo_copy_fault"),true);
   }
   async function loseAndReplay(req){
     const r=await fetch(srv.url+"/api/gift/send",{method:"POST",headers:{"Content-Type":"application/json",Cookie:a.cookie},body:JSON.stringify(req)});assert.equal(r.status,200);await r.body?.cancel();
     const committed=snap();const event=committed.gift_events.find(x=>x.request_id===req.requestId);assert.ok(event);assert.equal(event.kpoint_amount,req.kpointAmount);
     const copies=committed.gift_mail_messages.filter(x=>x.event_id===event.id);assert.equal(copies.length,2);assert.deepEqual(copies.map(x=>x.direction).sort(),["inbox","sent"]);assert.ok(copies.every(x=>x.kpoint_amount===req.kpointAmount&&x.message===req.message&&x.quantity===req.quantity));assert.equal(committed.private_mail_events.filter(x=>x.message===req.message).length,0);
     const replay=await call(a,"gift/send",req);assert.equal(replay.status,200);assert.equal(replay.result.giftResult.replayed,true);assert.equal(replay.result.giftResult.kpointAmount,req.kpointAmount);assert.deepEqual(snap(),committed);
     assert.equal((await call(a,"gift/send",{...req,kpointAmount:req.kpointAmount-1})).status,400);assert.deepEqual(snap(),committed);
     return event;
   }
   const initial=snap();assert.equal((await call(c,"gift/send",{...ordinary,recipientName:"事件券居民2",requestId:"v79_wrong_owner"})).status,400);assert.deepEqual(snap(),initial);
   await faultCheck(ordinary,13);await loseAndReplay(ordinary);assert.deepEqual(snap().balances,[7,1,8]);
   assert.equal((await state(a)).giftSources.some(x=>x.sourceLine===gift.sourceLine&&x.canSend),false);
   const bs=await state(b),bm=bs.mailbox.find(x=>x.message===ordinary.message);assert.equal(bm.giftName,"コーヒー");assert.equal(bm.kpointAmount,5);assert.equal(bm.quantity,1);
   assert.ok(bs.giftSources.some(x=>x.name==="コーヒー"&&x.quantity===1));
   await faultCheck(coupon,8);await loseAndReplay(coupon);assert.deepEqual(snap().balances,[3,1,12]);
   assert.equal((await state(a)).couponBalance,2);const cs=await state(c);assert.equal(cs.couponBalance,0);assert.equal(cs.physicalCouponSaleOptions[0].quantity,3);
   const cm=cs.mailbox.find(x=>x.message===coupon.message);assert.equal(cm.giftName,"クーポン");assert.equal(cm.kpointAmount,4);assert.equal(cm.quantity,3);
   assert.ok(!(await state(c)).mailbox.some(x=>x.message===ordinary.message));assert.ok(!(await state(b)).mailbox.some(x=>x.message===coupon.message));
   const final=snap();assert.deepEqual(final.character_coupons.map(r=>[r.user_id,r.quantity]),[[1,2]]);
   await srv.stop({preserveData:true});srv=await start("multi",null,dir);
   for(const req of [ordinary,coupon]){const r=await call(a,"gift/send",req);assert.equal(r.status,200);assert.equal(r.result.giftResult.replayed,true);assert.equal(r.result.giftResult.kpointAmount,req.kpointAmount);}
   assert.deepEqual(snap(),final);used(srv);
   console.log("V79_COMBINED_MAIL "+JSON.stringify({actualHTTP:true,sqlite:true,sourceEvent30:true,earnedCoupons:5,ordinaryPaidPurchase:true,paidConversion:50000,couponSent:3,kpointSent:9,controlledInitialKpoints:true,controlledShelf:true,controlledEventRng:true,controlledClock:true,controlledLove:true,noInventoryInjection:true,noCouponInjection:true,faultRollback:true,responseBodyDiscarded:true,receiptReplay:true,sameMailCopies:true,crossAccount:true,restart:true,chrome:false,human:false}));
 }finally{await srv.stop();}
});
