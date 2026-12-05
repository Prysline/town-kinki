import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {STAT_KEYS,decodeLegacyText} from "../src/engine.mjs";
import {initBankTables} from "../src/banking.mjs";
import {initLegacyItemUseTables,useLegacyItem} from "../src/legacy-item-use.mjs";
import {parseLegacyRetailCatalog,initRetailTables,ensureRetailDay,buyRetailItem} from "../src/retail.mjs";
import {listRetailDirectSaleProjections,projectRetailDirectSale} from "../src/inventory-direct-sale-retail.mjs";

const catalog=parseLegacyRetailCatalog(decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url))));
const now=1760000000000,day="2026-10-09";
function setup(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),money INTEGER NOT NULL,bank INTEGER NOT NULL,town_id INTEGER NOT NULL,stats_json TEXT,body_energy INTEGER,brain_energy INTEGER,recovered_at INTEGER,health_index INTEGER,weight REAL,height INTEGER,bmi REAL,last_meal_at INTEGER); INSERT INTO users VALUES(1),(2); INSERT INTO characters(user_id,money,bank,town_id) VALUES(1,9999999,9999999,0),(2,9999999,9999999,0);");
  db.prepare("UPDATE characters SET stats_json=?,body_energy=25,brain_energy=35,recovered_at=?,health_index=50,weight=60,height=165,bmi=22,last_meal_at=0").run(JSON.stringify(Object.fromEntries(STAT_KEYS.map(k=>[k,20]))),now);
  initBankTables(db);initLegacyItemUseTables(db);initRetailTables(db);
  return db;
}
function buy(db,item,userId,requestId){
  ensureRetailDay(db,[item],day,()=>0);
  return buyRetailItem(db,userId,[item],{shop:"depart1",sku:item.sku,requestId,now,day,hasBuilding:()=>true});
}
test("direct sale projection uses actual retail purchase f31, owner, stable row ID, wait and usage overlay without writing",()=>{
  const db=setup();
  try{
    const item=catalog.find(x=>x.name==="油取り紙");
    assert.ok(item&&item.durabilityUnit==="回"&&item.durability>1);
    const receipt=buy(db,item,1,"sale_quote_owner_01");
    buy(db,item,2,"sale_quote_owner_02");
    const row=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 AND source_line=?").get(receipt.sourceLine);
    const raw=JSON.parse(row.raw_fields_json);
    const read=at=>listRetailDirectSaleProjections(db,1,at)[0];
    const money=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    assert.equal(read(now+59999).status,"purchase-wait");
    assert.deepEqual(read(now+60000),{itemId:row.id,sourceLine:row.source_line,name:row.original_name,category:row.category,unit:"回",unitPrice:Number(raw[31]),remaining:row.durability,status:"sold",price:Math.min(100000000,Number(raw[31])*row.durability)});
    assert.equal(Number(raw[31]),Math.trunc(receipt.paid/row.durability));
    assert.notEqual(listRetailDirectSaleProjections(db,2,now+60000)[0].itemId,row.id);
    const used=now+60001,interval=Number(raw[23])*60000;
    db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(1,?,?,?)").run(row.source_line,row.durability-1,used);
    assert.equal(read(used+interval-1).status,"item-cooldown");
    assert.equal(read(used+interval).price,Math.min(100000000,Number(raw[31])*(row.durability-1)));
    assert.deepEqual(db.prepare("SELECT * FROM legacy_inventory_items WHERE id=?").get(row.id),row);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,money);
    assert.equal(db.prepare("SELECT remaining FROM legacy_item_usage WHERE user_id=1 AND source_line=?").get(row.source_line).remaining,row.durability-1);
  }finally{db.close();}
});
test("direct sale retail projection preserves day floor and excludes expired, frozen, insurance, gift and malformed price rows",()=>{
  const db=setup();
  try{
    const item=catalog.find(x=>x.name==="無駄知識を覚える本");
    assert.ok(item&&item.durabilityUnit==="日");
    const receipt=buy(db,item,1,"sale_quote_days_01");
    const row=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 AND source_line=?").get(receipt.sourceLine);
    const raw=JSON.parse(row.raw_fields_json);
    const q=listRetailDirectSaleProjections(db,1,now+60000)[0];
    assert.equal(q.remaining,row.durability);
    assert.equal(q.price,Math.min(100000000,Number(raw[31])*row.durability));
    assert.equal(listRetailDirectSaleProjections(db,1,now+row.durability*86400000).length,0);
    for(const change of [{original_id:"original42"},{original_id:"__web_coupon__"},{original_name:"健康保険"},{category:"ギフト"},{original_name:"クレジットカード"},{raw_fields_json:JSON.stringify(raw.map((v,i)=>i===31?"":v))}]){
      assert.equal(projectRetailDirectSale({...row,...change},now+60000),null);
    }
    assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_inventory_items").get().n,1);
  }finally{db.close();}
});


