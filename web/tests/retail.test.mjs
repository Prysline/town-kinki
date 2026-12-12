import {initCharacterEvents} from "../src/events.mjs";
import {inventorySlotUsage} from "../src/inventory-life.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {legacyInventorySeenLine} from "../src/legacy-inventory-identity.mjs";
import {readLegacyMonoOrder,persistLegacyMonoItemViewWriteback,persistLegacyMonoSortOnly} from "../src/legacy-mono-order.mjs";
import {parseLegacyVendingCatalog,initVendingTables,ensureVendingRotation} from "../src/vending.mjs";
import {DatabaseSync} from "node:sqlite";
import {decodeLegacyText} from "../src/engine.mjs";
import {initLegacyItemUseTables,listLegacyItemActions} from "../src/legacy-item-use.mjs";
import {initBankTables,settleBankInterest} from "../src/banking.mjs";
import {initInventoryDirectSaleTables,sellOrdinaryInventoryCandidate,sellOrdinaryInventoryFormCandidate} from "../src/inventory-direct-sale-transaction.mjs";
import {MEAL_COOLDOWN_MS} from "../src/dining.mjs";
import {initGiftTables,convertToGift,sendGift} from "../src/gift-shop.mjs";
import {initCraftingTables,parseOriginalCrafting,craftItem} from "../src/crafting.mjs";
import {initTownMapTable,storeTownMap} from "../src/town-storage.mjs";
import {heldInventoryRows} from "../src/inventory-life.mjs";
import {projectPurchasedDirectSale} from "../src/inventory-direct-sale-retail.mjs";
import {parseLegacyInsurance,inventoryOverview,hasActiveHealthInsurance,buyHealthInsurance,DAY_MS} from "../src/inventory.mjs";
import {parseLegacyRetailCatalog,retailItemDetails,initRetailTables,ensureRetailDay,listRetailStock,buyRetailItem,listRetailPurchases} from "../src/retail.mjs";
const original=decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url)));
const script=decodeLegacyText(readFileSync(new URL("../../command.pl",import.meta.url)));
const catalog=parseLegacyRetailCatalog(original);
function fixture(filename=":memory:"){
  const db=new DatabaseSync(filename);
  db.exec([
    "PRAGMA foreign_keys=ON;",
    "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    "CREATE TABLE characters (user_id INTEGER PRIMARY KEY REFERENCES users(id),money INTEGER NOT NULL,bank INTEGER NOT NULL,town_id INTEGER NOT NULL);",
    "INSERT INTO users(id) VALUES(1),(2);",
    "INSERT INTO characters(user_id,money,bank,town_id) VALUES(1,9999999,9999999,0),(2,9999999,9999999,0);"
  ].join(" "));
  initBankTables(db);initLegacyItemUseTables(db);initRetailTables(db);
  return db;
}
const now=1760000000000,day="2026-10-09";
const randomIndex=()=>0;
const options=(shop,sku,requestId)=>({shop,sku,requestId,now,day,hasBuilding:()=>true});
test("原版兩間百貨同日上架，單價三倍，最多各 110 件，並非食堂商品",()=>{
  assert.match(script,/sub depart_gamen\s*\{/);
  assert.match(script,/sub buy_syouhin\s*\{/);
  assert.match(script,/\$syo_nedan \*= 3/);
  assert.ok(catalog.length>=110);
  for(const item of catalog){
    assert.equal(item.unitPrice,item.basePrice*3);
    assert.equal(item.rawFields.length,33);
    assert.notEqual(item.category,"食");
  }
  const db=fixture();try{
    assert.equal(ensureRetailDay(db,catalog,day,randomIndex),true);
    assert.equal(ensureRetailDay(db,catalog,day,randomIndex),false);
    const stock=listRetailStock(db,catalog,["depart1","depart2"]);
    assert.equal(stock.filter(x=>x.shop==="depart1").length,110);
    assert.equal(stock.filter(x=>x.shop==="depart2").length,110);
    assert.ok(stock.every(x=>x.stock>=1));
    assert.equal(listRetailStock(db,catalog,[]).length,0);
  }finally{db.close();}
});
test("百貨原版商品效果沒有遺失：能力、特殊欄位、能量與備註對照 33 欄",()=>{
  const paper=catalog.find(x=>x.name==="油取り紙");
  assert.ok(paper);
  const details=retailItemDetails(paper);
  assert.equal(details.effects.looks,2);
  assert.equal(details.effectCode,"無");
  assert.equal(details.intervalMinutes,10);
  assert.equal(details.usage,"supported");
  assert.equal(details.comment,"");
  const milk=catalog.find(x=>x.name==="元気ミルク");
  assert.ok(milk);
  const drinking=retailItemDetails(milk);
  assert.equal(drinking.bodyCost,-500);
  assert.equal(drinking.calories,300);
  assert.match(drinking.comment,/身体消費が回復/);
  assert.equal(drinking.usage,"supported");
  const insurance=retailItemDetails(catalog.find(x=>x.name==="健康保険"));
  assert.equal(insurance.usage,"automatic");
  const card=retailItemDetails(catalog.find(x=>x.name==="クレジットカード"));
  assert.equal(card.usage,"payment");
  assert.match(card.comment,/銀行/);
  const db=fixture();try{
    ensureRetailDay(db,[paper],day,randomIndex);
    const stock=listRetailStock(db,[paper],["depart1"]);
    assert.equal(stock[0].details.effects.looks,2);
    assert.equal(stock[0].details.intervalMinutes,10);
    assert.equal(stock[0].price,paper.unitPrice);
  }finally{db.close();}
});
test("原版「無」不等於沒有使用效果；未支援的特殊代碼不能顯示成已實作",()=>{
  const examples=catalog.filter(x=>x.effect==="無"&&
    retailItemDetails(x).effects.looks!==undefined);
  assert.ok(examples.length>0);
  const unsupported=catalog.find(x=>x.name==="ランドマスター");
  assert.ok(unsupported);
  assert.equal(unsupported.effect,"万能,");
  assert.equal(retailItemDetails(unsupported).usage,"unsupported");
  assert.equal(retailItemDetails(unsupported).effectCode,"万能,");
});

test("新增可實際使用的原版甜點、ステータス 道具、分類複合效果及日制書籍，在百貨顯示已支援",()=>{
  const samples=[
    ["元気パフェ","supported"],
    ["爽快パフェ","supported"],
    ["バイオハザード（wiiバージョン","supported"],
    ["キングダムハーツ2ファイナルミックス＋","supported"],
    ["阪神タイガースの公式チケット","supported"],
    ["どすこいスーパーちゃんこ","supported"],
    ["どすこいスーパーつまみ食い","supported"],
    ["こちら葛飾区亀有公園前派出所　全巻","supported"]
  ];
  for(const [name,usage] of samples){
    const item=catalog.find(x=>x.name===name);
    assert.ok(item,"原版商品不存在："+name);
    assert.equal(retailItemDetails(item).usage,usage,name);
  }
  // 断食セット 的原版價為 0，百貨的安全目錄不能上架；使用效果另由舊檔道具測試。
  assert.equal(catalog.some(x=>x.name==="断食セット"),false);
  for(const [name,usage] of [
    ["無駄知識を覚える本","supported"],
    ["健康保険","automatic"],["クレジットカード","payment"],
    ["ガチャピン","supported"],["防犯カメラ","unsupported"]
  ]){
    const item=catalog.find(x=>x.name===name);
    assert.ok(item,"原版商品不存在："+name);
    assert.equal(retailItemDetails(item).usage,usage,name);
  }
});
test("本人現金購物、共用扣庫存與 33 欄持有物同筆儲存；重送不能扣第二次",()=>{
  const db=fixture();try{
    ensureRetailDay(db,catalog,day,randomIndex);
    const first=listRetailStock(db,catalog,["depart1"]).find(x=>x.price<=100000);
    const before=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    const requestId="shop_dept_000001";
    const receipt=buyRetailItem(db,1,catalog,options("depart1",first.sku,requestId));
    assert.equal(receipt.paid,first.price);
    assert.equal(receipt.replayed,false);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,before-first.price);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=2").get().money,9999999);
    const purchased=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 AND source_line=?").get(receipt.sourceLine);
    assert.equal(purchased.original_name,first.name);
    assert.equal(JSON.parse(purchased.raw_fields_json).length,33);
    assert.equal(listRetailStock(db,catalog,["depart1"]).find(x=>x.sku===first.sku).stock,first.stock-1);
    const replay=buyRetailItem(db,1,catalog,options("depart1",first.sku,requestId));
    assert.equal(replay.replayed,true);
    assert.equal(replay.sourceLine,receipt.sourceLine);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,before-first.price);
    assert.equal(listRetailPurchases(db,1)[0].name,first.name);
    assert.equal(listRetailPurchases(db,2).length,0);
    assert.throws(()=>buyRetailItem(db,1,catalog,options("depart2",first.sku,requestId)),/不同商品/);
  }finally{db.close();}
});
test("沒有實體百貨、商品未上架、現金不足、無效序號均拒絕且不改動資產",()=>{
  const db=fixture();try{
    ensureRetailDay(db,catalog,day,randomIndex);
    const listed=listRetailStock(db,catalog,["depart1"]);
    const shop=listed[0];
    const before=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    assert.throws(()=>buyRetailItem(db,1,catalog,{...options("depart1",shop.sku,"shop_no_building"),hasBuilding:()=>false}),/沒有這間百貨店/);
    const unlisted=catalog.find(x=>!listed.some(s=>s.sku===x.sku));
    assert.ok(unlisted);
    assert.throws(()=>buyRetailItem(db,1,catalog,options("depart1",unlisted.sku,"shop_unlisted_1")),/未上架/);
    db.prepare("UPDATE characters SET money=0 WHERE user_id=1").run();
    assert.throws(()=>buyRetailItem(db,1,catalog,options("depart1",shop.sku,"shop_no_money_1")),/現金不足/);
    assert.throws(()=>buyRetailItem(db,1,catalog,options("depart1","legacy-9999999","shop_bad_sku_1")),/找不到/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM retail_purchases").get().n,0);
    assert.equal(listRetailStock(db,catalog,["depart1"]).find(x=>x.sku===shop.sku).stock,shop.stock);
    assert.equal(before,9999999);
  }finally{db.close();}
});
test("不同一般商品不得越過 25 格容量，跨日刷新，但原版匯入物品不可被改寫",()=>{
  const db=fixture();try{
    ensureRetailDay(db,catalog,day,randomIndex);
    const selected=listRetailStock(db,catalog,["depart1"]).filter(x=>x.price<=100000&&
      !catalog.find(c=>c.sku===x.sku).effect.includes("ギフト")&&x.category!=="ギフト");
    const distinct=[...new Map(selected.map(x=>[x.name,x])).values()].slice(0,26);
    assert.equal(distinct.length,26);
    // 多種真實上架商品各買一件，確定容量按實際個人物品格而非單一 SKU 計。
    for(let i=0;i<25;i++)buyRetailItem(db,1,catalog,options("depart1",distinct[i].sku,"shop_slot_"+String(i).padStart(7,"0")));
    assert.throws(()=>buyRetailItem(db,1,catalog,options("depart1",distinct[25].sku,"shop_slot_overfull")),/25 格/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM legacy_inventory_items WHERE user_id=1").get().n,25);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM retail_purchases WHERE user_id=1").get().n,25);
    assert.equal(ensureRetailDay(db,catalog,"2026-10-10",randomIndex),true);
    assert.equal(db.prepare("SELECT day FROM retail_day").get().day,"2026-10-10");
  }finally{db.close();}
});


