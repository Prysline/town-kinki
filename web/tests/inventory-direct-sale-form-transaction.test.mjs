import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {decodeLegacyText} from "../src/engine.mjs";
import {initBankTables} from "../src/banking.mjs";
import {initLegacyItemUseTables} from "../src/legacy-item-use.mjs";
import {parseLegacyRetailCatalog,initRetailTables,ensureRetailDay,buyRetailItem} from "../src/retail.mjs";
import {resolvePurchasedDirectSaleFormCandidate,inspectPurchasedDirectSaleFormTargetCandidate,projectPurchasedDirectSale} from "../src/inventory-direct-sale-retail.mjs";
import {initInventoryDirectSaleTables,sellOrdinaryInventoryFormCandidate,sellOrdinaryInventoryConfirmedTargetCandidate,listOrdinaryInventorySaleForms,listOrdinaryInventoryConfirmedTargets,prepareOrdinaryInventorySaleForms} from "../src/inventory-direct-sale-transaction.mjs";
import {handleInventoryDirectSaleGet,handleInventoryDirectSalePost} from "../src/routes/inventory-direct-sale.mjs";

const now=Date.parse("2026-12-10T02:00:00Z"), day="2026-12-10";
function row(id,{name="same",category="A",remaining=3,last=0,price="12"}={}){
  const f=Array(33).fill("0");
  Object.assign(f,{0:category,1:name,9:"無",21:"3",22:"回",23:"1",26:"0",30:String(now/1000-120),31:price});
  return {id,source_line:1000+id,user_id:1,original_id:"__web_retail__",original_name:name,
    category,effect:"無",durability:3,durability_unit:"回",purchased_at:now/1000-120,
    web_remaining:remaining,last_used_at_ms:last,raw_fields_json:JSON.stringify(f)};
}
function select(rows,target,at=now,mealCooldownUntilMs=0){
  return resolvePurchasedDirectSaleFormCandidate({rows,userId:1,name:target.original_name,
    category:target.category,itemId:target.id,sourceLine:target.source_line,now:at,mealCooldownUntilMs});
}
test("ordinary sale form bridge preserves same-name cross-category, meal, exact hidden-zero and explicit identity gates",()=>{
  const a=row(1,{last:now-59000}), b=row(2,{category:"B"});
  assert.equal(select([a,b],b).status,"form-blocked");
  const fractional=row(1,{last:now-59999});
  assert.equal(select([fractional,b],b).status,"form-blocked");
  assert.equal(select([fractional,b],b,now+1).status,"sold");
  const food=row(3,{name:"food",category:"食料品"});
  assert.equal(select([food],food,now,now+1).status,"form-blocked");
  assert.equal(select([food],food,now,now).status,"sold");
  const drink=row(4,{name:"drink",category:"ドリンク"});
  assert.equal(select([drink],drink,now,now+10000).status,"sold"); // frozen oyatu_kisei=no
  const hidden=row(5,{remaining:0,last:now-60000}), visible=row(6);
  // V113: the legitimate visible form targets name/category; raw item_do
  // selects the hidden first row at the exact second, including +1 Web ms.
  // Never turn that into deletion of the visible row or auto-select another ID.
  for(const at of [now,now+1,now+999]){
    const result=select([hidden,visible],visible,at);
    assert.equal(result.status,"selection-mismatch");
    assert.deepEqual(result.selected,{itemId:hidden.id,sourceLine:hidden.source_line});
  }
  assert.equal(select([hidden,visible],visible,now+1000).status,"sold");
  assert.equal(select([row(7),visible],visible).status,"selection-mismatch");
  assert.equal(select([row(8,{price:""}),visible],visible).status,"blocked-row");
  assert.equal(select([row(9,{price:""}),row(10,{name:"other"})],row(10,{name:"other"})).status,"sold");
  assert.throws(()=>select([{...a,user_id:2},b],b),/無效本人持有物/);
});
test("form-gated ordinary sale uses real retail identity, trusted actor meal field, atomic receipt and restart replay",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-sale-form-")),file=join(dir,"form.sqlite");
  let db;
  try{
    db=new DatabaseSync(file);
    db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),money INTEGER NOT NULL,bank INTEGER NOT NULL,town_id INTEGER NOT NULL,last_meal_at INTEGER NOT NULL DEFAULT 0); INSERT INTO users VALUES(1),(2); INSERT INTO characters(user_id,money,bank,town_id) VALUES(1,9999999,9999999,0),(2,9999999,9999999,0);");
    initBankTables(db);initLegacyItemUseTables(db);initRetailTables(db);initInventoryDirectSaleTables(db);
    const catalog=parseLegacyRetailCatalog(decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url))));
    const paper=catalog.find(x=>x.name==="油取り紙");assert.ok(paper);
    ensureRetailDay(db,[paper],day,()=>0);
    const purchased=buyRetailItem(db,1,[paper],{shop:"depart1",sku:paper.sku,requestId:"form_buy_001",now,day,hasBuilding:()=>true});
    const held=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 AND source_line=?").get(purchased.sourceLine);
    const args={itemId:held.id,sourceLine:held.source_line,name:held.original_name,category:held.category,requestId:"form_sale_001",day,now:now+60000};
    const tables=["characters","legacy_inventory_items","legacy_item_usage","legacy_mono_order","legacy_inventory_identity","retail_purchases","retail_stock","bank_accounts","bank_tax_state","bank_tax_assessments","bank_ledger","inventory_direct_sales","sqlite_sequence"];
    const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const before=snapshot();
    const amount=Number(JSON.parse(held.raw_fields_json)[31])*held.durability;
    assert.deepEqual(listOrdinaryInventorySaleForms(db,1,now+59999),[]);
    assert.deepEqual(listOrdinaryInventorySaleForms(db,1,args.now),[{itemId:held.id,sourceLine:held.source_line,name:held.original_name,category:held.category,amount}]);
    assert.deepEqual(listOrdinaryInventorySaleForms(db,2,args.now),[]);
    assert.deepEqual(listOrdinaryInventoryConfirmedTargets(db,1,args.now),[]);
    assert.deepEqual(snapshot(),before);
    assert.throws(()=>sellOrdinaryInventoryFormCandidate(db,1,{...args,now:now+59999}),/form-blocked/);
    assert.throws(()=>sellOrdinaryInventoryFormCandidate(db,2,args),/not-found/);
    assert.deepEqual(snapshot(),before);
    db.exec("CREATE TRIGGER reject_sale_form BEFORE INSERT ON inventory_direct_sales BEGIN SELECT RAISE(ABORT,'form receipt fault'); END");
    assert.throws(()=>sellOrdinaryInventoryFormCandidate(db,1,args),/form receipt fault/);
    assert.deepEqual(snapshot(),before);db.exec("DROP TRIGGER reject_sale_form");
    const result=sellOrdinaryInventoryFormCandidate(db,1,args);
    assert.deepEqual(result,{itemId:held.id,sourceLine:held.source_line,name:held.original_name,category:held.category,amount,replayed:false});
    assert.equal(db.prepare("SELECT * FROM legacy_inventory_items WHERE id=?").get(held.id),undefined);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,before.characters.find(x=>x.user_id===1).money+amount);
    const committed=snapshot();
    db.close();db=undefined;db=new DatabaseSync(file);db.exec("PRAGMA foreign_keys=ON");
    initInventoryDirectSaleTables(db);
    assert.deepEqual(sellOrdinaryInventoryFormCandidate(db,1,args),{...result,replayed:true});
    assert.deepEqual(snapshot(),committed);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});

