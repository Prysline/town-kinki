import test from "node:test";
import {initBankTables} from "../src/banking.mjs";
import {readLegacyMonoOrder} from "../src/legacy-mono-order.mjs";
import {initInventoryDirectSaleTables,sellOrdinaryInventoryCandidate} from "../src/inventory-direct-sale-transaction.mjs";
import {projectPurchasedDirectSale,listPurchasedDirectSaleProjections,projectRetailDirectSale} from "../src/inventory-direct-sale-retail.mjs";
import {createRecycleRoutes} from "../src/routes/recycle.mjs";
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {legacyInventorySeenLine} from "../src/legacy-inventory-identity.mjs";
import {DatabaseSync} from "node:sqlite";
import {decodeLegacyText} from "../src/engine.mjs";
import {initLegacyItemUseTables} from "../src/legacy-item-use.mjs";
import {
 initRecycleTables,listRecycleListings,listRecycleSellable,listRecycleHistory,
 sellToRecycle,buyFromRecycle,RECYCLE_SYMBOL,RECYCLE_WAIT_MS,RECYCLE_MAX_LISTINGS
} from "../src/recycle.mjs";

const original=decodeLegacyText(readFileSync(new URL("../../recycle.cgi",import.meta.url)));
const now=Date.parse("2026-11-20T12:00:00Z");
const options=(requestId,extra={})=>({requestId,now,hasBuilding:()=>true,...extra});
function fixture(filename=":memory:"){
  const db=new DatabaseSync(filename);
  db.exec([
    "PRAGMA foreign_keys=ON;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY);",
    "CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),",
    "money INTEGER NOT NULL,town_id INTEGER NOT NULL);",
    "INSERT INTO users(id) VALUES(1),(2),(3);",
    "INSERT INTO characters(user_id,money,town_id) VALUES",
    "(1,500000,0),(2,500000,0),(3,500000,0);"
  ].join(" "));
  initLegacyItemUseTables(db);
  initRecycleTables(db);
  return db;
}
function seed(db,{userId=1,sourceLine=1000001,category="日用品",
  name="回收物品",origin="__web_retail__",durability=5,unit="回",
  tanka=100,purchasedAt=Math.floor((now-31*60000)/1000)}={}){
  const f=Array(33).fill("0");
  f[0]=category;f[1]=name;f[9]="無";f[21]=String(durability);
  f[22]=unit;f[30]=String(purchasedAt);f[31]=String(tanka);
  db.prepare([
    "INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,",
    "effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json)",
    "VALUES(?,?,?,?,?,?,?,?,?,?,?)"
  ].join(" ")).run(userId,origin,sourceLine,category,name,"無",durability,unit,
    purchasedAt,0,JSON.stringify(f));
  return sourceLine;
}
function row(db,userId,sourceLine){
  return db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? AND source_line=?")
    .get(userId,sourceLine);
}
test("原版回收獨立交易來源、七日、50 筆、30 分鐘、最高回收 200000 元",()=>{
  assert.equal(RECYCLE_SYMBOL,"リサイ");
  assert.equal(RECYCLE_MAX_LISTINGS,50);
  assert.equal(RECYCLE_WAIT_MS,30*60000);
  assert.match(original,/\$recycle_log_f = '\.\/log_dir\/recycle_log\.cgi'/);
  assert.match(original,/\$uritobasi_jyougen = 200000/);
  assert.match(original,/\$re_zaiko = 50/);
  assert.match(original,/\$kesunisuu = 7/);
  assert.match(original,/sub baikyaku_do\{/);
  assert.match(original,/sub resycle_do\{/);
});
test("二手回收完整交易：本人出售收現金、共用貨架、別人買入原價且不複製舊物",()=>{
  const db=fixture();try{
    seed(db);
    const before=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    const sold=sellToRecycle(db,1,{sourceLine:1000001,...options("recycle_seller_one")});
    assert.equal(sold.amount,500);
    assert.equal(sold.replayed,false);
    assert.equal(row(db,1,1000001),undefined);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,before+500);
    const shelf=listRecycleListings(db,now);
    assert.equal(shelf.length,1);
    assert.equal(shelf[0].price,500);
    assert.equal(shelf[0].quantity,5);
    const again=sellToRecycle(db,1,{sourceLine:1000001,...options("recycle_seller_one")});
    assert.equal(again.replayed,true);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,before+500);
    const bought=buyFromRecycle(db,2,{
      listingId:shelf[0].id,...options("recycle_buyer_one")
    });
    assert.equal(bought.amount,-500);
    const obtained=row(db,2,bought.sourceLine);
    assert.equal(obtained.original_id,"__web_recycle__");
    assert.equal(obtained.category,"リサイクル");
    assert.equal(obtained.durability,5);
    assert.equal(JSON.parse(obtained.raw_fields_json)[0],"リサイクル");
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=2").get().money,499500);
    assert.equal(listRecycleListings(db,now).length,0);
    assert.equal(buyFromRecycle(db,2,{
      listingId:shelf[0].id,...options("recycle_buyer_one")
    }).replayed,true);
    assert.throws(()=>buyFromRecycle(db,3,{
      listingId:shelf[0].id,...options("recycle_third_buyer")
    }),/已售出/);
    assert.equal(listRecycleHistory(db,1).length,1);
    assert.equal(listRecycleHistory(db,2).length,1);
  }finally{db.close();}
});
test("原版出售須等 30 分鐘，日制另要滿完整一日；原版舊匯入物品不可出售",()=>{
  const db=fixture();try{
    seed(db,{purchasedAt:Math.floor((now-29*60000)/1000)});
    assert.throws(()=>sellToRecycle(db,1,{
      sourceLine:1000001,...options("recycle_early")
    }),/30 分鐘/);
    seed(db,{sourceLine:1000002,unit:"日",durability:8,
      purchasedAt:Math.floor((now-31*60000)/1000)});
    assert.throws(()=>sellToRecycle(db,1,{
      sourceLine:1000002,...options("recycle_day_early")
    }),/完整 1 天/);
    seed(db,{sourceLine:1000003,unit:"日",durability:8,
      purchasedAt:Math.floor((now-2*86400000)/1000)});
    const day=sellToRecycle(db,1,{
      sourceLine:1000003,...options("recycle_day_valid")
    });
    assert.equal(day.amount,600);
    const listing=listRecycleListings(db,now).find(x=>x.id===day.newListingId);
    assert.equal(listing.quantity,6);
    assert.equal(listing.unit,"日");
    seed(db,{sourceLine:1000004,origin:"old_original"});
    assert.throws(()=>sellToRecycle(db,1,{
      sourceLine:1000004,...options("recycle_legacy_denied")
    }),/唯讀/);
    assert.equal(row(db,1,1000004).original_id,"old_original");
    assert.equal(listRecycleListings(db,now).length,1);
  }finally{db.close();}
});
test("原版超過 200000 元先限制回收額，再以每單位八成價格轉售",()=>{
  const db=fixture();try{
    seed(db,{tanka:100000,durability:5});
    const sold=sellToRecycle(db,1,{
      sourceLine:1000001,...options("recycle_200k_cap")
    });
    assert.equal(sold.amount,200000);
    const listing=listRecycleListings(db,now)[0];
    assert.equal(listing.price,160000);
    const buyer=buyFromRecycle(db,2,{
      listingId:listing.id,...options("recycle_discount_buy")
    });
    assert.equal(buyer.amount,-160000);
    assert.equal(JSON.parse(row(db,2,buyer.sourceLine).raw_fields_json)[31],"32000");
  }finally{db.close();}
});
test("二手貨架最多顯示 50 筆、超過 7 日自動到期，無法重複出售或購買到期品",()=>{
  const db=fixture();try{
    for(let i=0;i<51;i++){
      seed(db,{sourceLine:1000001+i,name:"舊物-"+i});
      sellToRecycle(db,1,{sourceLine:1000001+i,...options("recycle_many_"+String(i).padStart(3,"0"))});
    }
    assert.equal(listRecycleListings(db,now).length,50);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM recycle_listings WHERE status='expired'").get().n,1);
    const oldest=listRecycleListings(db,now).at(-1).id;
    assert.throws(()=>buyFromRecycle(db,2,{
      listingId:1,...options("recycle_older_expired")
    }),/已售出或超過/);
    assert.ok(oldest>1);
    const later=now+7*86400000+1;
    assert.equal(listRecycleListings(db,later).length,0);
    assert.throws(()=>buyFromRecycle(db,2,{
      listingId:oldest,...options("recycle_after_week",{now:later})
    }),/已售出或超過/);
  }finally{db.close();}
});
test("庫存、現金、本人資料及 requestId 撞單失敗時不異動資產",()=>{
  const db=fixture();try{
    seed(db);
    assert.throws(()=>sellToRecycle(db,1,{
      sourceLine:1000001,...options("recycle_without_building",{hasBuilding:()=>false})
    }),/沒有回收商店/);
    assert.throws(()=>sellToRecycle(db,2,{
      sourceLine:1000001,...options("recycle_other_item")
    }),/唯讀/);
    const sold=sellToRecycle(db,1,{
      sourceLine:1000001,...options("recycle_one_item")
    });
    assert.ok(sold.newListingId>0);
    assert.throws(()=>sellToRecycle(db,1,{
      sourceLine:1000002,...options("recycle_one_item")
    }),/請求編號/);
    const money=db.prepare("SELECT money FROM characters WHERE user_id=2").get().money;
    db.prepare("UPDATE characters SET money=0 WHERE user_id=2").run();
    assert.throws(()=>buyFromRecycle(db,2,{
      listingId:sold.newListingId,...options("recycle_poor_buyer")
    }),/現金不足/);
    assert.equal(listRecycleListings(db,now).length,1);
    assert.equal(row(db,2,4000000),undefined);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=2").get().money,0);
    db.prepare("UPDATE characters SET money=? WHERE user_id=2").run(money);
    assert.throws(()=>buyFromRecycle(db,2,{
      listingId:sold.newListingId,...options("recycle_no_building_buy",{hasBuilding:()=>false})
    }),/沒有回收商店/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM recycle_transactions").get().n,1);
  }finally{db.close();}
});

test("回收 HTTP adapter 保留本人持有物、共享貨架、重送、地圖與交易回應順序",()=>{
  const db=fixture();try{
    seed(db);
    seed(db,{sourceLine:1000002,origin:"old_original"});
    const calls=[];
    let configured=true,building=true;
    class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}
    const response={};
    const {handleRecycle}=createRecycleRoutes({
      db,
      gameNow:()=>{calls.push("clock");return now;},
      publicTownMap:(database,townId,solo)=>{
        assert.equal(database,db);assert.equal(townId,0);assert.equal(solo,false);
        calls.push("map");return {configured,cells:building?[{key:RECYCLE_SYMBOL}]:[]};
      },
      snapshot:user=>{
        assert.equal(db.isTransaction,false);
        calls.push("snapshot:"+user.id);
        return {money:db.prepare("SELECT money FROM characters WHERE user_id=?").get(user.id).money};
      },
      sendJson:(res,status,value)=>{
        assert.equal(res,response);assert.equal(status,200);calls.push("response");return value;
      },HttpError
    });
    const sell=(user,data)=>handleRecycle(response,{id:user},data,"/api/recycle/sell");
    const buy=(user,data)=>handleRecycle(response,{id:user},data,"/api/recycle/buy");
    const denied=(fn,pattern)=>assert.throws(fn,e=>e instanceof HttpError&&e.status===400&&pattern.test(e.message));
    const sale={sourceLine:1000001,requestId:"adapter_recycle_sell",userId:2};
    configured=false;
    denied(()=>sell(1,sale),/沒有回收商店/);
    assert.deepEqual(calls.splice(0),["clock","map"]);
    configured=true;building=false;
    denied(()=>sell(1,sale),/沒有回收商店/);
    assert.deepEqual(calls.splice(0),["clock","map"]);
    building=true;
    denied(()=>sell(2,sale),/唯讀/);
    assert.deepEqual(calls.splice(0),["clock","map"]);
    denied(()=>sell(1,{sourceLine:1000002,requestId:"adapter_recycle_legacy"}),/唯讀/);
    assert.deepEqual(calls.splice(0),["clock","map"]);
    assert.equal(listRecycleListings(db,now).length,0);
    const sold=sell(1,sale);
    assert.equal(sold.money,500500);assert.equal(sold.recycleResult.amount,500);
    assert.equal(row(db,1,1000001),undefined);assert.ok(row(db,1,1000002));
    assert.deepEqual(calls.splice(0),["clock","map","snapshot:1","response"]);
    const replay=sell(1,sale);
    assert.equal(replay.recycleResult.replayed,true);assert.equal(replay.money,500500);
    assert.deepEqual(calls.splice(0),["clock","snapshot:1","response"]);
    const shelf=listRecycleListings(db,now);
    assert.equal(shelf.length,1);assert.equal(shelf[0].price,500);
    const purchase={listingId:shelf[0].id,requestId:"adapter_recycle_buy",userId:1};
    const bought=buy(2,purchase);
    assert.equal(bought.money,499500);assert.equal(bought.recycleResult.amount,-500);
    assert.equal(row(db,2,bought.recycleResult.sourceLine).original_id,"__web_recycle__");
    assert.deepEqual(calls.splice(0),["clock","map","snapshot:2","response"]);
    assert.equal(buy(2,purchase).recycleResult.replayed,true);
    assert.deepEqual(calls.splice(0),["clock","snapshot:2","response"]);
    denied(()=>buy(3,{...purchase,requestId:"adapter_recycle_third"}),/已售出/);
    assert.deepEqual(calls.splice(0),["clock","map"]);
    assert.equal(listRecycleListings(db,now).length,0);
    assert.equal(listRecycleHistory(db,1).length,1);
    assert.equal(listRecycleHistory(db,2).length,1);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=3").get().money,500000);
  }finally{db.close();}
});