test("百貨可一次購買 1～5 件並與本人 Web 同品合併耐久；保留使用紀錄及購物防重",()=>{
  const db=fixture();try{
    ensureRetailDay(db,catalog,day,randomIndex);
    const shop=listRetailStock(db,catalog,["depart1"])
      .find(x=>x.stock>=4&&x.price*4<=9999999&&
        x.unit==="回"&&x.category!=="ギフト"&&
        !catalog.find(c=>c.sku===x.sku).effect.includes("ギフト"));
    assert.ok(shop);
    const before=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    const first=buyRetailItem(db,1,catalog,{...options("depart1",shop.sku,"retail_multi_1"),quantity:2});
    assert.equal(first.quantity,2);
    assert.equal(first.paid,shop.price*2);
    assert.equal(first.merged,false);
    const original=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 AND source_line=?")
      .get(first.sourceLine);
    assert.equal(original.durability,shop.durability*2);
    db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(?,?,?,?)")
      .run(1,first.sourceLine,original.durability-1,now-1000);
    const second=buyRetailItem(db,1,catalog,{...options("depart1",shop.sku,"retail_multi_2"),quantity:2});
    assert.equal(second.sourceLine,first.sourceLine);
    assert.equal(second.merged,true);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM legacy_inventory_items WHERE user_id=1").get().n,1);
    const merged=db.prepare("SELECT durability,raw_fields_json FROM legacy_inventory_items WHERE user_id=1").get();
    assert.equal(merged.durability,shop.durability*4-1);
    assert.equal(JSON.parse(merged.raw_fields_json)[21],String(merged.durability));
    assert.equal(db.prepare("SELECT remaining FROM legacy_item_usage WHERE user_id=1").get().remaining,merged.durability);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,before-shop.price*4);
    assert.equal(listRetailStock(db,catalog,["depart1"]).find(x=>x.sku===shop.sku).stock,shop.stock-4);
    assert.equal(buyRetailItem(db,1,catalog,{...options("depart1",shop.sku,"retail_multi_2"),quantity:2}).replayed,true);
    assert.throws(()=>buyRetailItem(db,1,catalog,{
      ...options("depart1",shop.sku,"retail_multi_2"),quantity:1
    }),/不同商品、數量/);
    assert.equal(listRetailPurchases(db,1)[0].quantity,2);
    assert.equal(listRetailPurchases(db,1)[0].merged,true);
  }finally{db.close();}
});

test("多件購物的數量、現金、庫存與同品上限均在交易中檢查並回滾",()=>{
  const db=fixture();try{
    ensureRetailDay(db,catalog,day,randomIndex);
    const shop=listRetailStock(db,catalog,["depart1"])
      .find(x=>x.stock>=5&&x.price*5<=9999999&&x.category!=="ギフト"&&
        !catalog.find(c=>c.sku===x.sku).effect.includes("ギフト"));
    assert.ok(shop);
    const before=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    assert.throws(()=>buyRetailItem(db,1,catalog,{
      ...options("depart1",shop.sku,"retail_invalid_6"),quantity:6
    }),/1～5/);
    const first=buyRetailItem(db,1,catalog,{
      ...options("depart1",shop.sku,"retail_limit_5"),quantity:5
    });
    const after=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    assert.equal(after,before-shop.price*5);
    assert.throws(()=>buyRetailItem(db,1,catalog,{
      ...options("depart1",shop.sku,"retail_limit_more"),quantity:1
    }),/5 件持有上限/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM retail_purchases").get().n,1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM legacy_inventory_items").get().n,1);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,after);
    assert.equal(listRetailStock(db,catalog,["depart1"]).find(x=>x.sku===shop.sku).stock,shop.stock-5);
    assert.ok(first.sourceLine>0);
  }finally{db.close();}
});