test("V113 ordinary sale form witness distinguishes the hidden exhausted source target without authorizing a sale",()=>{
  const hidden=row(5,{remaining:0,last:now-60000}),visible=row(6);
  const args=(rows,target,at=now)=>({rows,userId:1,name:target.original_name,
    category:target.category,itemId:target.id,sourceLine:target.source_line,now:at,mealCooldownUntilMs:0});
  const rows=[hidden,visible],before=structuredClone(rows);
  for(const at of [now,now+1,now+999]){
    const witness=inspectPurchasedDirectSaleFormTargetCandidate(args(rows,visible,at));
    assert.equal(witness.status,"requires-explicit-target");
    assert.deepEqual(witness.form,{itemId:visible.id,sourceLine:visible.source_line});
    assert.deepEqual(witness.selected,{itemId:hidden.id,sourceLine:hidden.source_line});
    assert.equal(witness.quote.remaining,0);assert.equal(witness.quote.price,0);
    assert.equal(witness.quote.unitPrice,12);
    assert.equal(projectPurchasedDirectSale(hidden,at),null,"ordinary quote remains closed to exhausted rows");
    assert.equal(resolvePurchasedDirectSaleFormCandidate(args(rows,visible,at)).status,"selection-mismatch");
  }
  assert.deepEqual(rows,before,"inspection cannot change held rows");
  assert.equal(inspectPurchasedDirectSaleFormTargetCandidate(args(rows,visible,now+1000)).status,"sold");
  assert.equal(inspectPurchasedDirectSaleFormTargetCandidate(args(rows,hidden)).status,"form-blocked");
  assert.equal(inspectPurchasedDirectSaleFormTargetCandidate(args([row(5,{remaining:0,last:now-59999}),visible],visible)).status,"form-blocked");
  assert.equal(inspectPurchasedDirectSaleFormTargetCandidate(args([row(5,{remaining:0,last:now-60000,price:""}),visible],visible)).status,"blocked-row");
  assert.equal(inspectPurchasedDirectSaleFormTargetCandidate(args([{...hidden,original_id:"__unknown__"},visible],visible)).status,"selection-mismatch");
  assert.equal(inspectPurchasedDirectSaleFormTargetCandidate(args([row(7),visible],visible)).status,"selection-mismatch");
  assert.throws(()=>inspectPurchasedDirectSaleFormTargetCandidate(args([{...hidden,user_id:2},visible],visible)),/無效本人持有物/);
});