test("ordinary sale quote follows actual recycle purchase stored f31 without changing recycle wait or resale cap",()=>{
  const db=fixture();try{
    seed(db,{tanka:100000,durability:5});
    const sale=sellToRecycle(db,1,{sourceLine:1000001,...options("recycle_direct_quote_sell")});
    assert.equal(sale.amount,200000);
    const buy=buyFromRecycle(db,2,{listingId:sale.newListingId,...options("recycle_direct_quote_buy")});
    assert.equal(buy.amount,-160000);
    const item=row(db,2,buy.sourceLine);
    const raw=JSON.parse(item.raw_fields_json);
    assert.equal(raw[31],"32000");
    const quote=at=>listPurchasedDirectSaleProjections(db,2,at)[0];
    assert.equal(quote(now+59999).status,"purchase-wait");
    assert.deepEqual(quote(now+60000),{itemId:item.id,sourceLine:buy.sourceLine,
      name:item.original_name,category:"リサイクル",unit:"回",unitPrice:32000,
      remaining:5,status:"sold",price:160000});
    assert.equal(projectRetailDirectSale(item,now+60000),null);
    assert.equal(projectPurchasedDirectSale({...item,original_name:"クーポン",
      raw_fields_json:JSON.stringify(raw.map((v,i)=>i===1?"クーポン":v))},now+60000),null);
    assert.deepEqual(listPurchasedDirectSaleProjections(db,1,now+60000),[]);
    assert.throws(()=>sellToRecycle(db,2,{sourceLine:buy.sourceLine,
      ...options("recycle_direct_not_recycle",{now:now+60000})}),/30 分鐘/);
    assert.deepEqual(row(db,2,buy.sourceLine),item);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=2").get().money,340000);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM recycle_transactions").get().n,2);
  }finally{db.close();}
});