test("原版信用卡有效時可從普通銀行結帳並登帳；過期、他人卡片、餘額不足拒絕",()=>{
  const db=fixture();try{
    const credit=catalog.find(x=>x.effect==="クレジット"&&x.durabilityUnit==="日");
    assert.ok(credit,"原版目錄應存在可驗證的信用卡");
    const fields=[...credit.rawFields];
    fields[30]=String(Math.floor(now/1000)-60);
    const src=712398;
    db.prepare([
      "INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,",
      "effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json)",
      "VALUES(?,?,?,?,?,?,?,?,?,?,?)"
    ].join(" ")).run(1,"legacy_test",src,fields[0],fields[1],fields[9],
      credit.durability,"日",Number(fields[30]),0,JSON.stringify(fields));
    ensureRetailDay(db,catalog,day,randomIndex);
    const shop=listRetailStock(db,catalog,["depart1"])
      .find(x=>x.price<9999999&&x.stock>=1);
    const cash=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    const bank=db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank;
    const receipt=buyRetailItem(db,1,catalog,{
      ...options("depart1",shop.sku,"retail_credit_ok"),
      payment:"bank",cardSourceLine:src
    });
    assert.equal(receipt.payment,"bank");
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,cash);
    assert.equal(db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank,bank-shop.price);
    const ledger=db.prepare("SELECT debit,credit,balance FROM bank_ledger WHERE user_id=1").get();
    assert.deepEqual({...ledger},{debit:shop.price,credit:0,balance:bank-shop.price});
    assert.throws(()=>buyRetailItem(db,2,catalog,{
      ...options("depart1",shop.sku,"retail_credit_other"),
      payment:"bank",cardSourceLine:src
    }),/屬於本人的/);
    db.prepare("UPDATE characters SET bank=0 WHERE user_id=1").run();
    assert.throws(()=>buyRetailItem(db,1,catalog,{
      ...options("depart1",shop.sku,"retail_credit_no_funds"),
      payment:"bank",cardSourceLine:src
    }),/銀行存款不足/);
    const count=db.prepare("SELECT COUNT(*) AS n FROM retail_purchases").get().n;
    assert.equal(count,1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bank_ledger").get().n,1);
  }finally{db.close();}
});

test("購買禮品採獨立 10 格上限，普通持有物不能擠佔禮品購買格",()=>{
  const db=fixture();try{
    const gift=catalog.find(x=>x.category==="ギフト"&&x.basePrice<10000);
    assert.ok(gift);
    ensureRetailDay(db,[gift],day,randomIndex);
    db.prepare("UPDATE retail_stock SET remaining=100 WHERE shop='depart1'").run();
    for(let i=0;i<10;i++){
      const r=buyRetailItem(db,1,[gift],{
        ...options("depart1",gift.sku,"retail_gift_"+String(i).padStart(6,"0")),
        quantity:1
      });
      assert.equal(r.merged,false);
    }
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM legacy_inventory_items WHERE user_id=1 AND category='ギフト'").get().n,10);
    assert.throws(()=>buyRetailItem(db,1,[gift],options("depart1",gift.sku,"retail_gift_full")),/10 格/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM retail_purchases").get().n,10);
  }finally{db.close();}
});

test("舊有購物紀錄升級補上數量及付款方式，不丟失既有訂單",()=>{
  const db=fixture();try{
    db.prepare([
      "INSERT INTO retail_purchases(user_id,shop,sku,name,paid,source_line,request_id,created_at)",
      "VALUES(1,'depart1','old-sku','舊單件商品',100,1000001,'retail_old_purchase',?)"
    ].join(" ")).run(now);
    initRetailTables(db);
    const row=db.prepare("SELECT quantity,payment,merged FROM retail_purchases WHERE request_id='retail_old_purchase'").get();
    assert.deepEqual({...row},{quantity:1,payment:"cash",merged:0});
  }finally{db.close();}
});


test("百貨真正買到的原版健康保険立即讓醫院辨識；直購續保統一期限與五份上限",()=>{
  const db=fixture();try{
    const product=catalog.find(x=>x.name==="健康保険"&&
      x.category==="日用品"&&x.effect==="無"&&x.durabilityUnit==="日");
    assert.ok(product);
    const insurance=parseLegacyInsurance(original);
    ensureRetailDay(db,[product],day,randomIndex);
    assert.equal(hasActiveHealthInsurance(db,1,insurance,now),false);
    const first=buyRetailItem(db,1,[product],{
      ...options("depart1",product.sku,"retail_insurance_1"),quantity:2
    });
    assert.equal(first.paid,product.unitPrice*2);
    assert.equal(hasActiveHealthInsurance(db,1,insurance,now),true);
    assert.equal(inventoryOverview(db,1,insurance,now).remainingDays,60);
    assert.equal(db.prepare("SELECT active_until FROM inventory_items WHERE user_id=1").get().active_until,
      now+60*DAY_MS);
    const direct=buyHealthInsurance(db,1,insurance,3,"retail_insurance_direct",now);
    assert.equal(direct.activeUntil,now+150*DAY_MS);
    assert.equal(inventoryOverview(db,1,insurance,now).remainingDays,150);
    const cash=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    const stock=listRetailStock(db,[product],["depart1"])[0].stock;
    assert.throws(()=>buyRetailItem(db,1,[product],{
      ...options("depart1",product.sku,"retail_insurance_over"),quantity:1
    }),/5 份/);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,cash);
    assert.equal(listRetailStock(db,[product],["depart1"])[0].stock,stock);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM retail_purchases").get().n,1);
  }finally{db.close();}
});

test("原版ランダム品的百貨預覽不誤寫每項固定 +10，商品仍依原價三倍販售",()=>{
  const original=catalog.find(x=>x.category==="薬"&&x.name==="ランダム品");
  assert.ok(original);
  assert.equal(original.originalLine,113);
  assert.equal(original.basePrice,2000000);
  assert.equal(original.unitPrice,6000000);
  const detail=retailItemDetails(original);
  assert.equal(detail.usage,"supported");
  assert.equal(detail.randomizedEffects,true);
  assert.equal(Object.keys(detail.effects).length,17);
  assert.ok(Object.values(detail.effects).every(value=>value===10));
  const ordinary=retailItemDetails(catalog.find(x=>x.name==="油取り紙"));
  assert.equal(ordinary.randomizedEffects,false);
});

test("原版兩款空値万能商品的可觀察效果可用；移動說明不被視為已完成",()=>{
  const water=catalog.find(x=>x.name==="琵琶湖の水");
  const book=catalog.find(x=>x.name==="無駄知識を覚える本");
  const vehicle=catalog.find(x=>x.name==="ランドマスター");
  const alcohol=catalog.find(x=>x.name==="ぼったくり");
  assert.ok(water&&book&&vehicle&&alcohol);
  assert.equal(retailItemDetails(water).usage,"supported");
  assert.equal(retailItemDetails(water).calories,-100);
  assert.equal(retailItemDetails(water).effects.looks,10);
  assert.equal(retailItemDetails(water).effects.tairyoku,10);
  assert.equal(retailItemDetails(water).effects.kenkou,10);
  assert.equal(retailItemDetails(book).usage,"supported");
  assert.equal(retailItemDetails(book).effects.kokugo,3);
  assert.equal(retailItemDetails(book).effects.love,5);
  assert.equal(retailItemDetails(book).bodyCost,1);
  assert.equal(retailItemDetails(book).brainCost,10);
  assert.equal(retailItemDetails(vehicle).usage,"unsupported");
  assert.equal(retailItemDetails(alcohol).calories,-300);
  assert.equal(retailItemDetails(alcohol).usage,"supported");
});

