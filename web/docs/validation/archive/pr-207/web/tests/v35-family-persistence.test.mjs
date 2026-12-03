import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {initLegacyInventoryTables} from "../src/legacy-inventory.mjs";
import {parseLegacyJobs,decodeLegacyText} from "../src/engine.mjs";
import {initBankTables,setBankActorDailyHook,settleBankInterest} from "../src/banking.mjs";
import {parseFamilyRules,FAMILY_STATS} from "../src/social-family-source.mjs";
import {initFamilyTables,parseProfileOptions,writeFamilyProfile,familyInvite,acceptFamilyInvite,familyDate,breakFamilyRelation,rankFamilyRelations,nameFamilyChild,rankFamilyChildren,settleFamilyAccessInTransaction,educateFamilyChild} from "../src/social-family-store.mjs";
const src=n=>decodeLegacyText(readFileSync(new URL("../../"+n,import.meta.url)));
const ini=src("town_ini.cgi"),kekkon=src("kekkon.cgi"),rules=parseFamilyRules(ini,kekkon,src("dat_dir/love.cgi")),options=parseProfileOptions(ini,kekkon),jobs=parseLegacyJobs(src("dat_dir/job.cgi"));
const now=1795996800000,today="2026-11-30",day=86400000;
const stats=Object.fromEntries(FAMILY_STATS.map(k=>[k,10000]));
function setup(path){
 const db=new DatabaseSync(path);db.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(id INTEGER PRIMARY KEY);CREATE TABLE characters(id INTEGER PRIMARY KEY,user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,name TEXT,gender TEXT,money INTEGER,bank INTEGER,stats_json TEXT);");
 for(let i=1;i<=7;i++){db.prepare("INSERT INTO users VALUES(?)").run(i);db.prepare("INSERT INTO characters VALUES(?,?,?,?,?,?,?)").run(i,i,"居民"+i,i%2?"male":"female",1000000,0,JSON.stringify(stats));}
 initBankTables(db);initFamilyTables(db);initLegacyInventoryTables(db);
 for(let i=1;i<=7;i++)writeFamilyProfile(db,rules,options,i,{action:"register",input:{p1:options.p1[1]},requestId:"register_"+i,now});
 return db;
}
function link(db,a,b){
 const v=familyInvite(db,rules,a,{target:b,kind:"lover",message:"告白",requestId:"invite_"+a+"_"+b,now});
 return acceptFamilyInvite(db,rules,b,{inviteId:v.inviteId,message:"同意",requestId:"accept_"+a+"_"+b,now}).relationId;
}

