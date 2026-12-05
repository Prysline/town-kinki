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
  if(!existingDirectory)writeFileSync(join(directory,"v117-bag-rng"),"[]");
  const args=realTime?["src/server.mjs"]:["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync,writeFileSync} from 'node:fs';Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v57-clock','utf8'));if(process.env.V117_BAG_SETUP==='1'){const real=Math.random;Math.random=function(){const stack=new Error().stack;if(!stack.includes('/events.mjs')&&!stack.includes('/event-effects.mjs'))return real();const p=process.env.DATA_DIR+'/v117-bag-rng',q=JSON.parse(readFileSync(p,'utf8'));if(!q.length)throw Error('V117 unexpected controlled setup RNG');const value=q.shift();writeFileSync(p,JSON.stringify(q));return value;};}"),"src/server.mjs"];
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





const original=readFileSync(resolve(root,"../event.pl"),"utf8");
assert.match(original,/if \(\$event_rand == 30\)\s*\{\s*\$my_rand = int\(rand\(5\)\)\+1;\s*&coupon_get\(\$my_rand\);/);
import {storeTownMap} from "../src/town-storage.mjs";
import {decodeLegacyText} from "../src/engine.mjs";
import {parseLegacyCouponCatalog} from "../src/coupon-catalog.mjs";
const catalog=parseLegacyCouponCatalog(decodeLegacyText(readFileSync(resolve(root,"../dat_dir/coupon.cgi"))));
const bag=catalog[1];assert.equal(bag.originalName,"４次元福袋");assert.equal(bag.requiredCoupons,150);assert.equal(bag.rewardDurability,10);assert.equal(bag.rewardDurabilityUnit,"回");
assert.match(original,/\$my_rand2 = int\(rand\(15\)\)\+1;\s*&coupon_get\(\$my_rand2\);/);
const t0=Date.UTC(2026,11,1,4),day=86400000,setupDays=30,naturalDays=132;
const clock=(srv,d)=>writeFileSync(join(srv.directory,"v57-clock"),String(t0+d*day));
const rng=(srv,q)=>writeFileSync(join(srv.directory,"v117-bag-rng"),JSON.stringify(q));
const used=srv=>assert.deepEqual(JSON.parse(readFileSync(join(srv.directory,"v117-bag-rng"),"utf8")),[]);
function inspect(srv){
 const db=new DatabaseSync(join(srv.directory,"multi.sqlite"),{readOnly:true});try{
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 return {characters:db.prepare("SELECT user_id,last_event_day FROM characters ORDER BY user_id").all(),coupons:db.prepare("SELECT user_id,quantity FROM character_coupons ORDER BY user_id").all(),events:db.prepare("SELECT user_id,day,original_id,effects_json FROM character_events ORDER BY id").all(),bags:db.prepare("SELECT i.*,u.remaining AS usage_remaining FROM legacy_inventory_items i LEFT JOIN legacy_item_usage u ON i.user_id=u.user_id AND i.source_line=u.source_line WHERE i.original_name=? ORDER BY i.user_id,i.source_line").all(bag.originalName),redemptions:db.prepare("SELECT * FROM coupon_redemptions ORDER BY user_id,request_id").all()};
 }finally{db.close();}
}
const balance=(snap,id)=>snap.coupons.find(c=>c.user_id===id)?.quantity??0;
test("V117 legal 150-coupon bag acquisition followed by 8 x 132 true-RNG game-day samples",{timeout:240000},async()=>{
 let srv=await start("multi",null,null,{V117_BAG_SETUP:"1"}),dir=srv.directory;try{
 const actors=[];for(let i=1;i<=8;i++){
 const credentials={username:"v115_coupon_"+i,password:"v115-coupon-password-"+i};
 const reg=await api(srv.url,"register",credentials);assert.equal(reg.status,200,JSON.stringify(reg.result));assert.ok(reg.cookie);
 const c=await api(srv.url,"character",{name:"自然券居民"+i,gender:"other",stats:defaultStats()},reg.cookie);assert.equal(c.status,200,JSON.stringify(c.result));assert.equal(c.result.couponBalance,0);
 actors.push({credentials,cookie:reg.cookie,loginDay:0});
 }
 let previous=inspect(srv);assert.equal(previous.characters.length,8);assert.deepEqual(previous.coupons,[]);assert.deepEqual(previous.events,[]);
 assert.deepEqual(previous.bags,[]);assert.deepEqual(previous.redemptions,[]);
 const db=new DatabaseSync(join(dir,"multi.sqlite"));try{const tiles=Array(192).fill("空地");tiles[0]="クーポン";storeTownMap(db,0,{tiles},"web-edited");}finally{db.close();}
 for(let d=1;d<=setupDays;d++){
  clock(srv,d);
  for(const a of actors){rng(srv,[0,(30-.5)/44,.999]);const login=await api(srv.url,"login",a.credentials);assert.equal(login.status,200,JSON.stringify(login.result));assert.equal(login.result.user?.username,a.credentials.username);assert.ok(login.cookie);a.cookie=login.cookie;a.loginDay=d;assert.equal(login.result.couponBalance,d*5);used(srv);}
 }
 const earned=inspect(srv);assert.equal(earned.events.length,240);assert.ok(earned.events.every(e=>e.original_id===30&&JSON.parse(e.effects_json).coupons===5));assert.equal(earned.coupons.reduce((n,c)=>n+c.quantity,0),1200);
 for(const [i,a] of actors.entries()){const req={sourceIndex:1,originalName:bag.originalName,requestId:"v117_bag_"+(i+1)};const res=await api(srv.url,"coupon/redeem",req,a.cookie);assert.equal(res.status,200,JSON.stringify(res.result));assert.equal(res.result.couponBalance,0);assert.equal(res.result.couponResult.couponCost,150);assert.equal(res.result.couponResult.replayed,false);const same=await api(srv.url,"coupon/redeem",req,a.cookie);assert.equal(same.result.couponResult.replayed,true);}
 const initial=inspect(srv);assert.equal(initial.bags.length,8);assert.equal(initial.redemptions.length,8);assert.ok(initial.bags.every(x=>x.durability===10&&x.usage_remaining===null));assert.ok(initial.coupons.every(x=>x.quantity===0));assert.deepEqual(initial.events,earned.events);used(srv);
 await srv.stop({preserveData:true});srv=await start("multi",null,dir);assert.deepEqual(inspect(srv),initial);console.log("V117_BAG_SETUP "+JSON.stringify({earned:1200,redeemed:1200,actors:8,items:8,controlledDraws:240,realRngAfterRestart:true,noCouponInjection:true,noInventoryInjection:true}));
 const hits=[],otherAwards=[],bagHits=[];let samples=0,expiredSessions=0,receivedTransfers=0;
 const remaining=(snap,id)=>{const item=snap.bags.find(x=>x.user_id===id);assert.ok(item);return item.usage_remaining??item.durability;};
 for(let d=setupDays+1;d<=setupDays+naturalDays;d++){
 clock(srv,d);const expectedDay=new Date(t0+d*day).toISOString().slice(0,10);
 for(const [i,a] of actors.entries()){
 const id=i+1, before=inspect(srv);
 let state;
 if(d===a.loginDay+7){
  const expired=await api(srv.url,"state",undefined,a.cookie);
  assert.equal(expired.status,200);assert.equal(expired.result.user,null);assert.equal(expired.result.character,null);assert.deepEqual(inspect(srv),before);
  state=await api(srv.url,"login",a.credentials);assert.equal(state.status,200,JSON.stringify(state.result));assert.ok(state.cookie);assert.notEqual(state.cookie,a.cookie);
  a.cookie=state.cookie;a.loginDay=d;expiredSessions++;
 }else state=await api(srv.url,"state",undefined,a.cookie);
 assert.equal(state.status,200,JSON.stringify(state.result));assert.equal(state.result.user?.username,a.credentials.username);assert.ok(state.result.character);
 const after=inspect(srv);
 assert.equal(after.characters.find(c=>c.user_id===id).last_event_day,expectedDay);
 assert.deepEqual(after.characters.filter(c=>c.user_id!==id),before.characters.filter(c=>c.user_id!==id));
 assert.deepEqual(after.events.slice(0,before.events.length),before.events);
 const appended=after.events.slice(before.events.length),events=appended.filter(e=>e.user_id===id),received=appended.filter(e=>e.user_id!==id);
 const diag=JSON.stringify({day:expectedDay,actor:id,appended});
 assert.ok(events.length<=1,diag);assert.ok(received.length<=1,diag);assert.ok(appended.every(e=>e.day===expectedDay),diag);
 if(received.length){
  assert.equal(events.length,1,diag);
  const actor=events[0],recipient=received[0],aEffect=JSON.parse(actor.effects_json),rEffect=JSON.parse(recipient.effects_json);
  assert.ok([28,36,37].includes(actor.original_id),diag);assert.equal(recipient.original_id,actor.original_id,diag);
  assert.ok(before.characters.some(c=>c.user_id===recipient.user_id),diag);
  assert.equal(aEffect.transfer.status,"transferred",diag);assert.equal(rEffect.transfer.status,"received",diag);
  assert.equal(rEffect.transfer.kind,aEffect.transfer.kind,diag);assert.equal(rEffect.transfer.amount,aEffect.transfer.amount,diag);
  assert.equal(rEffect.bank,-aEffect.transfer.money,diag);assert.equal(Object.hasOwn(rEffect,"coupons"),false,diag);
  receivedTransfers++;console.log("V117_RECIPROCAL_TRANSFER "+diag);
 }else if(events.length){assert.notEqual(JSON.parse(events[0].effects_json).transfer?.status,"transferred",diag);}
 
 let award=0,bagDebit=0;for(const e of events){const effects=JSON.parse(e.effects_json);if(e.original_id===30){assert.ok(Number.isInteger(effects.coupons)&&effects.coupons>=1&&effects.coupons<=5);hits.push({day:expectedDay,user:id,award:effects.coupons});console.log("V115_COUPON_HIT "+JSON.stringify(hits.at(-1)));}
 if(e.original_id===35){const prior=remaining(before,id);if(prior>0){assert.equal(effects.item?.name,bag.originalName,diag);assert.equal(effects.item?.sourceLine,before.bags.find(x=>x.user_id===id).source_line,diag);assert.equal(effects.item?.remaining,prior-1,diag);bagDebit++;bagHits.push({day:expectedDay,user:id,remaining:prior-1,award:effects.coupons??0});console.log("V117_BAG_HIT "+JSON.stringify(bagHits.at(-1)));}else{assert.equal(effects.item,undefined,diag);assert.equal(effects.coupons,undefined,diag);}}
 if(Object.hasOwn(effects,"coupons")){assert.ok([30,35].includes(e.original_id));if(e.original_id===35)assert.equal(bagDebit,1,diag);assert.ok(Number.isInteger(effects.coupons)&&effects.coupons>=1&&effects.coupons<=(e.original_id===30?5:15));award+=effects.coupons;if(e.original_id!==30)otherAwards.push({day:expectedDay,user:id,award:effects.coupons,originalId:e.original_id});}}
 assert.equal(remaining(after,id),remaining(before,id)-bagDebit,diag);assert.deepEqual(after.bags.filter(x=>x.user_id!==id),before.bags.filter(x=>x.user_id!==id));assert.deepEqual(after.redemptions,initial.redemptions);assert.deepEqual(after.bags.map(({usage_remaining,...row})=>row),initial.bags.map(({usage_remaining,...row})=>row));
 assert.equal(balance(after,id),balance(before,id)+award);assert.equal(state.result.couponBalance,balance(after,id));for(const c of before.characters.filter(c=>c.user_id!==id))assert.equal(balance(after,c.user_id),balance(before,c.user_id));
 const repeat=await api(srv.url,"state",undefined,a.cookie);assert.equal(repeat.status,200);assert.equal(repeat.result.user?.username,a.credentials.username);assert.equal(repeat.result.couponBalance,balance(after,id));assert.deepEqual(inspect(srv),after);samples++;
 }
 previous=inspect(srv);
 if(d===setupDays+66){await srv.stop({preserveData:true});srv=await start("multi",null,dir);for(const a of actors){const login=await api(srv.url,"login",a.credentials);assert.equal(login.status,200,JSON.stringify(login.result));a.cookie=login.cookie;assert.ok(a.cookie);assert.equal(login.result.user?.username,a.credentials.username);a.loginDay=d;}assert.deepEqual(inspect(srv),previous);}
 }
 const final=inspect(srv);assert.equal(samples,1056);assert.equal(expiredSessions,144);
 const total=final.coupons.reduce((a,c)=>a+c.quantity,0), awards=[...hits,...otherAwards].reduce((a,c)=>a+c.award,0);
 assert.equal(total,awards);assert.equal(final.bags.reduce((n,x)=>n+10-(x.usage_remaining??x.durability),0),bagHits.length);console.log("V117_NATURAL_BAG_COUPON "+JSON.stringify({samples,actors:8,days:naturalDays,setupDays,controlledSetupDraws:240,controlledSetupCoupons:1200,expiredSessions,receivedTransfers,hit30:hits.length,hits,bagHits,hit35Coupon:otherAwards.length,otherAwards,total,actualHTTP:true,realRngSampling:true,controlledClock:true,controlledMap:true,noCouponInjection:true,noInventoryInjection:true,worldReselection:false,restart:true,human:false,probabilityProof:false,original35CouponStatus:otherAwards.length?"observed":"pending-no-hit"}));
 }finally{await srv.stop();}
});