test("百貨與自販機新身份：跨來源已刪列、本人歷史、原位續購、回滾、重開及重送",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-retail-identity-")),filename=join(dir,"retail.sqlite");
  let db;
  try{
    db=fixture(filename);initVendingTables(db);
    const paper=catalog.find(x=>x.name==="油取り紙");
    assert.ok(paper&&paper.durabilityUnit==="回");
    const vendingCatalog=parseLegacyVendingCatalog(decodeLegacyText(readFileSync(new URL("../../dat_dir/jihanki.cgi",import.meta.url))));
    const drink=vendingCatalog.find(x=>x.name!==paper.name&&!x.effect.includes("ギフト")&&x.category!=="ギフト"&&x.unitPrice<=100000&&x.durabilityUnit==="回");
    assert.ok(drink);
    ensureRetailDay(db,[paper],day,randomIndex);
    ensureVendingRotation(db,[drink],now,"Asia/Taipei",randomIndex);
    // Controlled stock and past removed cross-origin rows, not public cleanup.
    db.prepare("UPDATE retail_stock SET remaining=10").run();
    db.prepare("UPDATE vending_stock SET remaining=10").run();
    const insert=db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,'__web_store__',?,?,?,?,?,?,?,?,?)");
    const remove=db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND source_line=?");
    function reserveRemoved(userId,line){
      const fields=[...paper.rawFields];fields[30]=String(Math.floor(now/1000));fields[31]="1";
      insert.run(userId,line,fields[0],fields[1],fields[9],paper.durability,"回",Number(fields[30]),0,JSON.stringify(fields));
      assert.equal(remove.run(userId,line).changes,1);
      assert.equal(legacyInventorySeenLine(db,userId),line);
    }
    reserveRemoved(1,10000000);reserveRemoved(2,20000000);
    const history=db.prepare("INSERT INTO legacy_item_use_history(user_id,source_line,request_id,original_name,changes_json,used_at) VALUES(?,?,?,?,?,?)");
    history.run(1,11000000,"retail_cross_old_use","fixture","{}",now);
    const oldReceipt=db.prepare("INSERT INTO retail_purchases(user_id,shop,sku,name,paid,source_line,request_id,created_at,payment,card_source_line) VALUES(1,'depart1','historical','fixture',1,?,'retail_cross_old',?,'bank',?)");
    oldReceipt.run(12000000,now,13000000);
    const tables=["characters","legacy_inventory_items","legacy_inventory_identity","legacy_mono_order","legacy_item_usage","legacy_item_use_history","retail_purchases","retail_day","retail_stock","vending_rotation","vending_stock","sqlite_sequence"];
    const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const firstOpts=options("depart1",paper.sku,"retail_cross_first");
    const fault=()=>db.exec("CREATE TRIGGER reject_retail_identity BEFORE UPDATE OF source_line ON retail_purchases BEGIN SELECT RAISE(ABORT,'retail identity fault'); END");
    const clear=()=>db.exec("DROP TRIGGER reject_retail_identity");
    let before=snapshot();fault();
    assert.throws(()=>buyRetailItem(db,1,[paper],firstOpts),/retail identity fault/);
    assert.deepEqual(snapshot(),before);clear();
    const first=buyRetailItem(db,1,[paper],firstOpts);
    assert.equal(first.sourceLine,13000001);
    assert.equal(first.paid,paper.unitPrice);
    const originalRow=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1").get();
    const firstReceipt=db.prepare("SELECT id,source_line FROM retail_purchases WHERE user_id=1 AND request_id=?").get(firstOpts.requestId);
    assert.equal(firstReceipt.source_line,first.sourceLine);
    assert.notEqual(firstReceipt.id+1000000,first.sourceLine);
    assert.deepEqual(readLegacyMonoOrder(db,1),[originalRow.id]);
    assert.equal(listRetailPurchases(db,1).find(r=>r.sourceLine===12000000).remaining,null);
    db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(?,?,?,?)").run(1,first.sourceLine,paper.durability,now-1000);
    const renewalOpts=options("depart1",paper.sku,"retail_cross_renew");
    const renewal=buyRetailItem(db,1,[paper],renewalOpts);
    assert.equal(renewal.merged,true);assert.equal(renewal.sourceLine,first.sourceLine);
    const renewed=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1").get();
    assert.equal(renewed.id,originalRow.id);
    assert.equal(renewed.durability,paper.durability*2);
    assert.equal(db.prepare("SELECT last_used_at_ms FROM legacy_item_usage WHERE user_id=1").get().last_used_at_ms,now-1000);
    assert.deepEqual(readLegacyMonoOrder(db,1),[originalRow.id]);
    const vendingOpts=options("vending",drink.sku,"retail_cross_vending");
    before=snapshot();fault();
    assert.throws(()=>buyRetailItem(db,1,[drink],vendingOpts),/retail identity fault/);
    assert.deepEqual(snapshot(),before);clear();
    const vending=buyRetailItem(db,1,[drink],vendingOpts);
    assert.equal(vending.sourceLine,first.sourceLine+1);
    assert.equal(vending.paid,drink.unitPrice);
    const vendingRow=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 AND source_line=?").get(vending.sourceLine);
    assert.deepEqual(readLegacyMonoOrder(db,1),[originalRow.id,vendingRow.id]);
    assert.equal(JSON.parse(vendingRow.raw_fields_json)[31],String(Math.trunc(drink.unitPrice/drink.durability)));
    const otherOpts=options("vending",drink.sku,"retail_cross_other");
    const other=buyRetailItem(db,2,[drink],otherOpts);
    assert.equal(other.sourceLine,20000001);
    assert.equal(listRetailPurchases(db,2).length,1);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,9999999-2*paper.unitPrice-drink.unitPrice);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=2").get().money,9999999-drink.unitPrice);
    assert.equal(db.prepare("SELECT remaining FROM retail_stock WHERE shop='depart1'").get().remaining,8);
    assert.equal(db.prepare("SELECT remaining FROM vending_stock").get().remaining,8);
    const committed=snapshot();
    db.close();db=undefined;
    db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    for(const [uid,goods,args,receipt] of [[1,[paper],firstOpts,first],[1,[paper],renewalOpts,renewal],[1,[drink],vendingOpts,vending],[2,[drink],otherOpts,other]]){
      assert.deepEqual(buyRetailItem(db,uid,goods,args),{...receipt,replayed:true});
    }
    assert.deepEqual(snapshot(),committed);
    assert.throws(()=>buyRetailItem(db,1,[paper],{...firstOpts,quantity:2}),/不同商品、數量/);
    assert.deepEqual(snapshot(),committed);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});

