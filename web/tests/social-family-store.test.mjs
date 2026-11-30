import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {parseLegacyJobs,decodeLegacyText} from "../src/engine.mjs";
import {initBankTables,setBankActorDailyHook,settleBankInterest} from "../src/banking.mjs";
import {initGiftTables,parseFamilyCouponTemplate} from "../src/gift-shop.mjs";
import {initCharacterEvents,getCouponBalance} from "../src/events.mjs";
import {initLegacyInventoryTables} from "../src/legacy-inventory.mjs";
import {initLegacyItemUseTables} from "../src/legacy-item-use.mjs";
import {heldInventoryRows,inventorySlotUsage} from "../src/inventory-life.mjs";
import {initPrivateMailTables,initFamilyMailTables,listMailbox,deletePrivateMailboxEntry,sendPrivateMail} from "../src/private-mail.mjs";
import {parseFamilyRules,FAMILY_STATS} from "../src/social-family-source.mjs";
import {readTownNews,recordTownNewsInTransaction,TOWN_NEWS_LIMIT} from "../src/town-news.mjs";
import {initFamilyTables,parseProfileOptions,writeFamilyProfile,familyInvite,acceptFamilyInvite,familyDate,breakFamilyRelation,rankFamilyRelations,nameFamilyChild,rankFamilyChildren,settleFamilyAccessInTransaction,educateFamilyChild,feedFamilyChild,familyOverview,rankFamilyWithReceipt} from "../src/social-family-store.mjs";
const src=n=>decodeLegacyText(readFileSync(new URL("../../"+n,import.meta.url)));
const ini=src("town_ini.cgi"),kekkon=src("kekkon.cgi"),rules=parseFamilyRules(ini,kekkon,src("dat_dir/love.cgi")),options=parseProfileOptions(ini,kekkon),jobs=parseLegacyJobs(src("dat_dir/job.cgi"));
const now=1795996800000,today="2026-11-30",day=86400000;
const stats=Object.fromEntries(FAMILY_STATS.map(k=>[k,10000]));
function setup(){
 const db=new DatabaseSync(":memory:");db.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(id INTEGER PRIMARY KEY);CREATE TABLE characters(id INTEGER PRIMARY KEY,user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,name TEXT,gender TEXT,money INTEGER,bank INTEGER,stats_json TEXT);");
 for(let i=1;i<=7;i++){db.prepare("INSERT INTO users VALUES(?)").run(i);db.prepare("INSERT INTO characters VALUES(?,?,?,?,?,?,?)").run(i,i,"居民"+i,i%2?"male":"female",1000000,0,JSON.stringify(stats));}
 initBankTables(db);initFamilyTables(db);initLegacyInventoryTables(db);initLegacyItemUseTables(db);initGiftTables(db);initPrivateMailTables(db);initFamilyMailTables(db);
 for(let i=1;i<=7;i++)writeFamilyProfile(db,rules,options,i,{action:"register",input:{p1:options.p1[1]},requestId:"register_"+i,now});
 return db;
}
function link(db,a,b){
 const v=familyInvite(db,rules,a,{target:b,kind:"lover",message:"告白",requestId:"invite_"+a+"_"+b,now});
 return acceptFamilyInvite(db,rules,b,{inviteId:v.inviteId,message:"同意",requestId:"accept_"+a+"_"+b,now}).relationId;
}
test("SC-02 SQLite registration, genuine bilateral consent, five partners, atomic receipt",()=>{
 const db=setup();try{
  assert.equal(options.age.length,12);assert.equal(options.p1.length,7);
  const inv=familyInvite(db,rules,1,{target:2,kind:"lover",message:"告白",requestId:"first_invite",now});
  assert.throws(()=>acceptFamilyInvite(db,rules,3,{inviteId:inv.inviteId,message:"同意",requestId:"bad_accept",now}),/本人/);
  db.exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON family_receipts BEGIN SELECT RAISE(ABORT,'fault');END;");
  const args={inviteId:inv.inviteId,message:"同意",requestId:"first_accept",now};
  assert.throws(()=>acceptFamilyInvite(db,rules,2,args),/fault/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM family_relations").get().n,0);
  assert.deepEqual(readTownNews(db),[]);
  assert.equal(db.prepare("SELECT accepted_at FROM family_invites WHERE id=?").get(inv.inviteId).accepted_at,null);
  db.exec("DROP TRIGGER fail_receipt");
  assert.equal(acceptFamilyInvite(db,rules,2,args).kind,"lover");assert.equal(acceptFamilyInvite(db,rules,2,args).replayed,true);
  for(const i of [3,4,5,6])link(db,1,i);
  assert.throws(()=>familyInvite(db,rules,1,{target:7,kind:"lover",message:"告白",requestId:"over_limit",now}),/上限/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM family_relations").get().n,5);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});
test("SC-02 SQLite marriage uniqueness, actual date transaction, newborn and breakup scope",()=>{
 const db=setup();try{
  const rel=link(db,1,2),other=link(db,1,3);
  const propose={target:2,kind:"spouse",message:"求婚",requestId:"propose_12",now};
  assert.throws(()=>familyInvite(db,rules,1,propose),/條件/);
  // Controlled fixture for source threshold; real acceptance and date below.
  db.prepare("UPDATE family_relations SET memories_json='[100,100,100,100,100]' WHERE id IN (?,?)").run(rel,other);
  const inv=familyInvite(db,rules,1,propose);
  assert.equal(acceptFamilyInvite(db,rules,2,{inviteId:inv.inviteId,message:"同意",requestId:"marry_12",now}).kind,"spouse");
  assert.throws(()=>familyInvite(db,rules,1,{...propose,target:3,requestId:"propose_13"}),/已有配偶/);
  const args={relationId:rel,name:"自分の部屋へ呼ぶ",payment:"cash",requestId:"date_once",now,today};
  assert.throws(()=>familyDate(db,rules,3,args,()=>0.4),/本人/);
  let draws=0;const out=familyDate(db,rules,1,args,()=>++draws===1?0.4:0.8);
  assert.ok(out.childId);assert.equal(draws,2);assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,995000);
  assert.equal(familyDate(db,rules,1,args,()=>{throw Error("replayed RNG")}).replayed,true);
  assert.throws(()=>nameFamilyChild(db,2,{childId:out.childId,name:"孩子",requestId:"name_wrong",now}),/命名權限/);
  nameFamilyChild(db,1,{childId:out.childId,name:"孩子",requestId:"name_right",now});
  assert.equal(JSON.parse(db.prepare("SELECT data_json FROM family_children WHERE id=?").get(out.childId).data_json).bornAt,Math.floor(now/1000));
  breakFamilyRelation(db,1,{relationId:rel,requestId:"break_12",now});
  assert.equal(db.prepare("SELECT COUNT(*) n FROM family_children").get().n,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM family_spouses").get().n,0);
  assert.ok(db.prepare("SELECT id FROM family_relations WHERE id=?").get(other));
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});
test("SC-02 SQLite ranking independence and actor daily remittance, not passive and not duplicate",()=>{
 const db=setup();try{
  const rel=link(db,1,2),args={relationId:rel,name:"自分の部屋へ呼ぶ",payment:"cash",requestId:"date_child",now,today};
  const childId=familyDate(db,rules,1,args,()=>0.5).childId;
  nameFamilyChild(db,1,{childId,name:"子",requestId:"child_named",now});
  const row=db.prepare("SELECT data_json FROM family_children WHERE id=?").get(childId);
  const data={...JSON.parse(row.data_json),bornAt:Math.floor(now/1000)-19*86400,lastFedAt:Math.floor(now/1000),height:175,weight:65,stats,total:500};
  db.prepare("UPDATE family_children SET data_json=? WHERE id=?").run(JSON.stringify(data),childId);
  assert.equal(rankFamilyChildren(db,rules,jobs,now).independent[0].id,childId);
  const job=JSON.parse(db.prepare("SELECT data_json FROM family_children WHERE id=?").get(childId).data_json).job;
  const salary=jobs.find(j=>j.originalName===job)?.salary??0;
  setBankActorDailyHook(db,(actor,date,at)=>settleFamilyAccessInTransaction(db,jobs,actor,date,at));
  for(const i of [1,2,3])settleBankInterest(db,i,today,now);
  const next="2026-12-01",expected=Math.trunc((salary*20+5000)/4);
  db.exec("CREATE TRIGGER reject_family_day BEFORE UPDATE ON family_access_days BEGIN SELECT RAISE(ABORT,'fault');END;");
  assert.throws(()=>settleBankInterest(db,1,next,now+day),/fault/);
  assert.equal(db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank,0);
  db.exec("DROP TRIGGER reject_family_day");
  for(const i of [1,2,3]){settleBankInterest(db,i,next,now+day);settleBankInterest(db,i,next,now+day);}
  assert.deepEqual(db.prepare("SELECT bank FROM characters WHERE user_id<=3 ORDER BY user_id").all().map(x=>x.bank),[expected,expected,0]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM bank_ledger WHERE action LIKE '子女匯款%'").get().n,2);
  // Expiry by ranking does not delete shared child; manual breakup does.
  assert.deepEqual(rankFamilyRelations(db,rules,now+12*day).removed,[rel]);
  assert.ok(db.prepare("SELECT id FROM family_children WHERE id=?").get(childId));
 }finally{db.close();}
});

test("SC-02 SQLite education transfer, alternate caregiver, exact fee and rollback",()=>{
 const db=setup();try{
  const rel=link(db,1,2),childId=familyDate(db,rules,1,{relationId:rel,name:"自分の部屋へ呼ぶ",payment:"cash",requestId:"date_educate",now,today},()=>0.5).childId;
  const args={childId,key:"kokugo",amount:10,payment:"cash",requestId:"educate_once",now,today};
  assert.throws(()=>educateFamilyChild(db,rules,1,args),/階段/);
  nameFamilyChild(db,1,{childId,name:"子",requestId:"edu_name",now});
  const read=()=>db.prepare("SELECT money,bank,stats_json FROM characters WHERE user_id=1").get();
  const child=()=>db.prepare("SELECT data_json FROM family_children WHERE id=?").get(childId);
  const old=read(),before=child();
  assert.throws(()=>educateFamilyChild(db,rules,3,args),/本人/);
  assert.throws(()=>educateFamilyChild(db,rules,1,{...args,amount:1000}),/不足/);
  db.exec("CREATE TRIGGER fail_child BEFORE UPDATE ON family_children BEGIN SELECT RAISE(ABORT,'fault');END;");
  assert.throws(()=>educateFamilyChild(db,rules,1,args),/fault/);
  assert.deepEqual(read(),old);assert.deepEqual(child(),before);
  db.exec("DROP TRIGGER fail_child");
  const result=educateFamilyChild(db,rules,1,args);
  assert.equal(result.cost,200000);assert.equal(result.gain,10);assert.equal(result.total,10);
  assert.equal(read().money,old.money-200000);assert.equal(JSON.parse(read().stats_json).kokugo,9990);
  assert.equal(JSON.parse(child().data_json).stats.kokugo,10);
  assert.equal(educateFamilyChild(db,rules,1,args).replayed,true);
  assert.throws(()=>educateFamilyChild(db,rules,2,{...args,requestId:"edu_early",now:now+10799999}),/間隔/);
  assert.throws(()=>educateFamilyChild(db,rules,1,{...args,requestId:"edu_repeat",now:now+10800000}),/另一親方/);
  assert.equal(educateFamilyChild(db,rules,2,{...args,requestId:"edu_other",now:now+10800000}).gain,10);
  assert.equal(JSON.parse(child().data_json).stats.kokugo,20);
 }finally{db.close();}
});

test("SC-02 shared typed mailbox, actual inbox consent, pruning and atomic receipt",()=>{
 const db=setup();try{
  const inv=familyInvite(db,rules,1,{target:2,kind:"lover",message:"<b>告白</b>",requestId:"mail_invite",now});
  const a=listMailbox(db,1),b=listMailbox(db,2);
  assert.equal(a.length,1);assert.equal(b.length,1);
  assert.equal(a[0].direction,"sent");assert.equal(b[0].direction,"inbox");
  assert.equal(b[0].type,"family");assert.equal(b[0].familyKind,"lover");assert.equal(b[0].familySubjectId,inv.inviteId);
  assert.equal(b[0].message,"<b>告白</b>");assert.deepEqual(listMailbox(db,3),[]);
  assert.throws(()=>deletePrivateMailboxEntry(db,3,b[0].id),/本人/);
  db.exec("CREATE TRIGGER fail_mail_receipt BEFORE INSERT ON family_receipts BEGIN SELECT RAISE(ABORT,'fault');END;");
  assert.throws(()=>acceptFamilyInvite(db,rules,2,{inviteId:inv.inviteId,message:"同意",requestId:"mail_accept",now}),/fault/);
  assert.deepEqual(listMailbox(db,1),a);assert.deepEqual(listMailbox(db,2),b);
  db.exec("DROP TRIGGER fail_mail_receipt");
  const arg={inviteId:inv.inviteId,message:"同意",requestId:"mail_accept",now};
  const result=acceptFamilyInvite(db,rules,2,arg);
  assert.equal(acceptFamilyInvite(db,rules,2,arg).replayed,true);
  assert.equal(listMailbox(db,1).length,2);
  assert.equal(listMailbox(db,1)[0].familyKind,"lover-accepted");
  const born=familyDate(db,rules,1,{relationId:result.relationId,name:"自分の部屋へ呼ぶ",payment:"cash",requestId:"mail_birth",now,today},()=>0.5);
  assert.equal(listMailbox(db,1)[0].familyKind,"naming");assert.equal(listMailbox(db,1)[0].familySubjectId,born.childId);
  assert.equal(listMailbox(db,2).some(m=>m.familyKind==="naming"),false);
  const v=familyInvite(db,rules,3,{target:4,kind:"lover",message:"告白",requestId:"mail_delete",now});
  deletePrivateMailboxEntry(db,4,listMailbox(db,4)[0].id);
  assert.throws(()=>acceptFamilyInvite(db,rules,4,{inviteId:v.inviteId,message:"同意",requestId:"mail_removed",now}),/有效家庭通知/);
  const pruned=familyInvite(db,rules,5,{target:6,kind:"lover",message:"告白",requestId:"mail_prune",now});
  for(let i=0;i<50;i++)sendPrivateMail(db,7,{recipientName:"居民6",message:"普通信"+i,requestId:"plain_"+String(i).padStart(3,"0"),now:now+i+1});
  assert.equal(listMailbox(db,6).length,50);assert.equal(listMailbox(db,6).every(m=>m.type==="plain"),true);
  assert.throws(()=>acceptFamilyInvite(db,rules,6,{inviteId:pruned.inviteId,message:"同意",requestId:"mail_pruned_accept",now}),/有效家庭通知/);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});

test("SC-02 whole attached gift shares consent mail and rolls back inventory on failed receipt",()=>{
 const db=setup();try{
  const f=Array(33).fill("0");f[0]="ギフト";f[1]="測試禮品";f[9]="無";f[17]="100";f[21]="4";f[22]="回";f[23]="10";f[29]="原備註";f[30]=String(Math.floor(now/1000)-100);
  db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(1,'__web_gift__',3000000,?,?,?,?,?,?,0,?)").run(f[0],f[1],f[9],4,"回",Number(f[30]),JSON.stringify(f));
  const args={target:2,kind:"lover",message:"一起玩",giftSourceLine:3000000,requestId:"with_gift",now};
  assert.throws(()=>familyInvite(db,rules,3,args),/本人/);
  db.exec("CREATE TRIGGER reject_family_gift BEFORE INSERT ON family_receipts BEGIN SELECT RAISE(ABORT,'fault');END;");
  assert.throws(()=>familyInvite(db,rules,1,args),/fault/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_inventory_items WHERE user_id=1").get().n,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_inventory_items WHERE user_id=2").get().n,0);
  assert.equal(listMailbox(db,2).length,0);
  db.exec("DROP TRIGGER reject_family_gift");
  const sent=familyInvite(db,rules,1,args);
  assert.equal(familyInvite(db,rules,1,args).replayed,true);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_inventory_items WHERE user_id=1").get().n,0);
  const received=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=2").get();
  assert.equal(received.category,"ギフト商品");assert.equal(received.durability,4);
  const inbox=listMailbox(db,2);assert.equal(inbox.length,1);assert.equal(inbox[0].familySubjectId,sent.inviteId);
  assert.equal(inbox[0].giftName,f[1]);assert.equal(inbox[0].quantity,4);
  assert.equal(acceptFamilyInvite(db,rules,2,{inviteId:sent.inviteId,message:"同意",requestId:"gift_accept",now}).kind,"lover");
  assert.equal(listMailbox(db,2).length,2);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM gift_events").get().n,1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});

test("SC-02 feeding all same-name rows, immediate exhausted removal, age, no ordinary cooldown and atomic receipt",()=>{
 const db=setup();try{
  const rel=link(db,1,2),childId=familyDate(db,rules,1,{relationId:rel,name:"自分の部屋へ呼ぶ",payment:"cash",requestId:"date_feeding",now,today},()=>0.5).childId;
  nameFamilyChild(db,1,{childId,name:"子",requestId:"feed_name",now});
  const child=()=>JSON.parse(db.prepare("SELECT data_json FROM family_children WHERE id=?").get(childId).data_json);
  db.prepare("UPDATE family_children SET data_json=? WHERE id=?").run(JSON.stringify({...child(),bornAt:Math.floor(now/1000)-16*86400,stats}),childId);
  const insert=(actor,line,unit,durability,category="食料品",name="試驗食品")=>{
   const f=Array(33).fill("0");f[0]=category;f[1]=name;f[9]="無";f[11]="10";f[21]=String(durability);f[22]=unit;f[23]="60";f[25]="500";f[26]=String(Math.floor(now/1000));f[30]=String(Math.floor(now/1000));
   db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,'__web_retail__',?,?,?,?,?,?,?,?,?)").run(actor,line,f[0],f[1],f[9],durability,unit,Number(f[30]),Number(f[26]),JSON.stringify(f));
  };
  insert(1,1000001,"回",1);insert(1,1000002,"回",3);insert(1,1000003,"日",2);insert(1,1000004,"回",2,"日用品","不可食");insert(2,1000001,"回",2);
  db.prepare("INSERT INTO legacy_item_usage VALUES(?,?,?,?)").run(1,1000002,2,now);
  const args={childId,name:"試驗食品",requestId:"feed_once",now},parents=()=>db.prepare("SELECT * FROM characters ORDER BY user_id").all(),before=child(),old=parents();
  const snapshots=()=>db.prepare("SELECT * FROM legacy_inventory_items ORDER BY id").all(),archived=snapshots();
  assert.deepEqual(familyOverview(db,rules,options,1,now).feedingFoods,[{name:"試驗食品",rows:3}]);
  assert.throws(()=>feedFamilyChild(db,rules,3,args),/本人/);
  assert.throws(()=>feedFamilyChild(db,rules,1,{...args,name:"不可食"}),/餵食分類/);
  db.exec("CREATE TRIGGER fail_feed_receipt BEFORE INSERT ON family_receipts BEGIN SELECT RAISE(ABORT,'fault');END;");
  assert.throws(()=>feedFamilyChild(db,rules,1,args,()=>0),/fault/);
  assert.deepEqual(child(),before);assert.deepEqual(snapshots(),archived);assert.equal(db.prepare("SELECT COUNT(*) n FROM family_food_exhausted").get().n,0);
  assert.deepEqual(db.prepare("SELECT source_line,remaining,last_used_at_ms FROM legacy_item_usage").all().map(r=>({...r})),[{source_line:1000002,remaining:2,last_used_at_ms:now}]);
  db.exec("DROP TRIGGER fail_feed_receipt");
  let draws=0;const out=feedFamilyChild(db,rules,1,args,()=>{draws++;return 0;});
  assert.equal(draws,3);assert.equal(out.rows,3);assert.deepEqual(out.consumed,[{sourceLine:1000001,remaining:0},{sourceLine:1000002,remaining:1}]);
  assert.ok(Math.abs(out.height-52.4)<1e-9);assert.ok(Math.abs(out.weight-4.2)<1e-9);
  assert.equal(child().lastFedAt,Math.floor(now/1000));assert.equal(child().lastCareActor,1);
  assert.deepEqual(parents(),old);assert.deepEqual(snapshots(),archived);
  assert.deepEqual(heldInventoryRows(db,1,now).map(r=>r.source_line),[1000002,1000003,1000004]);
  assert.equal(inventorySlotUsage(db,1,now).general.used,3);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_item_use_history").get().n,0);
  assert.equal(feedFamilyChild(db,rules,1,args,()=>{throw Error("replayed RNG")}).replayed,true);
  assert.throws(()=>feedFamilyChild(db,rules,1,{...args,name:"不可食"}),/識別碼衝突/);
  assert.throws(()=>feedFamilyChild(db,rules,2,{...args,requestId:"feed_early",now:now+10799999}),/間隔/);
  assert.throws(()=>feedFamilyChild(db,rules,1,{...args,requestId:"feed_turn",now:now+10800000}),/另一親方/);
  assert.equal(feedFamilyChild(db,rules,2,{...args,requestId:"feed_other",now:now+10800000},()=>0).rows,1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});

test("SC-02 rank receipt is atomic, replay does not sweep at a later clock",()=>{
 const db=setup();try{
  const rel=link(db,1,2),arg={kind:"couples",requestId:"rank_once",now};
  const first=rankFamilyWithReceipt(db,rules,jobs,1,arg);assert.equal(first.couples.length,1);
  const later=now+12*day;
  assert.deepEqual(rankFamilyWithReceipt(db,rules,jobs,1,{...arg,now:later}),{...first,replayed:true});
  assert.ok(db.prepare("SELECT id FROM family_relations WHERE id=?").get(rel));
  assert.throws(()=>rankFamilyWithReceipt(db,rules,jobs,1,{...arg,kind:"children"}),/衝突/);
  db.exec("CREATE TRIGGER reject_rank BEFORE INSERT ON family_receipts BEGIN SELECT RAISE(ABORT,'fault');END;");
  assert.throws(()=>rankFamilyWithReceipt(db,rules,jobs,1,{...arg,requestId:"rank_next",now:later}),/fault/);
  assert.ok(db.prepare("SELECT id FROM family_relations WHERE id=?").get(rel));
  db.exec("DROP TRIGGER reject_rank");
  assert.equal(rankFamilyWithReceipt(db,rules,jobs,1,{...arg,requestId:"rank_next",now:later}).couples.length,0);
 }finally{db.close();}
});

test("SC-02 town-wide news: source acceptance, naming, independence, active spouse expiry and receipt rollback",()=>{
 const db=setup();try{
  assert.equal(TOWN_NEWS_LIMIT,Number(ini.match(/\$news_kensuu\s*=\s*'(\d+)'/)[1]));
  assert.match(src("town_lib.pl"),/unshift \(@town_news,\$new_news_kizi\)/);
  const rel=link(db,1,2),other=link(db,3,4);
  assert.deepEqual(readTownNews(db).map(n=>n.category),["恋人","恋人"]);
  assert.equal(readTownNews(db)[1].originalMessage,"居民2さんと居民1さんが恋人になりました。");
  db.prepare("UPDATE family_relations SET memories_json='[10000,10000,10000,10000,10000]' WHERE id=?").run(rel);
  const inv=familyInvite(db,rules,1,{target:2,kind:"spouse",message:"求婚",requestId:"news_propose",now});
  const accept={inviteId:inv.inviteId,message:"同意",requestId:"news_marry",now};
  assert.equal(acceptFamilyInvite(db,rules,2,accept).kind,"spouse");
  assert.equal(acceptFamilyInvite(db,rules,2,accept).replayed,true);
  const date=familyDate(db,rules,1,{relationId:rel,name:"自分の部屋へ呼ぶ",payment:"cash",requestId:"news_date",now,today},()=>0.5);
  assert.ok(date.childId);assert.equal(readTownNews(db).length,3);
  const naming={childId:date.childId,name:"新聞子",requestId:"news_name",now};
  db.exec("CREATE TRIGGER news_fault BEFORE INSERT ON family_receipts BEGIN SELECT RAISE(ABORT,'fault');END;");
  assert.throws(()=>nameFamilyChild(db,1,naming),/fault/);
  assert.equal(readTownNews(db).length,3);
  assert.equal(JSON.parse(db.prepare("SELECT data_json FROM family_children WHERE id=?").get(date.childId).data_json).name,"");
  db.exec("DROP TRIGGER news_fault");
  nameFamilyChild(db,1,naming);assert.equal(nameFamilyChild(db,1,naming).replayed,true);
  assert.equal(readTownNews(db)[0].category,"女出産");
  assert.equal(readTownNews(db)[0].originalMessage,"居民1さんと居民2さんとの間に可愛い女の子が産まれました。「新聞子」ちゃんと命名したようです。");
  const row=db.prepare("SELECT data_json FROM family_children WHERE id=?").get(date.childId);
  const data={...JSON.parse(row.data_json),bornAt:Math.floor(now/1000)-19*86400,lastFedAt:Math.floor(now/1000),height:175,weight:65,stats,total:500};
  db.prepare("UPDATE family_children SET data_json=? WHERE id=?").run(JSON.stringify(data),date.childId);
  rankFamilyChildren(db,rules,jobs,now);rankFamilyChildren(db,rules,jobs,now);
  assert.equal(readTownNews(db)[0].category,"就職");
  assert.equal(readTownNews(db)[0].details.child,"新聞子");
  const later=now+(Math.max(rules.loverExpiryDays,rules.spouseExpiryDays)+10)*day;
  rankFamilyRelations(db,rules,later);rankFamilyRelations(db,rules,later);
  assert.equal(readTownNews(db)[0].originalMessage,"居民2さんと居民1さんが別れました。");
  assert.equal(readTownNews(db).filter(n=>n.category==="別れ").length,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM family_relations").get().n,0);
  assert.ok(db.prepare("SELECT id FROM family_children WHERE id=?").get(date.childId));
  assert.ok(other);
 }finally{db.close();}
});
test("town news retains latest 100 insertion-ordered entries, pruning rolls back with caller",()=>{
 const db=setup();try{
  const add=i=>recordTownNewsInTransaction(db,{now:now-i,category:"入居",message:"source "+i,details:{}});
  db.exec("BEGIN IMMEDIATE");for(let i=0;i<101;i++)add(i);db.exec("COMMIT");
  const rows=readTownNews(db);
  assert.equal(rows.length,100);assert.equal(rows[0].originalMessage,"source 100");assert.equal(rows.at(-1).originalMessage,"source 1");
  db.exec("BEGIN IMMEDIATE");add(101);db.exec("ROLLBACK");
  assert.deepEqual(readTownNews(db),rows);
 }finally{db.close();}
});

test("SC-02 coupon attachment preserves active row versus received physical coupon, atomic consent and one-unit replay",()=>{
 const db=setup();try{
  initCharacterEvents(db);
  const couponTemplate=parseFamilyCouponTemplate(src("dat_dir/prezento.cgi"));
  const put=db.prepare("INSERT INTO character_coupons VALUES(?,?)");
  put.run(1,3);put.run(2,0);
  const args={target:2,kind:"lover",message:"券",giftCoupon:true,couponTemplate,requestId:"coupon_invite",now};
  assert.throws(()=>familyInvite(db,rules,1,{...args,giftSourceLine:3000000}),/禮品選擇/);
  assert.throws(()=>familyInvite(db,rules,1,{...args,giftCoupon:"true"}),/禮品選擇/);
  db.exec("CREATE TRIGGER fail_coupon_receipt BEFORE INSERT ON family_receipts BEGIN SELECT RAISE(ABORT,'fault');END;");
  assert.throws(()=>familyInvite(db,rules,1,args),/fault/);
  assert.equal(getCouponBalance(db,1),3);assert.equal(getCouponBalance(db,2),0);assert.equal(listMailbox(db,2).length,0);
  db.exec("DROP TRIGGER fail_coupon_receipt");
  const v=familyInvite(db,rules,1,args);
  assert.equal(familyInvite(db,rules,1,args).replayed,true);
  assert.throws(()=>familyInvite(db,rules,1,{...args,giftCoupon:false}),/衝突/);
  assert.equal(getCouponBalance(db,1),2);assert.equal(getCouponBalance(db,2),1);
  assert.equal(listMailbox(db,2)[0].giftName,"クーポン");assert.equal(listMailbox(db,2)[0].quantity,1);
  const accept={inviteId:v.inviteId,message:"回禮",giftCoupon:true,couponTemplate,requestId:"coupon_accept",now};
  assert.throws(()=>acceptFamilyInvite(db,rules,3,accept),/本人/);
  assert.equal(acceptFamilyInvite(db,rules,2,accept).kind,"lover");
  assert.equal(acceptFamilyInvite(db,rules,2,accept).replayed,true);
  assert.equal(getCouponBalance(db,1),3);assert.equal(db.prepare("SELECT 1 FROM character_coupons WHERE user_id=2").get(),undefined);
  const physical=familyInvite(db,rules,1,{...args,target:3,requestId:"coupon_physical"});
  assert.equal(getCouponBalance(db,1),2);assert.equal(getCouponBalance(db,3),0);
  const item=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=3").get();
  assert.equal(item.category,"ギフト商品");assert.equal(item.original_name,"クーポン");assert.equal(item.durability,1);
  const expected=[...couponTemplate];expected[0]="ギフト商品";expected[21]="1";expected[29]="\t居民1さんからの贈り物です。";expected[30]=String(Math.floor(now/1000));expected[31]="0";
  assert.deepEqual(JSON.parse(item.raw_fields_json),expected);
  assert.equal(listMailbox(db,3)[0].familySubjectId,physical.inviteId);
  assert.throws(()=>familyInvite(db,rules,3,{...args,target:4,requestId:"coupon_no_balance"}),/優惠券不足/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM gift_events").get().n,3);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});
