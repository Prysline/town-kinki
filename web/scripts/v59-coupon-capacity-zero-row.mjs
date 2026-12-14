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
  if(!existingDirectory)writeFileSync(join(directory,"v59-clock"),String(Date.UTC(2026,11,1,4)));
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync} from 'node:fs'; Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v59-clock','utf8')); Math.random=()=>0.5;"),"src/server.mjs"], {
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
const clock=(srv,t)=>writeFileSync(join(srv.directory,"v59-clock"),String(t));
async function actors(srv){
 const out=[];for(const i of [1,2,3]){
  const a=await api(srv.url,"register",{username:"v59_actor_"+i,password:"v59-password-"+i});assert.equal(a.status,200);
  assert.equal((await api(srv.url,"character",{name:"券量居民"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);out.push(a);
 }return out;
}
function inspect(dir,sql,write=false){
 const db=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:!write});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return sql(db);}finally{db.close();}
}

const ini=source("town_ini.cgi"),kekkon=source("kekkon.cgi"),command=source("command.pl");
assert.match(ini,/\$gift_gendo\s*=\s*'10'/);
assert.match(kekkon,/\$syo_taikyuu--;/);assert.match(kekkon,/\$syo_taikyuu = 1;/);
assert.match(kekkon,/if \(\$kupon_okuri == 1\)\{[\s\S]*?elsif \(\$gift_count >= \$gift_gendo\)/);
const general=command.split("sub gift_souhu_syori {")[1];assert.ok(general);assert.ok(general.includes("$syo_taikyuu+=$in{'okurisuu'};"));
test("V59 coupon real receipt capacity distinction, zero retained vs explicit cleanup, original fixed-one family and general quantity",async()=>{
 let srv=await start("multi"),dir=srv.directory;
 try{
  const [a,b,c]=await actors(srv),call=(who,path,data)=>api(srv.url,path,data,who.cookie),family=(who,data)=>call(who,"family/action",data);
  const state=async who=>{const r=await call(who,"state");assert.equal(r.status,200,JSON.stringify(r.result));return r.result;};
  // Only controlled initial money, LOVE, town map and event coupon points. All physical received rows via HTTP.
  inspect(dir,db=>{const tiles=Array(192).fill("空地");tiles[0]="ギフト屋";tiles[1]="クーポン";storeTownMap(db,0,{tiles},"web-edited");db.prepare("UPDATE characters SET stats_json=?,money=1000000").run(JSON.stringify({...defaultStats(),love:200}));db.prepare("INSERT INTO character_coupons(user_id,quantity) VALUES(1,30)").run();},true);
  for(const [i,who] of [a,b,c].entries())assert.equal((await family(who,{action:"register",input:{comment:"券容量"+i},requestId:"v59_profile_"+i})).status,200);
  const snap=()=>inspect(dir,db=>({wallet:db.prepare("SELECT user_id,money FROM characters ORDER BY user_id").all(),...Object.fromEntries(["character_coupons","legacy_inventory_items","legacy_item_usage","gift_events","gift_mail_messages","family_invites","family_receipts","family_mail_links","coupon_redemptions"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))}));
  const physical=(s,id)=>s.legacy_inventory_items.filter(x=>x.user_id===id&&x.category==="ギフト商品"&&x.original_name==="クーポン");
  const ledgers=s=>s.character_coupons.map(x=>[x.user_id,x.quantity]);
  const send=(target,quantity,id)=>({giftCoupon:true,quantity,recipientName:"券量居民"+target,message:"券",requestId:id});
  const first=snap();assert.deepEqual(ledgers(first),[[1,30]]);
  for(const target of [2,3])for(let i=0;i<10;i++){
   const req=send(target,1,"v59_fill_"+target+"_"+i);
   const r=await call(a,"gift/send",req);assert.equal(r.status,200,JSON.stringify(r.result));
   assert.equal(r.result.giftResult.quantity,1);assert.equal(r.result.giftResult.replayed,false);
  }
  const filled=snap();assert.equal(physical(filled,2).length,10);assert.equal(physical(filled,3).length,10);assert.deepEqual(ledgers(filled),[[1,10]]);assert.equal(filled.gift_events.length,20);
  const denied=await call(a,"gift/send",send(3,1,"v59_capacity_general"));assert.equal(denied.status,400);assert.match(denied.result.error,/10 格上限/);assert.deepEqual(snap(),filled);
  const familyDenied={action:"invite",kind:"lover",target:3,message:"滿容量",giftCoupon:true,requestId:"v59_capacity_family"};
  const f=await family(a,familyDenied);assert.equal(f.status,400);assert.match(f.result.error,/10 格上限/);assert.deepEqual(snap(),filled);
  // One controlled event coupon accrual to B, then actual original redemption creates the zero row.
  inspect(dir,db=>db.prepare("INSERT INTO character_coupons(user_id,quantity) VALUES(2,1)").run(),true);
  const redeem=id=>({sourceIndex:0,originalName:"福引券",requestId:id});
  const r1=await call(b,"coupon/redeem",redeem("v59_redeem_first"));assert.equal(r1.status,200,JSON.stringify(r1.result));assert.equal(r1.result.couponBalance,0);
  const zero=snap();assert.deepEqual(ledgers(zero),[[1,10],[2,0]]);assert.equal(physical(zero,2).length,10);
  assert.equal((await state(b)).couponBalance,0);assert.equal((await call(b,"family/overview")).status,200);assert.equal((await call(c,"town/news")).status,200);assert.deepEqual(snap(),zero);
  assert.deepEqual((await call(c,"inventory/open",{userId:2})).result,{removed:false});assert.deepEqual(snap(),zero);
  const invite={action:"invite",kind:"lover",target:2,message:"滿禮品仍合併既有券列",giftCoupon:true,quantity:7,requestId:"v59_family_merge"};
  const merged=await family(a,invite);assert.equal(merged.status,200,JSON.stringify(merged.result));const afterMerge=snap();assert.deepEqual(ledgers(afterMerge),[[1,9],[2,1]]);assert.deepEqual(physical(afterMerge,2),physical(zero,2));assert.equal(afterMerge.gift_events.at(-1).quantity,1);assert.equal(afterMerge.gift_events.at(-1).result_source_line,0);
  assert.equal((await family(a,invite)).result.familyResult.replayed,true);assert.deepEqual(snap(),afterMerge);
  const r2=await call(b,"coupon/redeem",redeem("v59_redeem_second"));assert.equal(r2.status,200,JSON.stringify(r2.result));assert.equal(r2.result.couponBalance,0);
  const againZero=snap();assert.deepEqual(ledgers(againZero),[[1,9],[2,0]]);assert.equal(againZero.coupon_redemptions.length,2);
  assert.deepEqual((await call(b,"inventory/open",{})).result,{removed:true});assert.deepEqual((await call(b,"inventory/open",{})).result,{removed:false});
  const removed=snap();assert.deepEqual(ledgers(removed),[[1,9]]);for(const key of Object.keys(removed).filter(k=>k!=="character_coupons"))assert.deepEqual(removed[key],againZero[key],key+" must not change on inventory open");
  const afterOpen=await call(a,"gift/send",send(2,1,"v59_after_open_full"));assert.equal(afterOpen.status,400);assert.match(afterOpen.result.error,/10 格上限/);assert.deepEqual(snap(),removed);
  // Actual conversion of one received row frees one capacity and creates active ledger.
  const sourceLine=physical(removed,2)[0].source_line,conv={sourceLine,quantity:1,requestId:"v59_convert_one"};
  const converted=await call(b,"gift/convert",conv);assert.equal(converted.status,200,JSON.stringify(converted.result));assert.equal(converted.result.couponBalance,1);assert.equal(converted.result.giftResult.fee,50000);
  const preGeneral=snap();assert.equal(preGeneral.wallet[1].money,removed.wallet[1].money-50000);assert.equal(physical(preGeneral,2).length,9);assert.deepEqual(ledgers(preGeneral),[[1,9],[2,1]]);
  const generalReq=send(2,3,"v59_general_three");
  const generalSent=await call(a,"gift/send",generalReq);assert.equal(generalSent.status,200,JSON.stringify(generalSent.result));const final=snap();assert.deepEqual(ledgers(final),[[1,6],[2,4]]);assert.equal(physical(final,2).length,9);assert.equal(physical(final,3).length,10);assert.equal(final.gift_events.at(-1).quantity,3);assert.equal(final.gift_events.at(-1).result_source_line,0);
  assert.equal(6+4+physical(final,2).reduce((s,x)=>s+x.durability,0)+physical(final,3).reduce((s,x)=>s+x.durability,0),31-2);
  await srv.stop({preserveData:true});srv=await start("multi",null,dir);
  assert.equal((await call(a,"gift/send",generalReq)).result.giftResult.replayed,true);assert.equal((await call(b,"gift/convert",conv)).result.giftResult.replayed,true);assert.equal((await call(b,"coupon/redeem",redeem("v59_redeem_second"))).result.couponResult.replayed,true);assert.equal((await family(a,invite)).result.familyResult.replayed,true);assert.deepEqual(snap(),final);
  console.log("V59_COUPON_CAPACITY "+JSON.stringify({actualHTTP:true,physicalReceipts:20,absentRowRejected:true,zeroRowMerged:true,familyOne:true,generalThree:true,explicitOpen:true,conserved:true,restart:true,replay:true,controlled:true,human:false}));
 }finally{await srv.stop();}
});