test("原版物理清掃候選：真百貨購買、日制到期、回制冷卻邊界、回滾與舊回執",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-retail-cleanup-")),filename=join(dir,"retail.sqlite");
  let db;
  try{
    db=fixture(filename);
    const paper=catalog.find(x=>x.name==="油取り紙"),book=catalog.find(x=>x.name==="無駄知識を覚える本");
    assert.ok(paper&&paper.durabilityUnit==="回"&&book&&book.durabilityUnit==="日");
    const goods=[paper,book];
    ensureRetailDay(db,goods,day,randomIndex);
    db.prepare("UPDATE retail_stock SET remaining=10").run();
    const args=options("depart1",paper.sku,"retail_cleanup_paper");
    const bookArgs=options("depart1",book.sku,"retail_cleanup_book");
    const a=buyRetailItem(db,1,goods,args),b=buyRetailItem(db,1,goods,bookArgs);
    const other=buyRetailItem(db,2,goods,{...args,requestId:"retail_cleanup_other"});
    const row=(uid,line)=>db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? AND source_line=?").get(uid,line);
    const ar=row(1,a.sourceLine),br=row(1,b.sourceLine),otherRow=row(2,other.sourceLine);
    const at=now+book.durability*86400000;
    const interval=Number(paper.rawFields[23])*60000;
    assert.ok(interval>0);
    // Controlled exhausted-usage overlay and original cooldown equality.
    db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(1,?,0,?)").run(a.sourceLine,at-interval);
    db.prepare("INSERT INTO legacy_item_use_history(user_id,source_line,request_id,original_name,changes_json,used_at) VALUES(1,?,'retail_cleanup_use',?,'{}',?)").run(a.sourceLine,paper.name,at-interval);
    const tables=["characters","legacy_inventory_items","legacy_mono_order","legacy_inventory_identity","legacy_item_usage","legacy_item_use_history","retail_purchases","retail_stock"];
    const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const before=snapshot(),seen=legacyInventorySeenLine(db,1);
    assert.equal(persistLegacyMonoSortOnly(db,1,at),null);
    assert.deepEqual(snapshot(),before);
    db.exec("BEGIN IMMEDIATE");
    assert.deepEqual(persistLegacyMonoItemViewWriteback(db,1,at),{kept:[ar.id],removed:[br.id]});
    assert.equal(row(1,b.sourceLine),undefined);
    assert.ok(row(1,a.sourceLine));
    db.exec("ROLLBACK");
    assert.deepEqual(snapshot(),before);
    db.exec("CREATE TRIGGER reject_cleanup BEFORE DELETE ON legacy_inventory_items WHEN OLD.id="+br.id+" BEGIN SELECT RAISE(ABORT,'cleanup fault'); END");
    assert.throws(()=>persistLegacyMonoItemViewWriteback(db,1,at+1000),/cleanup fault/);
    assert.deepEqual(snapshot(),before);
    db.exec("DROP TRIGGER reject_cleanup");
    // Original second-resolution strict '<': the last fractional second is
    // still retained; cleanup does not adopt a more aggressive clock.
    assert.deepEqual(persistLegacyMonoItemViewWriteback(db,1,at+999),{kept:[ar.id],removed:[br.id]});
    assert.equal(row(1,b.sourceLine),undefined);
    assert.ok(row(1,a.sourceLine));
    assert.deepEqual(persistLegacyMonoItemViewWriteback(db,1,at+1000),{kept:[],removed:[ar.id]});
    assert.deepEqual(readLegacyMonoOrder(db,1),[]);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_item_usage WHERE user_id=1").get().n,0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_item_use_history WHERE user_id=1").get().n,1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM retail_purchases WHERE user_id=1").get().n,2);
    assert.equal(legacyInventorySeenLine(db,1),seen);
    assert.deepEqual(row(2,other.sourceLine),otherRow);
    assert.deepEqual(snapshot().characters,before.characters);
    assert.deepEqual(snapshot().retail_stock,before.retail_stock);
    const committed=snapshot();
    db.close();db=undefined;db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    assert.deepEqual(buyRetailItem(db,1,goods,args),{...a,replayed:true});
    assert.deepEqual(buyRetailItem(db,1,goods,bookArgs),{...b,replayed:true});
    assert.deepEqual(snapshot(),committed);
    assert.deepEqual(persistLegacyMonoItemViewWriteback(db,1,at+1000),{kept:[],removed:[]});
    const next=buyRetailItem(db,1,goods,{...args,requestId:"retail_cleanup_new",now:at+1000});
    assert.ok(next.sourceLine>seen);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    // Unknown owner row must not be silently omitted to make order complete.
    const raw=JSON.parse(otherRow.raw_fields_json);
    db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(2,'legacy',999,?,?,?,?,?,?,?,?)")
      .run(raw[0],raw[1],raw[9],Number(raw[21]),raw[22],Number(raw[30]),0,JSON.stringify(raw));
    const blocked=snapshot();
    assert.equal(persistLegacyMonoItemViewWriteback(db,2,at+1000),null);
    assert.deepEqual(snapshot(),blocked);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});

test("普通出售交易候選：真百貨持有物、本人行序、週一舊稅基、故障原子回滾及重送",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-direct-sale-")),filename=join(dir,"sale.sqlite");
  let db;
  try{
    db=fixture(filename);initInventoryDirectSaleTables(db);
    const paper=catalog.find(x=>x.name==="油取り紙");
    assert.ok(paper);
    const goods=[paper],saleDay="2026-12-07",previousDay="2026-12-06";
    const sellNow=Date.parse("2026-12-06T16:00:00Z");
    const buyArgs={...options("depart1",paper.sku,"direct_sale_buy"),now:sellNow-120000,day:previousDay};
    ensureRetailDay(db,goods,previousDay,randomIndex);
    db.prepare("UPDATE retail_stock SET remaining=10").run();
    const purchase=buyRetailItem(db,1,goods,buyArgs);
    const other=buyRetailItem(db,2,goods,{...buyArgs,requestId:"direct_sale_other"});
    const held=(uid,line)=>db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? AND source_line=?").get(uid,line);
    const row=held(1,purchase.sourceLine),otherRow=held(2,other.sourceLine);
    const raw=JSON.parse(row.raw_fields_json),amount=Number(raw[31])*row.durability;
    assert.ok(amount>0);
    db.prepare("UPDATE characters SET money=2000000,bank=1000000 WHERE user_id=1").run();
    settleBankInterest(db,1,previousDay,buyArgs.now);
    db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(1,?,?,0)").run(row.source_line,row.durability);
    const args={itemId:row.id,sourceLine:row.source_line,name:row.original_name,category:row.category,requestId:"direct_sale_request",day:saleDay,now:sellNow};
    const tables=["characters","legacy_inventory_items","legacy_item_usage","legacy_mono_order","legacy_inventory_identity","retail_purchases","retail_stock","bank_accounts","bank_tax_state","bank_tax_assessments","bank_ledger","inventory_direct_sales","sqlite_sequence"];
    const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const before=snapshot(),seen=legacyInventorySeenLine(db,1);
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,2,args),/not-found/);
    assert.deepEqual(snapshot(),before);
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,{...args,now:buyArgs.now+59000,day:previousDay}),/purchase-wait/);
    assert.deepEqual(snapshot(),before);
    db.exec("CREATE TRIGGER reject_direct_sale BEFORE INSERT ON inventory_direct_sales BEGIN SELECT RAISE(ABORT,'receipt fault'); END");
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,args),/receipt fault/);
    assert.deepEqual(snapshot(),before);
    db.exec("DROP TRIGGER reject_direct_sale");
    const result=sellOrdinaryInventoryCandidate(db,1,args);
    assert.deepEqual(result,{itemId:row.id,sourceLine:row.source_line,name:row.original_name,category:row.category,amount,replayed:false});
    assert.equal(held(1,row.source_line),undefined);
    assert.deepEqual(held(2,other.sourceLine),otherRow);
    assert.deepEqual(readLegacyMonoOrder(db,1),[]);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_item_usage WHERE user_id=1").get().n,0);
    assert.equal(legacyInventorySeenLine(db,1),seen);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,2000000+amount);
    assert.equal(db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank,975000);
    const tax=db.prepare("SELECT * FROM bank_tax_assessments WHERE user_id=1").get();
    assert.equal(tax.assessment_base,3000000);assert.equal(tax.paid,30000);
    assert.equal(db.prepare("SELECT assessment_base FROM bank_tax_state WHERE user_id=1").get().assessment_base,2975000+amount);
    assert.deepEqual(snapshot().retail_purchases,before.retail_purchases);
    assert.deepEqual(snapshot().retail_stock,before.retail_stock);
    const committed=snapshot();
    db.close();db=undefined;db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    initInventoryDirectSaleTables(db);
    assert.deepEqual(sellOrdinaryInventoryCandidate(db,1,args),{...result,replayed:true});
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,{...args,name:"other"}),/已用於其他物品/);
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,{...args,requestId:"direct_sale_second"}),/not-found/);
    assert.deepEqual(snapshot(),committed);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});

