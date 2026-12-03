import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {decodeLegacyText} from "../src/engine.mjs";
import {initBankTables} from "../src/banking.mjs";
import {initLegacyItemUseTables} from "../src/legacy-item-use.mjs";
import {parseLegacyRetailCatalog,initRetailTables,ensureRetailDay,buyRetailItem} from "../src/retail.mjs";
import {listRetailDirectSaleProjections,projectRetailDirectSale} from "../src/inventory-direct-sale-retail.mjs";

const catalog=parseLegacyRetailCatalog(decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url))));
const now=1760000000000,day="2026-10-09";
function setup(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),money INTEGER NOT NULL,bank INTEGER NOT NULL,town_id INTEGER NOT NULL); INSERT INTO users VALUES(1),(2); INSERT INTO characters VALUES(1,9999999,9999999,0),(2,9999999,9999999,0);");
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