test("V113 explicitly confirmed source target sale: two identities, exact boundary, atomic receipt and restart replay",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-sale-target-")),file=join(dir,"target.sqlite");
  let db;
  try{
    db=new DatabaseSync(file);
    db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,money INTEGER NOT NULL,bank INTEGER NOT NULL,town_id INTEGER NOT NULL,last_meal_at INTEGER NOT NULL DEFAULT 0); INSERT INTO users VALUES(1),(2); INSERT INTO characters(user_id,money,bank,town_id) VALUES(1,9999999,9999999,0),(2,9999999,9999999,0);");
    initBankTables(db);initLegacyItemUseTables(db);initRetailTables(db);
    // Existing candidate database: receipt table without the new companion.
    db.exec("CREATE TABLE inventory_direct_sales(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,request_id TEXT NOT NULL,item_id INTEGER NOT NULL,source_line INTEGER NOT NULL,name TEXT NOT NULL,category TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>=0),created_at INTEGER NOT NULL,UNIQUE(user_id,request_id));");
    db.prepare("INSERT INTO inventory_direct_sales(user_id,request_id,item_id,source_line,name,category,amount,created_at) VALUES(2,'old_sale_123',9,99,'old','A',12,?)").run(now);
    const oldReceipt=db.prepare("SELECT * FROM inventory_direct_sales").get();
    initInventoryDirectSaleTables(db);
    assert.deepEqual(db.prepare("SELECT * FROM inventory_direct_sales").get(),oldReceipt);
    assert.equal(db.prepare("SELECT count(*) n FROM inventory_direct_sale_forms").get().n,0);
    assert.deepEqual(sellOrdinaryInventoryFormCandidate(db,2,{itemId:9,sourceLine:99,name:"old",category:"A",requestId:"old_sale_123",day,now}),{itemId:9,sourceLine:99,name:"old",category:"A",amount:12,replayed:true});
    const catalog=parseLegacyRetailCatalog(decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url))));
    const paper=catalog.find(x=>x.name==="油取り紙");assert.ok(paper);
    ensureRetailDay(db,[paper],day,()=>0);
    const bought=buyRetailItem(db,1,[paper],{shop:"depart1",sku:paper.sku,requestId:"target_buy_001",now,day,hasBuilding:()=>true});
    const hidden=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 AND source_line=?").get(bought.sourceLine);
    const raw=JSON.parse(hidden.raw_fields_json);
    // V113's duplicate original rows are a controlled fixture, not a claim
    // that an ordinary repeat purchase appends a duplicate.
    const line=hidden.source_line+100;
    db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .run(1,hidden.original_id,line,hidden.category,hidden.original_name,hidden.effect,hidden.durability,hidden.durability_unit,hidden.purchased_at,hidden.last_used_at,hidden.raw_fields_json);
    const visible=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 AND source_line=?").get(line);
    assert.equal(hidden.durability_unit,"回");
    const interval=Number(raw[23])*60000;
    const used=now+120000,at=used+interval;
    db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(?,?,0,?)").run(1,hidden.source_line,used);
    const args={itemId:visible.id,sourceLine:visible.source_line,targetItemId:hidden.id,targetSourceLine:hidden.source_line,name:visible.original_name,category:visible.category,requestId:"target_sale_001",day,now:at};
    const tables=["characters","legacy_inventory_items","legacy_item_usage","legacy_mono_order","legacy_inventory_identity","retail_purchases","retail_stock","bank_accounts","bank_tax_state","bank_tax_assessments","bank_ledger","inventory_direct_sales","inventory_direct_sale_forms","sqlite_sequence"];
    const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const before=snapshot();
    class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}
    const query=(userId=1,time=at,searchParams=new URLSearchParams())=>handleInventoryDirectSaleGet({db,user:{id:userId},gameNow:()=>time,HttpError,searchParams,confirmedTarget:true});
    const explicit={itemId:visible.id,sourceLine:visible.source_line,name:visible.original_name,category:visible.category,targetItemId:hidden.id,targetSourceLine:hidden.source_line,requestId:args.requestId,confirm:true};
    const route="/api/inventory/direct-sale/confirmed-target";
    const post=(data=explicit,userId=1,time=at,path=route)=>handleInventoryDirectSalePost(path,data,{db,user:{id:userId},gameNow:()=>time,todayFor:()=>day,snapshot:()=>({}),HttpError}).inventoryDirectSaleResult;
    assert.deepEqual(listOrdinaryInventorySaleForms(db,1,at),[]);
    for(const time of [at,at+1,at+999]){
      assert.deepEqual(query(1,time),{items:[{itemId:visible.id,sourceLine:visible.source_line,name:visible.original_name,category:visible.category,targetItemId:hidden.id,targetSourceLine:hidden.source_line,amount:0}]});
    }
    assert.deepEqual(query(2),{items:[]});
    assert.deepEqual(query(1,at-1),{items:[]});
    assert.throws(()=>query(1,at+1000),/寫回/);
    assert.throws(()=>query(1,at,new URLSearchParams("userId=2")),/外部條件/);
    assert.throws(()=>post({...explicit,confirm:false}),/確認/);
    assert.throws(()=>post({...explicit,amount:0}),/確認/);
    assert.throws(()=>post({...explicit,now:at}),/確認/);
    assert.throws(()=>post({...explicit,userId:1}),/確認/);
    assert.throws(()=>post(explicit,1,at,"/api/inventory/direct-sale"),/確認/);
    assert.throws(()=>post(explicit,2),/目標/);
    assert.throws(()=>post({...explicit,targetSourceLine:hidden.source_line+1}),/目標/);
    assert.throws(()=>post(explicit,1,at+1000),/寫回|目標/);
    assert.deepEqual(snapshot(),before);
    const sell=(p=args,user=1)=>sellOrdinaryInventoryConfirmedTargetCandidate(db,user,p);
    assert.throws(()=>sell({...args,targetItemId:visible.id}),/不同/);
    assert.throws(()=>sell({...args,targetSourceLine:hidden.source_line+1}),/目標/);
    assert.throws(()=>sell({...args,now:at-1}),/目標/);
    assert.throws(()=>sell({...args,now:at+1000}),/寫回|目標/);
    assert.throws(()=>sell(args,2),/目標/);
    assert.throws(()=>sellOrdinaryInventoryFormCandidate(db,1,args),/selection-mismatch/);
    assert.deepEqual(snapshot(),before);
    db.exec("CREATE TRIGGER reject_dual_sale BEFORE INSERT ON inventory_direct_sale_forms BEGIN SELECT RAISE(ABORT,'dual receipt fault'); END");
    assert.throws(()=>sell(),/dual receipt fault/);
    assert.deepEqual(snapshot(),before);
    db.exec("DROP TRIGGER reject_dual_sale");
    const out=post();
    assert.deepEqual(out,{itemId:hidden.id,sourceLine:hidden.source_line,name:visible.original_name,category:visible.category,amount:0,replayed:false,form:{itemId:visible.id,sourceLine:visible.source_line}});
    assert.equal(db.prepare("SELECT * FROM legacy_inventory_items WHERE id=?").get(hidden.id),undefined);
    assert.deepEqual(db.prepare("SELECT * FROM legacy_inventory_items WHERE id=?").get(visible.id),visible);
    assert.equal(db.prepare("SELECT * FROM legacy_item_usage WHERE user_id=1 AND source_line=?").get(hidden.source_line),undefined);
    assert.equal(db.prepare("SELECT * FROM legacy_mono_order WHERE item_id=?").get(hidden.id),undefined);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,before.characters[0].money);
    assert.deepEqual(db.prepare("SELECT * FROM retail_purchases ORDER BY rowid").all(),before.retail_purchases);
    const committed=snapshot();
    db.close();db=new DatabaseSync(file);db.exec("PRAGMA foreign_keys=ON");initInventoryDirectSaleTables(db);
    assert.deepEqual(post(explicit,1,at+10000),{...out,replayed:true});
    assert.deepEqual(sell({...args,now:at+10000}),{...out,replayed:true});
    assert.throws(()=>sell({...args,targetSourceLine:hidden.source_line+1}),/請求編號/);
    assert.throws(()=>sell({...args,itemId:visible.id+100}),/請求編號/);
    assert.throws(()=>sellOrdinaryInventoryFormCandidate(db,1,{...args,itemId:hidden.id,sourceLine:hidden.source_line}),/請求編號/);
    assert.deepEqual(snapshot(),committed);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    db.exec("DELETE FROM users WHERE id=1");
    assert.equal(db.prepare("SELECT count(*) n FROM inventory_direct_sale_forms").get().n,0);
    assert.deepEqual(db.prepare("SELECT * FROM inventory_direct_sales").get(),oldReceipt);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});