const open=path=>{const db=new DatabaseSync(path);db.exec("PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000;");return db;};
const tables=["characters","family_profiles","family_relations","family_spouses","family_invites","family_children","family_receipts","family_access_days","bank_ledger","bank_accounts","bank_tax_state","legacy_inventory_items"];
const snapshot=db=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
test("V35 file-backed family stale consent and replay after reopen",()=>{
 const dir=mkdtempSync(join(tmpdir(),"v35-family-")),path=join(dir,"family.sqlite");let db=setup(path),peer=null;
 try{
  const rel=link(db,1,2);
  // Controlled threshold fixture: real invitation and consent transactions, not a claimed player progression.
  db.prepare("UPDATE family_relations SET memories_json='[100,100,100,100,100]' WHERE id=?").run(rel);
  const old=familyInvite(db,rules,1,{target:2,kind:"spouse",message:"求婚",requestId:"old_proposal",now});
  breakFamilyRelation(db,2,{relationId:rel,requestId:"old_breakup"});
  const inv=familyInvite(db,rules,1,{target:2,kind:"lover",message:"重新告白",requestId:"new_invitation",now});
  db.close();db=open(path);peer=open(path);
  const args={inviteId:inv.inviteId,message:"同意",requestId:"new_acceptance",now};
  const fresh=acceptFamilyInvite(peer,rules,2,args);assert.notEqual(fresh.relationId,rel);
  db.prepare("UPDATE family_relations SET memories_json='[100,100,100,100,100]' WHERE id=?").run(fresh.relationId);
  const stable=snapshot(db);
  assert.throws(()=>acceptFamilyInvite(peer,rules,2,{inviteId:old.inviteId,message:"同意",requestId:"stale_acceptance",now}),/失效/);
  assert.deepEqual(snapshot(db),stable);
  assert.equal(acceptFamilyInvite(db,rules,2,args).replayed,true);
  assert.throws(()=>acceptFamilyInvite(db,rules,2,{...args,message:"另一內容"}),/衝突/);
  assert.throws(()=>acceptFamilyInvite(db,rules,3,{...args,requestId:"third_person"}),/本人/);
  assert.deepEqual(snapshot(db),stable);
  const proposal=familyInvite(db,rules,1,{target:2,kind:"spouse",message:"新求婚",requestId:"new_proposal",now});
  const marry={inviteId:proposal.inviteId,message:"同意",requestId:"new_marriage",now};
  acceptFamilyInvite(peer,rules,2,marry);const married=snapshot(db);
  db.close();peer.close();peer=null;db=open(path);
  assert.equal(acceptFamilyInvite(db,rules,2,marry).replayed,true);assert.deepEqual(snapshot(db),married);
  assert.equal(married.family_spouses.length,2);assert.equal(married.family_relations.length,1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  console.log("V35_CONSENT",JSON.stringify({staleRejected:true,reopen:true,actorScope:true,unchanged:true,controlled:true,human:false}));
 }finally{peer?.close();db.close();rmSync(dir,{recursive:true,force:true});}
});
test("V35 actual credit authority and education rollback across SQLite reopen",()=>{
 const dir=mkdtempSync(join(tmpdir(),"v35-care-")),path=join(dir,"family.sqlite");let db=setup(path),peer=null;
 try{
  const rel=link(db,1,2);
  const childId=familyDate(db,rules,1,{relationId:rel,name:"自分の部屋へ呼ぶ",payment:"cash",requestId:"birth_credit",now,today},()=>0.5).childId;
  nameFamilyChild(db,1,{childId,name:"子",requestId:"name_credit",now});
  // Controlled authentic-format card rows; no claim of shop acquisition.
  const addCard=(uid,line,at)=>{const f=Array(33).fill("0");f[0]="日用品";f[1]="クレジットカード";f[9]="クレジット";f[21]="1";f[22]="日";f[30]=String(at);db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,'__web_retail__',?,?,?,?,?,?,?,?,?)").run(uid,line,f[0],f[1],f[9],1,f[22],at,0,JSON.stringify(f));};
  addCard(1,6100001,Math.floor(now/1000)-100);addCard(2,6100002,Math.floor(now/1000)-100);addCard(1,6100003,Math.floor(now/1000)-86400);
  db.prepare("UPDATE characters SET bank=500000 WHERE user_id=1").run();
  settleBankInterest(db,1,today,now);
  const args={childId,key:"kokugo",amount:10,payment:"credit",cardSourceLine:6100001,requestId:"care_credit",now,today};
  peer=open(path);const before=snapshot(db);
  for(const line of [6100002,6100003,999]){assert.throws(()=>educateFamilyChild(peer,rules,1,{...args,cardSourceLine:line}),/信用卡/);assert.deepEqual(snapshot(db),before);}
  db.exec("CREATE TRIGGER v35_receipt_fail BEFORE INSERT ON family_receipts BEGIN SELECT RAISE(ABORT,'v35 fault');END;");
  assert.throws(()=>educateFamilyChild(peer,rules,1,args),/v35 fault/);assert.deepEqual(snapshot(db),before);
  db.exec("DROP TRIGGER v35_receipt_fail");
  const result=educateFamilyChild(peer,rules,1,args);assert.equal(result.cost,200000);assert.equal(result.gain,10);
  const after=snapshot(db);assert.equal(after.characters[0].bank,before.characters[0].bank-200000);assert.equal(after.characters[0].money,before.characters[0].money);
  assert.equal(after.bank_ledger.length,before.bank_ledger.length+1);assert.deepEqual(after.legacy_inventory_items,before.legacy_inventory_items);
  assert.equal(JSON.parse(after.family_children[0].data_json).stats.kokugo,10);
  db.close();peer.close();peer=null;db=open(path);
  assert.equal(educateFamilyChild(db,rules,1,args).replayed,true);assert.deepEqual(snapshot(db),after);
  assert.throws(()=>educateFamilyChild(db,rules,2,{...args,cardSourceLine:6100002,requestId:"too_soon",now:now+10799999}),/間隔/);
  assert.deepEqual(snapshot(db),after);assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  console.log("V35_CREDIT_CARE",JSON.stringify({credit:200000,foreignCardRejected:true,expiredRejected:true,rollback:true,replay:true,controlled:true,human:false}));
 }finally{peer?.close();db.close();rmSync(dir,{recursive:true,force:true});}
});