test("普通出售原版明確零單價：舊正價回執schema升級、空白拒絕、零收入整列刪除及重送",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-direct-sale-zero-")),filename=join(dir,"sale.sqlite");
  let db;
  try{
    db=fixture(filename);
    // Exact A13.74 candidate schema, before zero-price support.
    db.exec(`CREATE TABLE inventory_direct_sales(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL,item_id INTEGER NOT NULL,source_line INTEGER NOT NULL,
      name TEXT NOT NULL,category TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),
      created_at INTEGER NOT NULL,UNIQUE(user_id,request_id));`);
    const paper=catalog.find(x=>x.name==="油取り紙");
    const goods=[paper];
    ensureRetailDay(db,goods,day,randomIndex);
    db.prepare("UPDATE retail_stock SET remaining=10").run();
    const buy=options("depart1",paper.sku,"sale_zero_buy_one");
    const a=buyRetailItem(db,1,goods,buy);
    const b=buyRetailItem(db,2,goods,{...buy,requestId:"sale_zero_buy_two"});
    const held=(uid,line)=>db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? AND source_line=?").get(uid,line);
    const arg=(r,requestId)=>({itemId:r.id,sourceLine:r.source_line,name:r.original_name,category:r.category,requestId,day,now:now+60000});
    const aRow=held(1,a.sourceLine),bRow=held(2,b.sourceLine);
    const aArgs=arg(aRow,"sale_zero_old_receipt"),bArgs=arg(bRow,"sale_zero_new_receipt");
    const prior=sellOrdinaryInventoryCandidate(db,1,aArgs);
    assert.ok(prior.amount>0);
    const old=db.prepare("SELECT * FROM inventory_direct_sales").all();
    // Controlled deleted sequence reference: migration must not reuse it.
    db.prepare("UPDATE sqlite_sequence SET seq=100 WHERE name='inventory_direct_sales'").run();
    initInventoryDirectSaleTables(db);
    assert.deepEqual(db.prepare("SELECT * FROM inventory_direct_sales").all(),old);
    assert.equal(db.prepare("SELECT seq FROM sqlite_sequence WHERE name='inventory_direct_sales'").get().seq,100);
    assert.deepEqual(sellOrdinaryInventoryCandidate(db,1,aArgs),{...prior,replayed:true});
    // Controlled f31 boundary on a real purchased row. Not a claim that this
    // particular paper naturally has a zero unit price.
    const raw=JSON.parse(bRow.raw_fields_json);
    const write=()=>db.prepare("UPDATE legacy_inventory_items SET raw_fields_json=? WHERE id=? AND user_id=2").run(JSON.stringify(raw),bRow.id);
    raw[31]="";write();
    const before=db.prepare("SELECT * FROM characters WHERE user_id=2").get();
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,2,bArgs),/blocked-row/);
    assert.deepEqual(db.prepare("SELECT * FROM characters WHERE user_id=2").get(),before);
    assert.ok(held(2,b.sourceLine));
    raw[31]="0";write();
    const seen=legacyInventorySeenLine(db,2);
    settleBankInterest(db,2,day,bArgs.now);
    const settled=db.prepare("SELECT * FROM characters WHERE user_id=2").get();
    const result=sellOrdinaryInventoryCandidate(db,2,bArgs);
    assert.deepEqual(result,{itemId:bRow.id,sourceLine:bRow.source_line,name:bRow.original_name,category:bRow.category,amount:0,replayed:false});
    assert.equal(held(2,b.sourceLine),undefined);
    assert.deepEqual(db.prepare("SELECT * FROM characters WHERE user_id=2").get(),settled);
    assert.equal(legacyInventorySeenLine(db,2),seen);
    assert.equal(db.prepare("SELECT id FROM inventory_direct_sales WHERE user_id=2").get().id,101);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM retail_purchases").get().n,2);
    db.close();db=undefined;db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    initInventoryDirectSaleTables(db);
    assert.deepEqual(sellOrdinaryInventoryCandidate(db,2,bArgs),{...result,replayed:true});
    assert.deepEqual(sellOrdinaryInventoryCandidate(db,1,aArgs),{...prior,replayed:true});
    assert.equal(db.prepare("SELECT COUNT(*) n FROM inventory_direct_sales").get().n,2);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});

test("普通出售接入真百貨購入及受贈非食品：原版明確零價、未寄禮隔離、原序、回滾與重送",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-received-gift-sale-")),filename=join(dir,"sale.sqlite");
  const giftNow=Date.parse("2026-11-20T12:00:00Z"),giftDay="2026-11-20";
  let db;
  try{
    db=fixture(filename);
    db.exec("ALTER TABLE characters ADD COLUMN name TEXT; UPDATE characters SET name=CASE user_id WHEN 1 THEN '寄件人' ELSE '收件人' END");
    initGiftTables(db);initInventoryDirectSaleTables(db);
    const paper=catalog.find(x=>x.name==="油取り紙");
    assert.equal(paper.effect,"無");assert.equal(paper.durabilityUnit,"回");
    ensureRetailDay(db,[paper],giftDay,randomIndex);
    const buyArgs={...options("depart1",paper.sku,"gift_direct_buy"),now:giftNow,day:giftDay};
    const bought=buyRetailItem(db,1,[paper],buyArgs);
    const converted=convertToGift(db,1,{sourceLine:bought.sourceLine,quantity:3,
      requestId:"gift_direct_convert",now:giftNow,hasBuilding:()=>true});
    assert.equal(converted.moved,3);
    const sendArgs={sourceLine:converted.giftSourceLine,quantity:2,recipientName:"收件人",
      requestId:"gift_direct_send",now:giftNow};
    const sent=sendGift(db,1,sendArgs);
    const unsent=heldInventoryRows(db,1,giftNow).find(r=>r.source_line===converted.giftSourceLine);
    const row=heldInventoryRows(db,2,giftNow).find(r=>r.source_line===sent.giftSourceLine);
    assert.equal(unsent.category,"ギフト");
    assert.equal(unsent.durability,1);
    assert.equal(row.original_id,"__web_gift__");
    assert.equal(row.category,"ギフト商品");assert.equal(row.effect,"無");assert.equal(row.durability,2);
    const raw=JSON.parse(row.raw_fields_json);
    assert.equal(raw[31],"0");assert.equal(raw[30],String(giftNow/1000));
    assert.deepEqual(readLegacyMonoOrder(db,2),[row.id]);
    assert.equal(projectPurchasedDirectSale(unsent,giftNow+60000),null);
    const bad=[...raw];bad[31]="1";
    assert.equal(projectPurchasedDirectSale({...row,raw_fields_json:JSON.stringify(bad)},giftNow+60000),null);
    const blank=[...raw];blank[31]="";
    assert.equal(projectPurchasedDirectSale({...row,raw_fields_json:JSON.stringify(blank)},giftNow+60000),null);
    const food=[...raw];food[9]="食料品";
    assert.equal(projectPurchasedDirectSale({...row,effect:"食料品",raw_fields_json:JSON.stringify(food)},giftNow+60000),null);
    const args={itemId:row.id,sourceLine:row.source_line,name:row.original_name,category:row.category,
      requestId:"gift_direct_sale",day:giftDay,now:giftNow+60000};
    const tables=["characters","legacy_inventory_items","legacy_item_usage","legacy_mono_order",
      "legacy_inventory_identity","retail_purchases","retail_stock","gift_events","gift_mail_messages",
      "bank_accounts","bank_tax_state","bank_tax_assessments","bank_ledger","inventory_direct_sales","sqlite_sequence"];
    const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const prior=snapshot(),seen=legacyInventorySeenLine(db,2);
    assert.equal(projectPurchasedDirectSale(row,args.now).price,0);
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,2,{...args,now:giftNow+59999}),/purchase-wait/);
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,args),/not-found/);
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,{...args,itemId:unsent.id,sourceLine:unsent.source_line,
      name:unsent.original_name,category:unsent.category,requestId:"gift_direct_unsent"}),/not-found/);
    assert.deepEqual(snapshot(),prior);
    db.exec("CREATE TRIGGER reject_received_gift_sale BEFORE INSERT ON inventory_direct_sales BEGIN SELECT RAISE(ABORT,'gift sale receipt fault'); END");
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,2,args),/gift sale receipt fault/);
    assert.deepEqual(snapshot(),prior);
    db.exec("DROP TRIGGER reject_received_gift_sale");
    const result=sellOrdinaryInventoryCandidate(db,2,args);
    assert.deepEqual(result,{itemId:row.id,sourceLine:row.source_line,name:row.original_name,
      category:row.category,amount:0,replayed:false});
    assert.deepEqual(heldInventoryRows(db,2,args.now),[]);
    assert.deepEqual(readLegacyMonoOrder(db,2),[]);
    assert.equal(legacyInventorySeenLine(db,2),seen);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=2").get().money,
      prior.characters.find(x=>x.user_id===2).money);
    for(const table of ["gift_events","gift_mail_messages","retail_purchases","retail_stock"])
      assert.deepEqual(snapshot()[table],prior[table]);
    assert.deepEqual(snapshot().legacy_inventory_items.filter(x=>x.user_id===1),
      prior.legacy_inventory_items.filter(x=>x.user_id===1));
    const committed=snapshot();
    db.close();db=undefined;db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    initInventoryDirectSaleTables(db);
    assert.deepEqual(buyRetailItem(db,1,[paper],buyArgs),{...bought,replayed:true});
    const replay=sendGift(db,1,sendArgs);
    assert.equal(replay.replayed,true);assert.equal(replay.giftSourceLine,sent.giftSourceLine);
    assert.deepEqual(sellOrdinaryInventoryCandidate(db,2,args),{...result,replayed:true});
    assert.deepEqual(snapshot(),committed);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});

