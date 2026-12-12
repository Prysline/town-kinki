import {initCharacterEvents} from "../src/events.mjs";
import {inventorySlotUsage} from "../src/inventory-life.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {decodeLegacyText} from "../src/engine.mjs";
import {initHousingTables} from "../src/housing.mjs";
import {initRoomsTables,setRoomSlots} from "../src/rooms.mjs";
import {initBankTables} from "../src/banking.mjs";
import {initInventoryTables,insuranceCoverage} from "../src/inventory.mjs";
import {initLegacyItemUseTables} from "../src/legacy-item-use.mjs";
import {parseWholesaleCatalog,initWholesaleTables,listShopInventory,defaultStorePrice,storePriceRange}
  from "../src/wholesale.mjs";
import {initPlayerStoreTables,viewPlayerStore,setPlayerStorePrice,buyPlayerStore,
  listPlayerShopSales,PLAYER_STORE_ORIGIN} from "../src/player-store.mjs";

import {listPurchasedDirectSaleProjections,projectRetailDirectSale,projectPurchasedDirectSale,resolvePurchasedDirectSaleCandidate} from "../src/inventory-direct-sale-retail.mjs";
import {heldInventoryRows} from "../src/inventory-life.mjs";
import {readLegacyMonoOrder} from "../src/legacy-mono-order.mjs";
import {legacyInventorySeenLine} from "../src/legacy-inventory-identity.mjs";
import {initRecycleTables,sellToRecycle,RECYCLE_WAIT_MS} from "../src/recycle.mjs";
import {parseLegacyRetailCatalog,initRetailTables,ensureRetailDay,buyRetailItem} from "../src/retail.mjs";

const originalHouse=decodeLegacyText(readFileSync(new URL("../../original_house.cgi",import.meta.url)));
const originalCommand=decodeLegacyText(readFileSync(new URL("../../command.pl",import.meta.url)));
const source=decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url)));
const catalog=parseWholesaleCatalog(source);
const soap=catalog.find(x=>x.name==="油取り紙");
const now=Date.parse("2026-11-20T14:30:00Z");
const params=(requestId,extra={})=>({houseId:1,sku:soap.sku,quantity:1,
  payment:"cash",requestId,now,...extra});
