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

import {recordFamilyMailInTransaction} from "../src/private-mail.mjs";

assert.match(source("event.pl"),/if \(\$event_rand == 30\)\s*\{\s*\$my_rand = int\(rand\(5\)\)\+1;\s*&coupon_get\(\$my_rand\);/);
const rng=(srv,values)=>writeFileSync(join(srv.directory,"v66-rng"),JSON.stringify(values));
const used=srv=>assert.deepEqual(JSON.parse(readFileSync(join(srv.directory,"v66-rng"),"utf8")),[]);
test("V66 actual source event #30 coupons -> family and general gift, paid conversion, redemption and physical sale",async()=>{
 let srv=await start("multi"),dir=srv.directory;
 try{
 const [a,b,c]=await actors(srv),call=(who,path,data)=>api(srv.url,path,data,who.cookie),family=(who,data)=>call(who,"family/action",data);
 const state=async who=>{const r=await call(who,"state");assert.equal(r.status,200,JSON.stringify(r.result));return r.result;};
 inspect(dir,d=>{const tiles=Array(192).fill("空地");tiles[0]="ギフト屋";tiles[1]="クーポン";storeTownMap(d,0,{tiles},"web-edited");d.prepare("UPDATE characters SET stats_json=?").run(JSON.stringify({...defaultStats(),love:200}));},true);
 const snap=()=>inspect(dir,d=>Object.fromEntries(["character_coupons","character_events","legacy_inventory_items","legacy_item_usage","gift_events","coupon_redemptions","physical_coupon_sales"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
 for(const who of [a,b,c])assert.equal((await state(who)).couponBalance,0);assert.deepEqual(snap().character_coupons,[]);assert.deepEqual(snap().legacy_inventory_items,[]);
 for(const [i,who] of [a,b,c].entries())assert.equal((await family(who,{action:"register",input:{comment:"事件券"+i},requestId:"v66_profile_"+i})).status,200);
 // Advance only controlled clock. Real event transaction owns the coupon accrual; no balance writes.
 clock(srv,t0+day);rng(srv,[0,(30-.5)/44,.999,.9,.9]);
 for(const [i,who] of [a,b,c].entries()){const r=await api(srv.url,"login",{username:"v66_actor_"+(i+1),password:"v66-password-"+(i+1)});assert.equal(r.status,200,JSON.stringify(r.result));assert.ok(r.cookie);who.cookie=r.cookie;assert.equal((await state(who)).couponBalance,i===0?5:0);}
 used(srv);const event=snap();assert.deepEqual(event.character_coupons.map(r=>[r.user_id,r.quantity]),[[1,5]]);assert.equal(event.character_events.length,1);assert.equal(event.character_events[0].original_id,30);assert.deepEqual(JSON.parse(event.character_events[0].effects_json),{coupons:5});assert.deepEqual(snap(),event);
 const invite={action:"invite",kind:"lover",target:2,message:"原版事件券",giftCoupon:true,requestId:"v66_family_invite"};assert.equal((await family(a,invite)).status,200);assert.equal((await state(a)).couponBalance,4);
 const general={giftCoupon:true,quantity:3,recipientName:"事件券居民3",message:"一般三張",requestId:"v66_general_send"};assert.equal((await call(a,"gift/send",general)).status,200);assert.equal((await state(a)).couponBalance,1);
 const bs=await state(b),cs=await state(c);assert.equal(bs.couponBalance,0);assert.equal(cs.couponBalance,0);const bItem=bs.giftSources.find(x=>x.name==="クーポン"),cItem=cs.physicalCouponSaleOptions[0];assert.ok(bItem?.canConvert);assert.equal(cItem.quantity,3);assert.equal(cItem.canSell,false);
 const conv={sourceLine:bItem.sourceLine,quantity:1,requestId:"v66_convert"};const converted=await call(b,"gift/convert",conv);assert.equal(converted.status,200,JSON.stringify(converted.result));assert.equal(converted.result.character.money,bs.character.money-50000);assert.equal(converted.result.couponBalance,1);
 const redeem={sourceIndex:0,originalName:"福引券",requestId:"v66_redeem"};const redeemed=await call(b,"coupon/redeem",redeem);assert.equal(redeemed.status,200,JSON.stringify(redeemed.result));assert.equal(redeemed.result.couponBalance,0);assert.equal(redeemed.result.couponRedemptions.length,1);
 assert.deepEqual((await call(b,"inventory/open",{})).result,{removed:true});
 const sale={itemId:cItem.itemId,sourceLine:cItem.sourceLine,requestId:"v66_coupon_sale"};const before=snap();assert.equal((await call(c,"inventory/coupon/sell",sale)).status,400);assert.equal((await call(b,"inventory/coupon/sell",sale)).status,400);assert.deepEqual(snap(),before);
 clock(srv,t0+day+61000);assert.equal((await state(c)).physicalCouponSaleOptions[0].canSell,true);
 const sold=await call(c,"inventory/coupon/sell",sale);assert.equal(sold.status,200,JSON.stringify(sold.result));assert.equal(sold.result.physicalCouponSaleResult.quantity,3);assert.equal(sold.result.physicalCouponSaleResult.price,0);assert.equal(sold.result.character.money,cs.character.money);assert.deepEqual(sold.result.physicalCouponSaleOptions,[]);
 const final=snap();assert.deepEqual(final.character_coupons.map(x=>[x.user_id,x.quantity]),[[1,1]]);assert.equal(final.character_events.length,1);assert.equal(final.coupon_redemptions.length,1);assert.equal(final.physical_coupon_sales.length,1);assert.equal(final.physical_coupon_sales[0].quantity,3);assert.equal(final.legacy_inventory_items.filter(x=>x.original_name==="クーポン").length,0);
 await srv.stop({preserveData:true});srv=await start("multi",null,dir);assert.equal((await family(a,invite)).result.familyResult.replayed,true);assert.equal((await call(a,"gift/send",general)).result.giftResult.replayed,true);assert.equal((await call(b,"gift/convert",conv)).result.giftResult.replayed,true);assert.equal((await call(b,"coupon/redeem",redeem)).result.couponResult.replayed,true);assert.equal((await call(c,"inventory/coupon/sell",sale)).result.physicalCouponSaleResult.replayed,true);assert.deepEqual(snap(),final);used(srv);
 console.log("V66_EVENT_COUPON "+JSON.stringify({actualHTTP:true,event30:true,earned:5,familyGift:1,generalGift:3,redeemed:1,sold:3,remaining:1,noCouponInjection:true,noInventoryInjection:true,controlledLove:true,controlledEventRng:true,controlledClock:true,replay:true,restart:true,human:false}));
 }finally{await srv.stop();}
});