test("direct sale real retail purchase, real item use, original zero-tanka replenishment and cooldown retain same item ID",()=>{
  const db=setup();
  try{
    const item=catalog.find(x=>x.name==="油取り紙");
    const first=buy(db,item,1,"sale_real_buy_01");
    const before=listRetailDirectSaleProjections(db,1,now+60000)[0];
    const usedAt=now+60001;
    const used=useLegacyItem(db,1,first.sourceLine,"sale_real_use_01",usedAt);
    assert.equal(used.replayed,false);
    assert.equal(used.changes.stats.looks,2);
    const afterUse=listRetailDirectSaleProjections(db,1,usedAt)[0];
    assert.equal(afterUse.remaining,before.remaining-1);
    assert.equal(afterUse.status,"item-cooldown");
    const next=buyRetailItem(db,1,[item],{shop:"depart1",sku:item.sku,requestId:"sale_real_buy_02",now:usedAt+1,day,hasBuilding:()=>true});
    assert.equal(next.merged,true);
    assert.equal(next.sourceLine,first.sourceLine);
    const cooldown=listRetailDirectSaleProjections(db,1,usedAt+1)[0];
    assert.equal(cooldown.itemId,before.itemId);
    assert.equal(cooldown.status,"item-cooldown");
    assert.equal(cooldown.remaining,afterUse.remaining+item.durability);
    const expected=Math.floor(next.paid/cooldown.remaining);
    assert.notEqual(expected,Math.floor((before.unitPrice*afterUse.remaining+next.paid)/cooldown.remaining));
    assert.equal(cooldown.unitPrice,expected);
    const end=usedAt+Number(item.rawFields[23])*60000;
    const quote=listRetailDirectSaleProjections(db,1,end)[0];
    assert.equal(quote.price,expected*cooldown.remaining);
    assert.equal(quote.itemId,before.itemId);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_inventory_items WHERE user_id=1").get().n,1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_item_use_history WHERE user_id=1").get().n,1);
  }finally{db.close();}
});

test("ordinary sale candidate excludes all four actual credit-card purchases, not just the basic card",()=>{
  for(const name of ["クレジットカード","ゴールドクレジットカード","スペシャルクレジットカード","ブラタンメンバーズカード"]){
    const db=setup();try{
      const item=catalog.find(x=>x.name===name);
      assert.ok(item&&item.effect==="クレジット");
      const receipt=buy(db,item,1,"sale_credit_guard_01");
      const row=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 AND source_line=?").get(receipt.sourceLine);
      assert.ok(Number(JSON.parse(row.raw_fields_json)[31])>0);
      assert.equal(projectRetailDirectSale(row,now+60000),null);
      assert.deepEqual(listRetailDirectSaleProjections(db,1,now+60000),[]);
    }finally{db.close();}
  }
});

test("ordinary day renewal uses original total-added modulo, retains row and f31, replay is unchanged",()=>{
  const db=setup();try{
    const item=catalog.find(x=>x.name==="無駄知識を覚える本");
    assert.equal(item.durability,5);
    const at=now+2*86400000,laterDay="2026-10-11";
    ensureRetailDay(db,[item],day,()=>0);
    const opts={shop:"depart1",sku:item.sku,quantity:2,now,day,hasBuilding:()=>true};
    const first=buyRetailItem(db,1,[item],{...opts,requestId:"sale_day_first_01"});
    const row=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1").get();
    const balance=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    assert.equal(row.durability,10);
    ensureRetailDay(db,[item],laterDay,()=>0);
    const nextOpts={...opts,now:at,day:laterDay,requestId:"sale_day_next_01"};
    const second=buyRetailItem(db,1,[item],nextOpts);
    assert.equal(second.merged,true);
    assert.equal(second.sourceLine,first.sourceLine);
    const actual=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1").get();
    assert.equal(actual.id,row.id);
    assert.equal(actual.durability,23); // frozen Perl: (floor(8/5)+2)*5 + (8%10)
    assert.notEqual(actual.durability,18);
    const expected=JSON.parse(row.raw_fields_json);
    expected[21]="23";expected[30]=String(at/1000);expected[31]=String(Math.floor(second.paid/23));
    assert.deepEqual(JSON.parse(actual.raw_fields_json),expected);
    assert.equal(listRetailDirectSaleProjections(db,1,at+60000)[0].price,Number(expected[31])*23);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,balance-second.paid);
    assert.equal(buyRetailItem(db,1,[item],nextOpts).replayed,true);
    assert.deepEqual(db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1").get(),actual);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,balance-second.paid);
  }finally{db.close();}
});

test("ordinary retail day renewal checks original old sets, not a post-purchase cap",()=>{
  const db=setup();try{
    const item=catalog.find(x=>x.name==="無駄知識を覚える本");
    assert.equal(item.durability,5);
    const at=now+86400000,laterDay="2026-10-10";
    ensureRetailDay(db,[item],day,()=>0);
    const opts={shop:"depart1",sku:item.sku,quantity:4,now,day,hasBuilding:()=>true};
    const a=buyRetailItem(db,1,[item],{...opts,requestId:"sale_day_cap_first"});
    const old=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1").get();
    assert.equal(old.durability,20);
    ensureRetailDay(db,[item],laterDay,()=>0);
    const nextOpts={...opts,quantity:2,now:at,day:laterDay,requestId:"sale_day_cap_next"};
    const b=buyRetailItem(db,1,[item],nextOpts);
    assert.equal(b.merged,true);assert.equal(b.sourceLine,a.sourceLine);
    const actual=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1").get();
    assert.equal(actual.id,old.id);assert.equal(actual.durability,34);
    const expected=JSON.parse(old.raw_fields_json);
    expected[21]="34";expected[30]=String(at/1000);expected[31]=String(Math.floor(b.paid/34));
    assert.deepEqual(JSON.parse(actual.raw_fields_json),expected);
    const money=db.prepare("SELECT money FROM characters WHERE user_id=1").get();
    const stock=db.prepare("SELECT remaining FROM retail_stock WHERE shop='depart1' AND sku=?").get(item.sku);
    assert.throws(()=>buyRetailItem(db,1,[item],{...nextOpts,quantity:1,requestId:"sale_day_cap_reject"}),/5 件持有上限/);
    assert.deepEqual(db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1").get(),actual);
    assert.deepEqual(db.prepare("SELECT money FROM characters WHERE user_id=1").get(),money);
    assert.deepEqual(db.prepare("SELECT remaining FROM retail_stock WHERE shop='depart1' AND sku=?").get(item.sku),stock);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM retail_purchases WHERE user_id=1").get().n,2);
  }finally{db.close();}
});