function fixture({buyerHome=true}={}){
  const db=new DatabaseSync(":memory:");
  db.exec([
    "PRAGMA foreign_keys=ON;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY);",
    "CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),",
    "name TEXT NOT NULL UNIQUE,town_id INTEGER NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL);",
    "INSERT INTO users(id) VALUES(1),(2),(3);",
    "INSERT INTO characters(user_id,name,town_id,money,bank) VALUES",
    "(1,'玩家店主',3,100000,100000),(2,'顧客甲',3,100000,100000),",
    "(3,'顧客乙',3,100000,100000);"
  ].join(" "));
  initHousingTables(db);
  initRoomsTables(db);
  initBankTables(db);
  initInventoryTables(db);
  initLegacyItemUseTables(db);
  initWholesaleTables(db);
  initPlayerStoreTables(db);
  db.exec([
    "INSERT INTO houses(id,owner_user_id,town_id,row_num,column_num,name,image,",
    "interior_rank,purchase_price,original_plot,created_at)",
    "VALUES(1,1,3,0,0,'店家住宅','house/kamakura.gif',3,6500000,'空地',1);"
  ].join(" "));
  if(buyerHome)db.exec([
    "INSERT INTO houses(id,owner_user_id,town_id,row_num,column_num,name,image,",
    "interior_rank,purchase_price,original_plot,created_at)",
    "VALUES(2,2,3,0,1,'顧客住宅','house/kamakura.gif',3,6500000,'空地',1);"
  ].join(" "));
  setRoomSlots(db,1,1,[{type:"1",title:"對外商店",url:""}],now);
  db.prepare([
    "INSERT INTO player_shops(house_id,owner_user_id,category,title,created_at)",
    "VALUES(1,1,'美容','原版美容專賣店',?)"
  ].join(" ")).run(now);
  seedStock(db,soap,12);
  return db;
}
function seedStock(db,item,quantity,price=null){
  const fields=[...item.fields];fields[24]=String(quantity);
  db.prepare([
    "INSERT INTO player_shop_stock(house_id,sku,category,name,unit_price,quantity,",
    "raw_fields_json,updated_at,sale_price) VALUES(1,?,?,?,?,?,?,?,?)"
  ].join(" ")).run(item.sku,item.category,item.name,item.basePrice,
    quantity,JSON.stringify(fields),now,price);
}
function getItem(db,userId=2){
  return db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=?")
    .get(userId);
}
test("原版個人住宅商店預設兩倍、超市三倍售價，自訂價介於原價十分之一與三倍",()=>{
  assert.ok(soap&&soap.durability===5);
  assert.match(originalHouse,/sub my_syouhin \{/);
  assert.match(originalHouse,/\$omise_yobi5 eq ""\)\{\$omise_yobi5 = "2"/);
  assert.match(originalHouse,/\$in\{'syo_nedan'\} \* 3/);
  assert.match(originalHouse,/\$in\{'syo_nedan'\} \/ 10/);
  assert.match(originalCommand,/sub buy_syouhin \{/);
  assert.match(originalCommand,/販売（\$katta_syouhin）/);
  assert.equal(defaultStorePrice(100,"美容"),200);
  assert.equal(defaultStorePrice(100,"スーパー"),300);
  assert.deepEqual(storePriceRange(101),{min:11,max:303});
  assert.deepEqual(storePriceRange(101,"スーパー"),{min:16,max:454});
});
test("住宅商店可參訪與設定價，非屋主不可改價，沒有本人住宅商店不能從假編號購入",()=>{
  const db=fixture();try{
    const room=viewPlayerStore(db,2,1);
    assert.equal(room.title,"原版美容專賣店");
    assert.equal(room.items[0].price,soap.basePrice*2);
    assert.equal(room.owner,false);
    assert.throws(()=>setPlayerStorePrice(db,2,{
      houseId:1,sku:soap.sku,price:soap.basePrice
    }),/店主/);
    assert.throws(()=>setPlayerStorePrice(db,1,{
      houseId:1,sku:soap.sku,price:soap.basePrice*3+1
    }),/售價/);
    assert.throws(()=>setPlayerStorePrice(db,1,{
      houseId:1,sku:soap.sku,price:Math.ceil(soap.basePrice/10)-1
    }),/售價/);
    const set=setPlayerStorePrice(db,1,{houseId:1,sku:soap.sku,price:150});
    assert.equal(set.price,150);
    assert.equal(viewPlayerStore(db,2,1).items[0].price,150);
    assert.equal(listShopInventory(db,1,1)[0].salePrice,150);
    assert.equal(listShopInventory(db,2,1).length,0);
    assert.throws(()=>buyPlayerStore(db,2,params("store_forged_house",{houseId:999})),/尚未開設/);
    db.prepare("UPDATE characters SET town_id=0 WHERE user_id=2").run();
    assert.throws(()=>viewPlayerStore(db,2,1),/城鎮/);
    assert.throws(()=>buyPlayerStore(db,2,params("store_remote_buyer")),/城鎮/);
  }finally{db.close();}
});
test("兩個玩家真實店鋪結帳：同城 10% 現金回饋、店主銀行入帳、買家本人 33 欄入庫",()=>{
  const db=fixture();try{
    const start=db.prepare("SELECT money,bank FROM characters WHERE user_id=2").get();
    const seller=db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank;
    const first=buyPlayerStore(db,2,params("store_cash_purchase_2",{quantity:2}));
    assert.equal(first.replayed,false);
    assert.equal(first.paid,soap.basePrice*2*2);
    assert.equal(first.cashback,Math.floor(first.paid/10));
    assert.equal(db.prepare("SELECT money,bank FROM characters WHERE user_id=2").get().money,
      start.money-first.paid+first.cashback);
    assert.equal(db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank,
      seller+first.paid);
    assert.equal(getItem(db).original_id,PLAYER_STORE_ORIGIN);
    assert.equal(getItem(db).durability,soap.durability*2);
    assert.equal(JSON.parse(getItem(db).raw_fields_json).length,33);
    assert.equal(viewPlayerStore(db,2,1).items[0].stock,10);
    const rerun=buyPlayerStore(db,2,params("store_cash_purchase_2",{quantity:2}));
    assert.equal(rerun.replayed,true);
    assert.equal(rerun.sourceLine,first.sourceLine);
    assert.equal(listPlayerShopSales(db,1).length,1);
    assert.equal(listPlayerShopSales(db,2).length,1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bank_ledger WHERE user_id=1").get().n,1);
    assert.throws(()=>buyPlayerStore(db,2,params("store_cash_purchase_2",{quantity:1})),/購物識別碼/);
  }finally{db.close();}
});
test("從店鋪購買同品回耐久會累加，但不得超過五份，使用餘額不被復活",()=>{
  const db=fixture();try{
    const a=buyPlayerStore(db,2,params("store_stack_first",{quantity:2}));
    db.prepare([
      "INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms)",
      "VALUES(2,?,?,?)"
    ].join(" ")).run(a.sourceLine,7,now-3000);
    const b=buyPlayerStore(db,2,params("store_stack_next",{quantity:2}));
    assert.equal(b.merged,true);
    assert.equal(b.sourceLine,a.sourceLine);
    assert.equal(getItem(db).durability,17);
    assert.equal(JSON.parse(getItem(db).raw_fields_json)[21],"17");
    assert.equal(Number(JSON.parse(getItem(db).raw_fields_json)[31]),Math.floor((b.paid-b.cashback)/17));
    assert.notEqual(Number(JSON.parse(getItem(db).raw_fields_json)[31]),Math.floor((Math.floor((a.paid-a.cashback)/10)*7+b.paid-b.cashback)/17));
    assert.equal(db.prepare("SELECT remaining FROM legacy_item_usage WHERE user_id=2").get().remaining,17);
    assert.throws(()=>buyPlayerStore(db,2,params("store_stack_exceed",{quantity:2})),/五份/);
    assert.equal(viewPlayerStore(db,2,1).items[0].stock,8);
  }finally{db.close();}
});
test("信用卡支付只可用本人仍有效的原版 33 欄信用卡；扣本人銀行，不扣現金",()=>{
  const db=fixture({buyerHome:false});try{
    const f=Array(33).fill("0");
    f[0]="日用品";f[1]="クレジットカード";f[9]="クレジット";
    f[21]="30";f[22]="日";f[30]=String(Math.floor(now/1000));
    db.prepare([
      "INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,",
      "original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json)",
      "VALUES(2,'legacy',43,'日用品','クレジットカード','クレジット',30,'日',?,0,?)"
    ].join(" ")).run(Number(f[30]),JSON.stringify(f));
    const before=db.prepare("SELECT money,bank FROM characters WHERE user_id=2").get();
    assert.throws(()=>buyPlayerStore(db,2,params("store_invalid_card",{
      payment:"bank",cardSourceLine:99999
    })),/信用卡/);
    const result=buyPlayerStore(db,2,params("store_valid_card",{
      payment:"bank",cardSourceLine:43
    }));
    assert.equal(result.cashback,0);
    assert.equal(result.paid,soap.basePrice*2);
    const after=db.prepare("SELECT money,bank FROM characters WHERE user_id=2").get();
    assert.equal(after.money,before.money);
    assert.equal(after.bank,before.bank-result.paid);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bank_ledger").get().n,2);
  }finally{db.close();}
});
test("自家店購物不再付給自己銀行銷售收入，也不領取同城回饋",()=>{
  const db=fixture();try{
    const bank=db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank;
    const buy=buyPlayerStore(db,1,params("store_owner_self_buy"));
    assert.equal(buy.cashback,0);
    assert.equal(db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank,bank);
    assert.equal(listPlayerShopSales(db,1)[0].role,"buyer");
    assert.equal(viewPlayerStore(db,1,1).items[0].stock,11);
  }finally{db.close();}
});
test("顧客餘額不足、店鋪售罄、庫存不足及屋主銀行溢位時整筆交易回滾",()=>{
  const db=fixture();try{
    db.prepare("UPDATE characters SET money=0 WHERE user_id=2").run();
    assert.throws(()=>buyPlayerStore(db,2,params("store_empty_cash")),/現金不足/);
    assert.equal(viewPlayerStore(db,2,1).items[0].stock,12);
    db.prepare("UPDATE characters SET money=100000 WHERE user_id=2").run();
    assert.throws(()=>buyPlayerStore(db,2,params("store_too_many",{quantity:6})),/1～5/);
    db.prepare("UPDATE characters SET bank=? WHERE user_id=1")
      .run(Number.MAX_SAFE_INTEGER-100);
    assert.throws(()=>buyPlayerStore(db,2,params("store_seller_overflow")),/安全範圍/);
    assert.equal(viewPlayerStore(db,2,1).items[0].stock,12);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM player_shop_sales").get().n,0);
    db.prepare("UPDATE characters SET bank=100000 WHERE user_id=1").run();
    // 改成最後剩下三件，單筆買光，直接刪除庫存（CHECK quantity > 0）。
    const remaining=[...soap.fields];remaining[24]="3";
    db.prepare([
      "UPDATE player_shop_stock SET quantity=3,raw_fields_json=?",
      "WHERE house_id=1 AND sku=?"
    ].join(" ")).run(JSON.stringify(remaining),soap.sku);
    buyPlayerStore(db,3,params("store_sold_out_last",{quantity:3}));
    assert.equal(viewPlayerStore(db,2,1).items.length,0);
    assert.throws(()=>buyPlayerStore(db,2,params("store_no_inventory")),/庫存不足|沒有上架/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM player_shop_stock WHERE house_id=1").get().n,0);
  }finally{db.close();}
});
test("店鋪未公開／類別移除後無法繞過路由出售，買家原版匯入物品不被改寫",()=>{
  const db=fixture();try{
    setRoomSlots(db,1,1,[{type:"0",title:"留言",url:""}],now);
    assert.throws(()=>buyPlayerStore(db,2,params("store_closed_buy")),/未公開/);
    assert.throws(()=>viewPlayerStore(db,2,1),/未公開/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM player_shop_sales").get().n,0);
  }finally{db.close();}
});

test("ordinary sale quote uses actual player-store paid less cashback f31, not shop catalogue price",()=>{
  const db=fixture();try{
    const receipt=buyPlayerStore(db,2,params("store_sale_quote_01",{quantity:2}));
    const row=getItem(db);
    const f=JSON.parse(row.raw_fields_json);
    const price=Math.floor((receipt.paid-receipt.cashback)/row.durability);
    assert.equal(Number(f[31]),price);
    assert.ok(receipt.cashback>0);
    assert.notEqual(price,Math.floor(receipt.paid/row.durability));
    const quote=at=>listPurchasedDirectSaleProjections(db,2,at)[0];
    assert.equal(quote(now+59999).status,"purchase-wait");
    assert.deepEqual(quote(now+60000),{itemId:row.id,sourceLine:receipt.sourceLine,
      name:row.original_name,category:row.category,unit:"回",unitPrice:price,
      remaining:row.durability,status:"sold",price:price*row.durability});
    assert.equal(projectRetailDirectSale(row,now+60000),null);
    assert.equal(projectPurchasedDirectSale({...row,original_id:"legacy"},now+60000),null);
    assert.equal(projectPurchasedDirectSale({...row,raw_fields_json:JSON.stringify(f.map((v,i)=>i===31?"":v))},now+60000),null);
    assert.deepEqual(listPurchasedDirectSaleProjections(db,1,now+60000),[]);
    const other=buyPlayerStore(db,3,params("store_sale_quote_02"));
    const otherQuote=listPurchasedDirectSaleProjections(db,3,now+60000)[0];
    assert.equal(other.cashback,0);
    assert.equal(otherQuote.unitPrice,Math.floor(other.paid/soap.durability));
    assert.notEqual(otherQuote.itemId,row.id);
    const usedAt=now+60001;
    const interval=Number(f[23])*60000;
    db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(2,?,?,?)")
      .run(row.source_line,row.durability-1,usedAt);
    const money=db.prepare("SELECT money FROM characters WHERE user_id=2").get().money;
    assert.equal(quote(usedAt+interval-1).status,"item-cooldown");
    assert.equal(quote(usedAt+interval).price,price*(row.durability-1));
    assert.deepEqual(getItem(db),row);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=2").get().money,money);
  }finally{db.close();}
});

test("ordered ordinary sale candidate cannot skip earlier held rows or substitute requested ID across actual purchase origins",()=>{
  const db=fixture();try{
    const player=buyPlayerStore(db,2,params("store_order_sale_01"));
    const retailItem=parseLegacyRetailCatalog(source).find(x=>x.name===soap.name);
    assert.ok(retailItem);
    const day="2026-11-20";
    initRetailTables(db);
    ensureRetailDay(db,[retailItem],day,()=>0);
    const retail=buyRetailItem(db,2,[retailItem],{shop:"depart1",sku:retailItem.sku,
      requestId:"store_order_sale_02",now:now+1000,day,hasBuilding:()=>true});
    // Current real purchases reserve identities across origins; append order
    // remains independently recorded. Recreate the old namespace only in this
    // controlled historical counterexample, not as a current allocator result.
    const [currentFirst,currentSecond]=heldInventoryRows(db,2,now+60000);
    assert.equal(currentFirst.source_line,player.sourceLine);
    assert.equal(currentSecond.source_line,retail.sourceLine);
    assert.ok(retail.sourceLine>player.sourceLine);
    assert.deepEqual(readLegacyMonoOrder(db,2),[currentFirst.id,currentSecond.id]);
    const purchase=db.prepare("SELECT id,source_line FROM retail_purchases WHERE user_id=2 AND request_id='store_order_sale_02'").get();
    assert.equal(purchase.source_line,retail.sourceLine);
    const historicalRetailLine=1000000+purchase.id;
    assert.ok(historicalRetailLine<player.sourceLine);
    assert.equal(db.prepare("UPDATE legacy_inventory_items SET source_line=? WHERE user_id=2 AND id=? AND source_line=?")
      .run(historicalRetailLine,currentSecond.id,retail.sourceLine).changes,1);
    assert.equal(db.prepare("UPDATE retail_purchases SET source_line=? WHERE id=? AND user_id=2")
      .run(historicalRetailLine,purchase.id).changes,1);
    const [a,b]=heldInventoryRows(db,2,now+60000);
    assert.equal(a.source_line,historicalRetailLine);
    assert.equal(b.source_line,player.sourceLine);
    assert.ok(a.id>b.id,"source line namespaces are not purchase chronology");
    // Actual player-store then retail append, independent of source namespaces.
    assert.deepEqual(readLegacyMonoOrder(db,2),[b.id,a.id]);
    assert.deepEqual(readLegacyMonoOrder(db,3),[]);
    const pick=(at,row=b,rows=heldInventoryRows(db,2,at))=>
      resolvePurchasedDirectSaleCandidate({rows,userId:2,name:row.original_name,
        category:row.category,now:at,itemId:row.id,sourceLine:row.source_line});
    const soft=pick(now+60000);
    assert.equal(soft.status,"sold");
    assert.deepEqual(soft.selected,{itemId:b.id,sourceLine:b.source_line});
    assert.deepEqual(soft.waits,[{itemId:a.id,sourceLine:a.source_line}]);
    assert.equal(pick(now+61000).status,"selection-mismatch");
    assert.equal(pick(now+61000,a).status,"sold");
    assert.equal(pick(now+61000,{...b,id:a.id}).status,"not-found");
    // Supply the opposite explicit order to prove the helper itself does not
    // assert that namespace order or insertion order is the original order.
    assert.equal(pick(now+61000,b,[b,a]).status,"sold");
    const usedAt=now+61001;
    db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(2,?,?,?)")
      .run(a.source_line,a.durability-1,usedAt);
    assert.equal(pick(usedAt).status,"item-cooldown");
    const raw=JSON.parse(a.raw_fields_json);
    db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(2,'legacy',1,?,?,?,?,?,?,?,?)")
      .run(a.category,a.original_name,a.effect,a.durability,a.durability_unit,a.purchased_at,a.last_used_at,JSON.stringify(raw));
    assert.equal(readLegacyMonoOrder(db,2),null,"unproven legacy row must block order authority");
    const blocked=pick(usedAt);
    assert.equal(blocked.status,"blocked-row");
    assert.equal(blocked.selected.sourceLine,1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_inventory_items WHERE user_id=2").get().n,3);
    assert.throws(()=>pick(usedAt,b,[{...a,user_id:3},b]),/本人/);
  }finally{db.close();}
});

test("ordinary player-store day renewal matches original modulo and net cashback f31",()=>{
  const db=fixture();try{
    const book=catalog.find(x=>x.name==="無駄知識を覚える本");
    assert.equal(book.durability,5);
    db.prepare("UPDATE player_shops SET category='書籍' WHERE house_id=1").run();
    seedStock(db,book,5);
    const a=buyPlayerStore(db,2,params("store_day_first_01",{sku:book.sku,quantity:2}));
    const row=getItem(db);
    const at=now+2*86400000;
    const balance=db.prepare("SELECT money FROM characters WHERE user_id=2").get().money;
    const seller=db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank;
    const opts=params("store_day_next_01",{sku:book.sku,quantity:2,now:at});
    const b=buyPlayerStore(db,2,opts);
    assert.equal(b.merged,true);assert.equal(b.sourceLine,a.sourceLine);assert.ok(b.cashback>0);
    const actual=getItem(db);
    assert.equal(actual.id,row.id);assert.equal(actual.durability,23);assert.notEqual(actual.durability,18);
    const expected=JSON.parse(row.raw_fields_json);
    expected[21]="23";expected[30]=String(at/1000);expected[31]=String(Math.floor((b.paid-b.cashback)/23));
    assert.deepEqual(JSON.parse(actual.raw_fields_json),expected);
    assert.equal(listPurchasedDirectSaleProjections(db,2,at+60000)[0].price,Number(expected[31])*23);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=2").get().money,balance-b.paid+b.cashback);
    assert.equal(db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank,seller+b.paid);
    assert.equal(buyPlayerStore(db,2,opts).replayed,true);
    assert.deepEqual(getItem(db),actual);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=2").get().money,balance-b.paid+b.cashback);
    assert.equal(db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank,seller+b.paid);
  }finally{db.close();}
});

test("ordinary player-store day renewal may exceed five resulting sets but then rejects original precheck",()=>{
  const db=fixture();try{
    const book=catalog.find(x=>x.name==="無駄知識を覚える本");
    assert.equal(book.durability,5);
    db.prepare("UPDATE player_shops SET category='書籍' WHERE house_id=1").run();
    seedStock(db,book,10);
    const a=buyPlayerStore(db,2,params("store_day_cap_first",{sku:book.sku,quantity:4}));
    const old=getItem(db);assert.equal(old.durability,20);
    const at=now+86400000;
    const opts=params("store_day_cap_next",{sku:book.sku,quantity:2,now:at});
    const b=buyPlayerStore(db,2,opts);
    const actual=getItem(db);assert.equal(actual.id,old.id);assert.equal(b.sourceLine,a.sourceLine);
    assert.equal(actual.durability,34);assert.ok(b.cashback>0);
    const expected=JSON.parse(old.raw_fields_json);
    expected[21]="34";expected[30]=String(at/1000);expected[31]=String(Math.floor((b.paid-b.cashback)/34));
    assert.deepEqual(JSON.parse(actual.raw_fields_json),expected);
    const assets=()=>db.prepare("SELECT user_id,money,bank FROM characters ORDER BY user_id").all();
    const stock=()=>db.prepare("SELECT * FROM player_shop_stock WHERE house_id=1 AND sku=?").get(book.sku);
    const before=assets(),beforeStock=stock();
    assert.throws(()=>buyPlayerStore(db,2,{...opts,quantity:1,requestId:"store_day_cap_reject"}),/五份/);
    assert.deepEqual(getItem(db),actual);assert.deepEqual(assets(),before);assert.deepEqual(stock(),beforeStock);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM player_shop_sales").get().n,2);
  }finally{db.close();}
});

test("住宅店購入身份保留本人回執與跨來源刪列，店主刪帳後仍不重用曾見身份",()=>{
  const db=fixture();try{
    initRecycleTables(db);
    const firstArgs=params("store_identity_first");
    const first=buyPlayerStore(db,2,firstArgs);
    const firstRow=getItem(db);
    const sellAt=now+RECYCLE_WAIT_MS;
    const sell=(line,requestId,at)=>sellToRecycle(db,2,{sourceLine:line,requestId,now:at,hasBuilding:()=>true});
    sell(first.sourceLine,"store_identity_recycle1",sellAt);
    assert.equal(getItem(db),undefined);
    const assets=()=>db.prepare("SELECT user_id,money,bank FROM characters ORDER BY user_id").all();
    const saved=assets();
    const replay=buyPlayerStore(db,2,firstArgs);
    assert.equal(replay.replayed,true);assert.equal(replay.sourceLine,first.sourceLine);
    assert.deepEqual(assets(),saved);assert.equal(getItem(db),undefined);
    // Historical receipts from before watermark support are controlled fixtures.
    // Both output and credit-card identity belong to the buyer, not the seller.
    const historical=first.sourceLine+1000;
    const history=db.prepare(`INSERT INTO player_shop_sales(buyer_user_id,seller_user_id,house_id,sku,name,
      quantity,paid,payment,card_source_line,source_line,cashback,request_id,created_at)
      VALUES(?,1,1,?,?,1,100,'bank',?,?,0,?,?)`);
    history.run(2,soap.sku,soap.name,historical+1,historical,"store_identity_old",now);
    history.run(3,soap.sku,soap.name,historical+3000,historical+2000,"store_identity_other",now);
    const use=db.prepare("INSERT INTO legacy_item_use_history(user_id,source_line,request_id,original_name,changes_json,used_at) VALUES(?,?,?,?,?,?)");
    use.run(2,historical+2,"store_identity_use",soap.name,"{}",now);
    use.run(3,historical+4000,"store_identity_other_use",soap.name,"{}",now);
    const second=buyPlayerStore(db,2,params("store_identity_second",{now:sellAt}));
    assert.equal(second.sourceLine,historical+3);
    assert.notEqual(getItem(db).id,firstRow.id);
    const nextAt=sellAt+RECYCLE_WAIT_MS;
    sell(second.sourceLine,"store_identity_recycle2",nextAt);
    assert.equal(getItem(db),undefined);
    assert.equal(legacyInventorySeenLine(db,2),second.sourceLine);
    // This fixture's character FK has no cascade; remove that row first.
    // Actual seller FK cascades both sale receipts, not the buyer's watermark.
    db.exec("DELETE FROM characters WHERE user_id=1; DELETE FROM users WHERE id=1;");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM player_shop_sales WHERE buyer_user_id=2").get().n,0);
    assert.equal(legacyInventorySeenLine(db,2),second.sourceLine);
    db.exec(`INSERT INTO houses(id,owner_user_id,town_id,row_num,column_num,name,image,
      interior_rank,purchase_price,original_plot,created_at)
      VALUES(1,3,3,0,0,'新店','house/kamakura.gif',3,6500000,'空地',1)`);
    setRoomSlots(db,3,1,[{type:"1",title:"對外商店",url:""}],nextAt);
    db.prepare("INSERT INTO player_shops(house_id,owner_user_id,category,title,created_at) VALUES(1,3,'美容','新店',?)").run(nextAt);
    seedStock(db,soap,12);
    const before=assets(),stock=()=>db.prepare("SELECT * FROM player_shop_stock WHERE house_id=1 AND sku=?").get(soap.sku);
    const oldStock=stock(),ledger=db.prepare("SELECT COUNT(*) n FROM bank_ledger").get().n;
    const thirdArgs=params("store_identity_third",{now:nextAt});
    db.exec("CREATE TRIGGER reject_store_identity BEFORE INSERT ON player_shop_sales BEGIN SELECT RAISE(ABORT,'identity blocked'); END;");
    assert.throws(()=>buyPlayerStore(db,2,thirdArgs),/identity blocked/);
    assert.deepEqual(assets(),before);assert.deepEqual(stock(),oldStock);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM bank_ledger").get().n,ledger);
    assert.equal(getItem(db),undefined);assert.equal(legacyInventorySeenLine(db,2),second.sourceLine);
    db.exec("DROP TRIGGER reject_store_identity");
    const third=buyPlayerStore(db,2,thirdArgs);
    assert.equal(third.sourceLine,second.sourceLine+1);
    assert.equal(legacyInventorySeenLine(db,2),third.sourceLine);
    assert.equal(getItem(db).source_line,third.sourceLine);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{db.close();}
});

test("住宅商店購買禮品同樣受本人有效券帳一格限制",()=>{
 const db=fixture();try{
  initCharacterEvents(db);
  const gift=catalog.find(x=>x.category==="ギフト"&&x.basePrice>0&&x.basePrice<10000);assert.ok(gift);
  seedStock(db,gift,12);
  db.prepare("UPDATE characters SET money=10000000 WHERE user_id=2").run();
  db.prepare("INSERT INTO character_coupons VALUES(2,3)").run();
  for(let i=0;i<9;i++)buyPlayerStore(db,2,params("coupon_slot_player_"+i,{sku:gift.sku}));
  assert.equal(inventorySlotUsage(db,2,now).purchasedGift.used,10);
  const last=params("coupon_slot_player_full",{sku:gift.sku});
  assert.throws(()=>buyPlayerStore(db,2,last),/10 格/);
  db.prepare("UPDATE character_coupons SET quantity=0 WHERE user_id=2").run();
  assert.equal(inventorySlotUsage(db,2,now).purchasedGift.used,9);
  buyPlayerStore(db,2,last);
  assert.equal(inventorySlotUsage(db,2,now).purchasedGift.used,10);
 }finally{db.close();}
});