test("回收合法出售刪列與再次購入保持本人歷史身份，舊買賣重送不指向新物",()=>{
  const db=fixture();try{
    seed(db);
    const initial=sellToRecycle(db,1,{sourceLine:1000001,...options("recycle_identity_initial")});
    const first=buyFromRecycle(db,2,{listingId:initial.newListingId,...options("recycle_identity_first")});
    const firstRow=row(db,2,first.sourceLine);
    assert.ok(firstRow);
    const later=now+RECYCLE_WAIT_MS;
    const sold=sellToRecycle(db,2,{sourceLine:first.sourceLine,...options("recycle_identity_resell",{now:later})});
    assert.equal(row(db,2,first.sourceLine),undefined);
    const money=()=>db.prepare("SELECT money FROM characters WHERE user_id=2").get().money;
    const before=money();
    assert.deepEqual(buyFromRecycle(db,2,{listingId:initial.newListingId,...options("recycle_identity_first",{now:later})}),{...first,replayed:true});
    assert.equal(money(),before);
    assert.equal(row(db,2,first.sourceLine),undefined);
    const second=buyFromRecycle(db,2,{listingId:sold.newListingId,...options("recycle_identity_second",{now:later})});
    assert.equal(second.sourceLine,first.sourceLine+1);
    assert.notEqual(row(db,2,second.sourceLine).id,firstRow.id);
    const after=money();
    const replay=sellToRecycle(db,2,{sourceLine:first.sourceLine,...options("recycle_identity_resell",{now:later})});
    assert.equal(replay.replayed,true);
    assert.equal(replay.sourceLine,first.sourceLine);
    assert.equal(replay.amount,sold.amount);
    assert.equal(money(),after);
    assert.ok(row(db,2,second.sourceLine));
    const nextAt=later+RECYCLE_WAIT_MS;
    const soldAgain=sellToRecycle(db,2,{sourceLine:second.sourceLine,...options("recycle_identity_resell2",{now:nextAt})});
    const history=db.prepare("INSERT INTO legacy_item_use_history(user_id,source_line,request_id,original_name,changes_json,used_at) VALUES(?,?,?,?,?,?)");
    const high=second.sourceLine+1000;
    history.run(2,high,"recycle_identity_use","fixture","{}",now);
    history.run(3,high+1000,"recycle_identity_other_use","fixture","{}",now);
    seed(db,{userId:3,sourceLine:high+2000,name:"他人貨架"});
    const other=sellToRecycle(db,3,{sourceLine:high+2000,...options("recycle_identity_other",{now:nextAt})});
    const saved=money(),count=db.prepare("SELECT COUNT(*) n FROM recycle_transactions").get().n;
    db.exec("CREATE TRIGGER reject_recycle_identity BEFORE INSERT ON recycle_transactions BEGIN SELECT RAISE(ABORT,'identity blocked'); END;");
    assert.throws(()=>buyFromRecycle(db,2,{listingId:soldAgain.newListingId,...options("recycle_identity_third",{now:nextAt})}),/identity blocked/);
    assert.equal(money(),saved);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_inventory_items WHERE user_id=2").get().n,0);
    assert.equal(db.prepare("SELECT status FROM recycle_listings WHERE id=?").get(soldAgain.newListingId).status,"active");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM recycle_transactions").get().n,count);
    db.exec("DROP TRIGGER reject_recycle_identity");
    const third=buyFromRecycle(db,2,{listingId:soldAgain.newListingId,...options("recycle_identity_third",{now:nextAt})});
    assert.equal(third.sourceLine,high+1);
    assert.ok(row(db,2,third.sourceLine));
    assert.equal(db.prepare("SELECT status FROM recycle_listings WHERE id=?").get(other.newListingId).status,"active");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{db.close();}
});

test("普通持有物跨來源身份：回收買入、原貨架交易回滾、再售、重開及重送",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-recycle-cross-"));
  const filename=join(dir,"recycle.sqlite");
  let db;
  try{
    db=fixture(filename);
    seed(db,{userId:1,name:"回收來源",tanka:100000,durability:5});
    const sale=sellToRecycle(db,1,{sourceLine:1000001,...options("recycle_cross_sale")});
    assert.equal(sale.amount,200000);
    // Controlled prior cross-origin rows, not public acquisition or cleanup.
    for(const [userId,sourceLine] of [[2,9000000],[3,12000000]]){
      seed(db,{userId,sourceLine,origin:"__web_gift__",name:"已刪身份"});
      assert.equal(db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND source_line=?").run(userId,sourceLine).changes,1);
      assert.equal(legacyInventorySeenLine(db,userId),sourceLine);
    }
    const snapshot=()=>Object.fromEntries(["characters","legacy_inventory_items","legacy_item_usage",
      "legacy_inventory_identity","recycle_listings","recycle_transactions"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const purchase={listingId:sale.newListingId,...options("recycle_cross_buy")};
    const before=snapshot();
    db.exec("CREATE TRIGGER reject_cross_recycle BEFORE INSERT ON recycle_transactions BEGIN SELECT RAISE(ABORT,'recycle identity fault'); END");
    assert.throws(()=>buyFromRecycle(db,2,purchase),/recycle identity fault/);
    assert.deepEqual(snapshot(),before);
    db.exec("DROP TRIGGER reject_cross_recycle");
    const bought=buyFromRecycle(db,2,purchase);
    assert.equal(bought.sourceLine,9000001);
    assert.equal(bought.amount,-160000);
    const item=row(db,2,bought.sourceLine);
    assert.equal(item.category,"リサイクル");
    assert.equal(JSON.parse(item.raw_fields_json)[31],"32000");
    assert.equal(projectPurchasedDirectSale(item,now+60000).price,160000);
    assert.equal(legacyInventorySeenLine(db,2),9000001);
    assert.equal(legacyInventorySeenLine(db,3),12000000);
    const later=now+RECYCLE_WAIT_MS;
    const again=sellToRecycle(db,2,{sourceLine:bought.sourceLine,...options("recycle_cross_resale",{now:later})});
    assert.equal(again.amount,160000);
    assert.equal(row(db,2,bought.sourceLine),undefined);
    const rebought=buyFromRecycle(db,2,{listingId:again.newListingId,...options("recycle_cross_rebuy",{now:later})});
    assert.equal(rebought.sourceLine,9000002);
    assert.notEqual(row(db,2,rebought.sourceLine).id,item.id);
    assert.equal(legacyInventorySeenLine(db,3),12000000);
    const saved=snapshot();
    db.close();db=undefined;
    db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    assert.deepEqual(buyFromRecycle(db,2,purchase),{...bought,replayed:true});
    const repeatedSale=sellToRecycle(db,2,{sourceLine:bought.sourceLine,...options("recycle_cross_resale",{now:later})});
    assert.equal(repeatedSale.replayed,true);
    assert.equal(repeatedSale.sourceLine,bought.sourceLine);
    assert.equal(repeatedSale.amount,again.amount);
    assert.deepEqual(buyFromRecycle(db,2,{listingId:again.newListingId,...options("recycle_cross_rebuy",{now:later})}),{...rebought,replayed:true});
    assert.deepEqual(snapshot(),saved);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});

test("普通出售接入真回收買入列：原f31與60秒、本人整列刪除、貨架及原收據不變",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-recycle-direct-")),filename=join(dir,"sale.sqlite");
  let db;
  try{
    db=fixture(filename);
    db.exec("ALTER TABLE characters ADD COLUMN bank INTEGER NOT NULL DEFAULT 0");
    initBankTables(db);initInventoryDirectSaleTables(db);
    seed(db,{tanka:100000,durability:5});
    const sale=sellToRecycle(db,1,{sourceLine:1000001,...options("recycle_direct_tx_sell")});
    assert.equal(sale.amount,200000);
    const buy=buyFromRecycle(db,2,{listingId:sale.newListingId,...options("recycle_direct_tx_buy")});
    assert.equal(buy.amount,-160000);
    const item=row(db,2,buy.sourceLine);
    assert.equal(item.original_id,"__web_recycle__");
    assert.equal(JSON.parse(item.raw_fields_json)[31],"32000");
    assert.deepEqual(readLegacyMonoOrder(db,2),[item.id]);
    const args={itemId:item.id,sourceLine:item.source_line,name:item.original_name,category:item.category,
      requestId:"recycle_direct_tx",day:"2026-11-20",now:now+60000};
    const tables=["characters","legacy_inventory_items","legacy_item_usage","legacy_mono_order",
      "legacy_inventory_identity","recycle_listings","recycle_transactions","inventory_direct_sales",
      "bank_accounts","bank_tax_state","bank_tax_assessments","bank_ledger","sqlite_sequence"];
    const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const before=snapshot(),seen=legacyInventorySeenLine(db,2);
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,3,args),/not-found/);
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,2,{...args,now:now+59999}),/purchase-wait/);
    assert.throws(()=>sellToRecycle(db,2,{sourceLine:buy.sourceLine,...options("recycle_direct_tx_wrong",{now:now+60000})}),/30 分鐘/);
    assert.deepEqual(snapshot(),before);
    db.exec("CREATE TRIGGER reject_direct_recycle BEFORE INSERT ON inventory_direct_sales BEGIN SELECT RAISE(ABORT,'receipt fault'); END");
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,2,args),/receipt fault/);
    assert.deepEqual(snapshot(),before);
    db.exec("DROP TRIGGER reject_direct_recycle");
    const result=sellOrdinaryInventoryCandidate(db,2,args);
    assert.deepEqual(result,{itemId:item.id,sourceLine:item.source_line,name:item.original_name,category:item.category,amount:160000,replayed:false});
    assert.equal(row(db,2,buy.sourceLine),undefined);
    assert.deepEqual(readLegacyMonoOrder(db,2),[]);
    assert.equal(legacyInventorySeenLine(db,2),seen);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=2").get().money,500000);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,700000);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=3").get().money,500000);
    assert.deepEqual(snapshot().recycle_listings,before.recycle_listings);
    assert.deepEqual(snapshot().recycle_transactions,before.recycle_transactions);
    const committed=snapshot();
    db.close();db=undefined;db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    initInventoryDirectSaleTables(db);
    assert.deepEqual(sellOrdinaryInventoryCandidate(db,2,args),{...result,replayed:true});
    assert.deepEqual(buyFromRecycle(db,2,{listingId:sale.newListingId,...options("recycle_direct_tx_buy")}),{...buy,replayed:true});
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,2,{...args,requestId:"recycle_direct_again"}),/not-found/);
    assert.deepEqual(snapshot(),committed);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});