test("A13.98 explicit original item-view writeback precedes sale projection, exact-second zero target, rollback and restart",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-sale-prepare-")),file=join(dir,"prepare.sqlite");
  let db;
  try{
    db=new DatabaseSync(file);
    db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,money INTEGER NOT NULL,bank INTEGER NOT NULL,town_id INTEGER NOT NULL,last_meal_at INTEGER NOT NULL DEFAULT 0); INSERT INTO users VALUES(1),(2); INSERT INTO characters(user_id,money,bank,town_id) VALUES(1,9999999,9999999,0),(2,9999999,9999999,0);");
    initBankTables(db);initLegacyItemUseTables(db);initRetailTables(db);initInventoryDirectSaleTables(db);
    const catalog=parseLegacyRetailCatalog(decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url))));
    const paper=catalog.find(x=>x.name==="油取り紙");assert.ok(paper);
    ensureRetailDay(db,[paper],day,()=>0);
    const buy=(id)=>buyRetailItem(db,id,[paper],{shop:"depart1",sku:paper.sku,requestId:"prepare_buy_"+id,now,day,hasBuilding:()=>true});
    const bought=buy(1);buy(2);
    const hidden=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 AND source_line=?").get(bought.sourceLine);
    const raw=JSON.parse(hidden.raw_fields_json);assert.equal(hidden.durability_unit,"回");
    // Controlled original duplicate row; normal repeated purchase is not claimed to append.
    const line=hidden.source_line+100;
    db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .run(1,hidden.original_id,line,hidden.category,hidden.original_name,hidden.effect,hidden.durability,hidden.durability_unit,hidden.purchased_at,hidden.last_used_at,hidden.raw_fields_json);
    const visible=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 AND source_line=?").get(line);
    const used=now+120000,at=used+Number(raw[23])*60000;
    db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(?,?,0,?)").run(1,hidden.source_line,used);
    const tables=["characters","legacy_inventory_items","legacy_item_usage","legacy_mono_order","legacy_inventory_identity","retail_purchases","retail_stock","bank_accounts","bank_tax_state","bank_tax_assessments","bank_ledger","inventory_direct_sales","inventory_direct_sale_forms","sqlite_sequence"];
    const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const before=snapshot();
    const exact=prepareOrdinaryInventorySaleForms(db,1,at);
    assert.deepEqual(exact.writeback,{kept:[hidden.id,visible.id],removed:[]});
    assert.deepEqual(exact.items,[]);
    assert.deepEqual(exact.confirmedTargets,[{itemId:visible.id,sourceLine:line,name:visible.original_name,category:visible.category,targetItemId:hidden.id,targetSourceLine:hidden.source_line,amount:0}]);
    assert.deepEqual(snapshot(),before);
    assert.throws(()=>listOrdinaryInventorySaleForms(db,1,at+1000),/寫回/);
    assert.deepEqual(snapshot(),before,"passive read cannot clean the expired source row");
    db.exec("CREATE TRIGGER reject_prepare_order BEFORE UPDATE ON legacy_mono_order BEGIN SELECT RAISE(ABORT,'prepare order fault'); END");
    assert.throws(()=>prepareOrdinaryInventorySaleForms(db,1,at+1000),/prepare order fault/);
    assert.deepEqual(snapshot(),before,"deletion and order must roll back together");
    db.exec("DROP TRIGGER reject_prepare_order");
    const amount=Number(raw[31])*visible.durability;
    const prepared=prepareOrdinaryInventorySaleForms(db,1,at+1000);
    assert.deepEqual(prepared,{writeback:{kept:[visible.id],removed:[hidden.id]},items:[{itemId:visible.id,sourceLine:line,name:visible.original_name,category:visible.category,amount}],confirmedTargets:[]});
    assert.deepEqual(db.prepare("SELECT * FROM legacy_inventory_items WHERE id=?").get(visible.id),visible);
    assert.equal(db.prepare("SELECT * FROM legacy_item_usage WHERE user_id=1 AND source_line=?").get(hidden.source_line),undefined);
    assert.equal(db.prepare("SELECT * FROM legacy_mono_order WHERE item_id=?").get(hidden.id),undefined);
    assert.equal(db.prepare("SELECT position FROM legacy_mono_order WHERE item_id=?").get(visible.id).position,1);
    assert.deepEqual(snapshot().characters,before.characters);
    assert.deepEqual(snapshot().retail_purchases,before.retail_purchases);
    assert.deepEqual(snapshot().legacy_inventory_identity,before.legacy_inventory_identity);
    assert.deepEqual(snapshot().legacy_inventory_items.filter(x=>x.user_id===2),before.legacy_inventory_items.filter(x=>x.user_id===2));
    assert.deepEqual(snapshot().inventory_direct_sales,[]);
    const saved=snapshot();
    db.close();db=undefined;db=new DatabaseSync(file);db.exec("PRAGMA foreign_keys=ON");initInventoryDirectSaleTables(db);
    assert.deepEqual(prepareOrdinaryInventorySaleForms(db,1,at+1000),{...prepared,writeback:{kept:[visible.id],removed:[]}});
    assert.deepEqual(snapshot(),saved);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    console.log("A1398_ITEM_VIEW_PREPARE "+JSON.stringify({exactSecond:true,explicitCleanup:true,rollback:true,restart:true,otherOwnerPreserved:true,controlled:true,human:false}));
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});