test("普通出售接入原版五種明確零價合成飲品：真購入材料、原位合成、零收入、回滾及重開重送",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-crafted-drink-sale-")),filename=join(dir,"sale.sqlite");
  const at=Date.parse("2026-11-20T12:00:00Z"),saleDay="2026-11-20";
  let db;
  try{
    db=fixture(filename);initTownMapTable(db);initCraftingTables(db);initInventoryDirectSaleTables(db);
    const tiles=Array(192).fill("");tiles[0]="合成";storeTownMap(db,0,{tiles},"web-edited");
    const recipes=parseOriginalCrafting(decodeLegacyText(readFileSync(new URL("../../dat_dir/gousei.cgi",import.meta.url))));
    const fridge=catalog.find(x=>x.name==="冷蔵庫"&&x.category==="合成");
    const coffee=catalog.find(x=>x.name==="コーヒー"&&x.category==="合成");
    assert.ok(fridge&&coffee);
    ensureRetailDay(db,[fridge,coffee],saleDay,randomIndex);
    const fridgeArgs={...options("depart1",fridge.sku,"craft_sale_fridge"),now:at,day:saleDay};
    const coffeeArgs={...options("depart1",coffee.sku,"craft_sale_coffee"),now:at,day:saleDay,quantity:3};
    const f=buyRetailItem(db,1,[fridge,coffee],fridgeArgs),c=buyRetailItem(db,1,[fridge,coffee],coffeeArgs);
    const recipe=recipes.find(r=>r.name==="アイスコーヒー");
    const craftArgs={recipeKey:recipe.key,quantity:1,requestId:"craft_sale_first",now:at};
    const first=craftItem(db,1,recipes,craftArgs);
    const secondArgs={...craftArgs,requestId:"craft_sale_second"};
    const second=craftItem(db,1,recipes,secondArgs);
    assert.equal(first.merged,false);assert.equal(second.merged,true);assert.equal(first.sourceLine,second.sourceLine);
    const rows=heldInventoryRows(db,1,at);
    const row=rows.find(x=>x.source_line===first.sourceLine);
    const materials=rows.filter(x=>x.id!==row.id);
    const raw=JSON.parse(row.raw_fields_json);
    assert.equal(raw[17],"200");assert.equal(raw[31],"0");assert.equal(row.durability,2);
    assert.equal(materials.find(x=>x.source_line===f.sourceLine).web_remaining,fridge.durability-2);
    assert.equal(materials.find(x=>x.source_line===c.sourceLine).web_remaining,coffee.durability*3-2);
    assert.deepEqual(readLegacyMonoOrder(db,1),[...materials.map(x=>x.id),row.id]);
    assert.equal(projectPurchasedDirectSale(row,at+59999).status,"purchase-wait");
    assert.equal(projectPurchasedDirectSale(row,at+60000).price,0);
    const args={itemId:row.id,sourceLine:row.source_line,name:row.original_name,category:row.category,
      requestId:"craft_sale_receipt",day:saleDay,now:at+60000};
    const tables=["characters","legacy_inventory_items","legacy_item_usage","legacy_mono_order",
      "legacy_inventory_identity","retail_purchases","retail_stock","crafting_transactions",
      "bank_accounts","bank_tax_state","bank_tax_assessments","bank_ledger","inventory_direct_sales","sqlite_sequence"];
    const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const prior=snapshot(),seen=legacyInventorySeenLine(db,1);
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,{...args,now:at+59999}),/purchase-wait/);
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,2,args),/not-found/);
    assert.deepEqual(snapshot(),prior);
    db.exec("CREATE TRIGGER reject_crafted_sale BEFORE INSERT ON inventory_direct_sales BEGIN SELECT RAISE(ABORT,'crafted sale fault'); END");
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,args),/crafted sale fault/);
    assert.deepEqual(snapshot(),prior);db.exec("DROP TRIGGER reject_crafted_sale");
    const result=sellOrdinaryInventoryCandidate(db,1,args);
    assert.deepEqual(result,{itemId:row.id,sourceLine:row.source_line,name:row.original_name,
      category:row.category,amount:0,replayed:false});
    assert.equal(db.prepare("SELECT * FROM legacy_inventory_items WHERE id=?").get(row.id),undefined);
    assert.deepEqual(readLegacyMonoOrder(db,1),materials.map(x=>x.id));
    assert.equal(legacyInventorySeenLine(db,1),seen);
    const committed=snapshot();
    assert.equal(committed.characters.find(x=>x.user_id===1).money,prior.characters.find(x=>x.user_id===1).money);
    for(const t of ["retail_purchases","retail_stock","crafting_transactions"])assert.deepEqual(committed[t],prior[t]);
    assert.deepEqual(committed.legacy_inventory_items,prior.legacy_inventory_items.filter(x=>x.id!==row.id));
    db.close();db=undefined;db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    initInventoryDirectSaleTables(db);
    assert.deepEqual(craftItem(db,1,recipes,craftArgs),{...first,replayed:true});
    assert.deepEqual(craftItem(db,1,recipes,secondArgs),{...second,replayed:true});
    assert.deepEqual(sellOrdinaryInventoryCandidate(db,1,args),{...result,replayed:true});
    assert.deepEqual(snapshot(),committed);assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});

