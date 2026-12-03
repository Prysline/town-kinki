import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync,readFileSync,mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {parseFamilyRules} from "../src/social-family-source.mjs";
import {parseProfileOptions,writeFamilyProfile,familyInvite,acceptFamilyInvite,familyDate,nameFamilyChild,rankFamilyChildren} from "../src/social-family-store.mjs";
import {parseLegacyJobs} from "../src/engine.mjs";
import { LEGACY_CHARACTER_FIELDS } from "../src/legacy-character.mjs";
import { initLegacyInventoryTables } from "../src/legacy-inventory.mjs";
import { settleDailyIllnessEvent } from "../src/events.mjs";
import { playStreetFight } from "../src/street-fight.mjs";
import { decodeLegacyText } from "../src/engine.mjs";
import { parseLegacyRetailCatalog, ensureRetailDay, buyRetailItem } from "../src/retail.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const delay = ms => new Promise(done => setTimeout(done, ms));
async function start(mode, seed, existingDirectory = null, extraEnv = {}) {
  const directory = existingDirectory ?? mkdtempSync(join(tmpdir(), "town-web-"));
  if (seed) seed(directory);
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module';import {readFileSync} from 'node:fs';import {join} from 'node:path';Date.now=()=>1796107200000;Math.random=()=>0.5;crypto.randomInt=(...args)=>{const cb=typeof args.at(-1)==='function'?args.pop():null;const [min,max]=args.length===1?[0,args[0]]:args;if(!Number.isSafeInteger(min)||!Number.isSafeInteger(max)||max<=min)throw RangeError('bounds');let miss=false;try{miss=readFileSync(join(process.env.DATA_DIR,'v37-roll'),'utf8')==='miss';}catch{}const v=miss&&max-min===7?min+1:min;if(cb){queueMicrotask(()=>cb(null,v));return;}return v;};syncBuiltinESMExports();"),"src/server.mjs"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", GAME_MODE: mode, DATA_DIR: directory, GAME_TIMEZONE:"UTC", ...extraEnv, PORT: "0" }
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



test("V38 family gift and typed mail: actual retail acquisition, shared HTTP inbox, atomic consent and reopen",async()=>{
 let srv=await start("multi");const dir=srv.directory;let db;
 try{
  const actors=[];
  for(const i of [1,2,3]){
   const r=await api(srv.url,"register",{username:"v38_family_"+i,password:"v38-family-test-"+i});assert.equal(r.status,200);
   const made=await api(srv.url,"character",{name:"家庭驗證"+i,gender:"other",stats:defaultStats()},r.cookie);assert.equal(made.status,200);
   actors.push({cookie:r.cookie,now:made.result.gameTimeMs,day:made.result.character.lastEventDay});
  }
  const [a,b,c]=actors;
  const open=()=>{const d=new DatabaseSync(join(dir,"multi.sqlite"));d.exec("PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000;");return d;};db=open();
  const {storeTownMap}=await import("../src/town-storage.mjs");
  const tiles=Array(192).fill("");tiles[0]="自販機";tiles[1]="ギフト屋";storeTownMap(db,3,{tiles},"web-edited");
  // Controlled qualification and town only. Item and gift conversion via real HTTP.
  for(const uid of [1,2,3]){const row=db.prepare("SELECT stats_json FROM characters WHERE user_id=?").get(uid);const stats=JSON.parse(row.stats_json);stats.love=200;db.prepare("UPDATE characters SET town_id=3,stats_json=? WHERE user_id=?").run(JSON.stringify(stats),uid);}
  const src=n=>decodeLegacyText(readFileSync(join(root,"..",n)));
  const rules=parseFamilyRules(src("town_ini.cgi"),src("kekkon.cgi"),src("dat_dir/love.cgi")),options=parseProfileOptions(src("town_ini.cgi"),src("kekkon.cgi"));
  for(const uid of [1,2,3])writeFamilyProfile(db,rules,options,uid,{action:"register",input:{p1:options.p1[1]},requestId:"v38_profile_"+uid,now:a.now});
  const get=async actor=>{const r=await api(srv.url,"state",undefined,actor.cookie);assert.equal(r.status,200,JSON.stringify(r.result));return r.result;};
  const initial=await get(a);
  const product=initial.vendingGoods.find(x=>x.unit==="回"&&x.price<=1000&&x.stock>=1&&x.category!=="ギフト"&&x.name!=="クーポン");assert.ok(product);
  const bought=await api(srv.url,"retail/buy",{shop:"vending",sku:product.sku,quantity:1,requestId:"v38_actual_acquire"},a.cookie);assert.equal(bought.status,200,JSON.stringify(bought.result));
  const source=bought.result.giftSources.find(x=>x.name===product.name&&x.canConvert);assert.ok(source);
  const conv=await api(srv.url,"gift/convert",{sourceLine:source.sourceLine,quantity:0,requestId:"v38_actual_convert"},a.cookie);assert.equal(conv.status,200,JSON.stringify(conv.result));
  const gift=conv.result.giftSources.find(x=>x.name===product.name&&x.canSend);assert.ok(gift);
  assert.equal(conv.result.character.money,bought.result.character.money-50000);assert.equal(gift.sourceLine,source.sourceLine);
  const rows=()=>Object.fromEntries(["family_invites","family_relations","family_receipts","family_mail_links","gift_mail_messages","gift_events","private_mail_events","legacy_inventory_items","legacy_item_usage"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
  const args={target:2,kind:"lover",message:"<b>家庭通知</b>",giftSourceLine:gift.sourceLine,requestId:"v38_family_invite",now:a.now};
  const before=rows();
  db.exec("CREATE TRIGGER v38_mail_fault BEFORE INSERT ON family_mail_links BEGIN SELECT RAISE(ABORT,'v38 fault');END;");
  try{assert.throws(()=>familyInvite(db,rules,1,args),/v38 fault/);assert.deepEqual(rows(),before);}finally{db.exec("DROP TRIGGER v38_mail_fault");}
  const sent=familyInvite(db,rules,1,args);const committed=rows();
  assert.equal(familyInvite(db,rules,1,args).replayed,true);assert.deepEqual(rows(),committed);
  const aBox=(await get(a)).mailbox,bBox=(await get(b)).mailbox;
  assert.equal(aBox.length,1);assert.equal(bBox.length,1);assert.equal(bBox[0].familyKind,"lover");assert.equal(bBox[0].familySubjectId,sent.inviteId);assert.equal(bBox[0].message,args.message);assert.equal(bBox[0].giftName,product.name);assert.equal(bBox[0].quantity,gift.quantity);
  assert.equal(aBox[0].type,"family");assert.equal(bBox[0].type,"family");assert.equal((await get(c)).mailbox.length,0);
  const receive=(await get(b)).legacyInventory.find(x=>x.name===product.name&&x.category==="ギフト商品");assert.ok(receive);assert.equal(receive.durability,gift.quantity);
  assert.equal((await get(a)).giftSources.some(x=>x.sourceLine===gift.sourceLine),false);
  const rejected=await api(srv.url,"mail/delete",{mailId:bBox[0].id},c.cookie);assert.equal(rejected.status,400);assert.deepEqual(rows(),committed);
  db.close();db=null;await srv.stop({preserveData:true});srv=await start("multi",null,dir);db=open();
  assert.deepEqual((await get(b)).mailbox,bBox);
  const accept={inviteId:sent.inviteId,message:"同意",requestId:"v38_family_accept",now:a.now};
  const relation=acceptFamilyInvite(db,rules,2,accept);assert.equal(relation.kind,"lover");
  const accepted=rows();assert.equal(acceptFamilyInvite(db,rules,2,accept).replayed,true);assert.deepEqual(rows(),accepted);
  assert.equal((await get(a)).mailbox[0].familyKind,"lover-accepted");assert.equal((await get(b)).mailbox.length,2);
  const next=familyInvite(db,rules,1,{target:3,kind:"lover",message:"另一通知",requestId:"v38_delete_invite",now:a.now});
  const notice=(await get(c)).mailbox[0];assert.equal(notice.familySubjectId,next.inviteId);
  assert.equal((await api(srv.url,"mail/delete",{mailId:notice.id},c.cookie)).status,200);
  const deleted=rows();assert.throws(()=>acceptFamilyInvite(db,rules,3,{inviteId:next.inviteId,message:"同意",requestId:"v38_deleted_accept",now:a.now}),/有效家庭通知/);assert.deepEqual(rows(),deleted);
  assert.equal((await get(a)).mailbox.some(x=>x.familySubjectId===next.inviteId&&x.direction==="sent"),true);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  console.log("V38_FAMILY_MAIL_GIFT",JSON.stringify({actualRetail:true,actualGiftConversion:true,typedInbox:true,wholeGift:true,rollback:true,actorScope:true,restart:true,deletedConsentRejected:true,controlled:true,human:false}));
 }finally{db?.close();await srv.stop();}
});