test("原版合成冰淇淋普通出售：真百貨材料、明確零價、食事門檻、原子回滾及重開重送",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-crafted-ice-sale-")),filename=join(dir,"sale.sqlite");
  const at=Date.parse("2026-11-20T12:00:00Z"),saleDay="2026-11-20";
  let db;
  try{
    db=fixture(filename);db.exec("ALTER TABLE characters ADD COLUMN last_meal_at INTEGER NOT NULL DEFAULT 0");
    initTownMapTable(db);initCraftingTables(db);initInventoryDirectSaleTables(db);
    const tiles=Array(192).fill("");tiles[0]="合成";storeTownMap(db,0,{tiles},"web-edited");
    const recipes=parseOriginalCrafting(decodeLegacyText(readFileSync(new URL("../../dat_dir/gousei.cgi",import.meta.url))));
    const recipe=recipes.find(r=>r.name==="アイスクリーム");
    assert.ok(recipe&&recipe.sourceAnomaly);
    assert.deepEqual(recipe.ingredients,[{name:"冷蔵庫",quantity:1},{name:"ミルク",quantity:2}]);
    assert.equal(recipe.category,"食料品");assert.equal(recipe.rawFields[31],"0");
    const fridge=catalog.find(x=>x.name==="冷蔵庫"&&x.category==="合成");
    const milk=catalog.find(x=>x.name==="ミルク"&&x.category==="ドリンク");
    assert.ok(fridge&&milk);
    const goods=[fridge,milk];ensureRetailDay(db,goods,saleDay,randomIndex);
    db.prepare("UPDATE retail_stock SET remaining=10").run();
    const f=buyRetailItem(db,1,goods,{...options("depart1",fridge.sku,"ice_sale_fridge"),now:at,day:saleDay});
    const m=buyRetailItem(db,1,goods,{...options("depart1",milk.sku,"ice_sale_milk"),now:at,day:saleDay,quantity:3});
    const craftArgs={recipeKey:recipe.key,quantity:1,requestId:"ice_sale_craft",now:at};
    const made=craftItem(db,1,recipes,craftArgs);
    const rows=heldInventoryRows(db,1,at),row=rows.find(x=>x.source_line===made.sourceLine);
    const materials=rows.filter(x=>x.id!==row.id),raw=JSON.parse(row.raw_fields_json);
    assert.equal(raw[17],"200");assert.equal(raw[31],"0");assert.equal(row.durability,1);
    assert.equal(materials.find(x=>x.source_line===f.sourceLine).web_remaining,fridge.durability-1);
    assert.equal(materials.find(x=>x.source_line===m.sourceLine).web_remaining,milk.durability*3-2);
    assert.deepEqual(readLegacyMonoOrder(db,1),[...materials.map(x=>x.id),row.id]);
    assert.equal(projectPurchasedDirectSale(row,at+59999).status,"purchase-wait");
    assert.equal(projectPurchasedDirectSale(row,at+60000).price,0);
    for(const price of ["","1"]){
      const bad=[...raw];bad[31]=price;
      assert.equal(projectPurchasedDirectSale({...row,raw_fields_json:JSON.stringify(bad)},at+60000),null);
    }
    const wrong=[...raw];wrong[1]="未核證合成食品";
    assert.equal(projectPurchasedDirectSale({...row,original_name:wrong[1],raw_fields_json:JSON.stringify(wrong)},at+60000),null);
    const mealReady=at+60001;
    db.prepare("UPDATE characters SET last_meal_at=? WHERE user_id=1").run(mealReady-MEAL_COOLDOWN_MS);
    const args={itemId:row.id,sourceLine:row.source_line,name:row.original_name,category:row.category,
      requestId:"ice_sale_receipt",day:saleDay,now:mealReady};
    const tables=["characters","legacy_inventory_items","legacy_item_usage","legacy_mono_order",
      "legacy_inventory_identity","retail_purchases","retail_stock","crafting_transactions",
      "bank_accounts","bank_tax_state","bank_tax_assessments","bank_ledger","inventory_direct_sales","sqlite_sequence"];
    const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const prior=snapshot(),seen=legacyInventorySeenLine(db,1);
    // Controlled meal timestamp: not a claimed natural eating workflow.
    assert.throws(()=>sellOrdinaryInventoryFormCandidate(db,1,{...args,now:at+59999}),/form-blocked/);
    assert.throws(()=>sellOrdinaryInventoryFormCandidate(db,1,{...args,now:mealReady-1}),/form-blocked/);
    assert.throws(()=>sellOrdinaryInventoryFormCandidate(db,2,args),/not-found/);
    assert.deepEqual(snapshot(),prior);
    db.exec("CREATE TRIGGER reject_ice_sale BEFORE INSERT ON inventory_direct_sales BEGIN SELECT RAISE(ABORT,'ice sale fault'); END");
    assert.throws(()=>sellOrdinaryInventoryFormCandidate(db,1,args),/ice sale fault/);
    assert.deepEqual(snapshot(),prior);db.exec("DROP TRIGGER reject_ice_sale");
    const result=sellOrdinaryInventoryFormCandidate(db,1,args);
    assert.deepEqual(result,{itemId:row.id,sourceLine:row.source_line,name:row.original_name,
      category:row.category,amount:0,replayed:false});
    assert.equal(db.prepare("SELECT * FROM legacy_inventory_items WHERE id=?").get(row.id),undefined);
    assert.deepEqual(readLegacyMonoOrder(db,1),materials.map(x=>x.id));
    assert.equal(legacyInventorySeenLine(db,1),seen);
    const committed=snapshot();
    assert.equal(committed.characters.find(x=>x.user_id===1).money,prior.characters.find(x=>x.user_id===1).money);
    for(const t of ["retail_purchases","retail_stock","crafting_transactions"])assert.deepEqual(committed[t],prior[t]);
    assert.deepEqual(committed.legacy_inventory_items,prior.legacy_inventory_items.filter(x=>x.id!==row.id));
    db.close();db=undefined;db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    initInventoryDirectSaleTables(db);
    assert.deepEqual(craftItem(db,1,recipes,craftArgs),{...made,replayed:true});
    assert.deepEqual(sellOrdinaryInventoryFormCandidate(db,1,args),{...result,replayed:true});
    assert.deepEqual(snapshot(),committed);assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});

test("原版購買禮品容量含有效券帳一格，零點不佔格",()=>{
 const db=fixture();try{
  initCharacterEvents(db);
  const gift=catalog.find(x=>x.category==="ギフト"&&x.basePrice<10000);assert.ok(gift);
  ensureRetailDay(db,[gift],day,randomIndex);
  db.prepare("UPDATE retail_stock SET remaining=100 WHERE shop='depart1'").run();
  db.prepare("INSERT INTO character_coupons VALUES(1,3)").run();
  for(let i=0;i<9;i++)buyRetailItem(db,1,[gift],options("depart1",gift.sku,"coupon_slot_retail_"+i));
  assert.equal(inventorySlotUsage(db,1,now).purchasedGift.used,10);
  assert.throws(()=>buyRetailItem(db,1,[gift],options("depart1",gift.sku,"coupon_slot_full")),/10 格/);
  db.prepare("UPDATE character_coupons SET quantity=0 WHERE user_id=1").run();
  assert.equal(inventorySlotUsage(db,1,now).purchasedGift.used,9);
  buyRetailItem(db,1,[gift],options("depart1",gift.sku,"coupon_slot_full"));
  assert.equal(inventorySlotUsage(db,1,now).purchasedGift.used,10);
 }finally{db.close();}
});
