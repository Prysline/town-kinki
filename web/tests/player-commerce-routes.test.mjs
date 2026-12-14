import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {decodeLegacyText} from "../src/engine.mjs";
import {initHousingTables} from "../src/housing.mjs";
import {initRoomsTables,setRoomSlots} from "../src/rooms.mjs";
import {initBankTables} from "../src/banking.mjs";
import {initInventoryTables} from "../src/inventory.mjs";
import {initLegacyItemUseTables} from "../src/legacy-item-use.mjs";
import {calendarDay} from "../src/training.mjs";
import {parseWholesaleCatalog,initWholesaleTables,ensureWholesaleDay,configurePlayerShop,buyWholesale,returnWholesale} from "../src/wholesale.mjs";
import {initPlayerStoreTables,viewPlayerStore,setPlayerStorePrice,buyPlayerStore} from "../src/player-store.mjs";
import {HttpError,sendJson} from "../src/http-json.mjs";
import {createPlayerCommerceRoutes} from "../src/routes/player-commerce.mjs";

const source=decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url)));
const item=parseWholesaleCatalog(source).find(x=>x.name==="油取り紙");
const catalog=[item]; // controlled shelf, not a test of the daily RNG
const now=Date.parse("2026-11-20T14:30:00Z"),zone="Asia/Taipei";
const owner={id:1},buyer={id:2},params={houseId:1,sku:item.sku};
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec([
    "PRAGMA foreign_keys=ON;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY);",
    "CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),name TEXT NOT NULL UNIQUE,town_id INTEGER NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL);",
    "INSERT INTO users(id) VALUES(1),(2);",
    "INSERT INTO characters VALUES(1,'店主',3,100000,100000),(2,'顧客',3,100000,100000);"
  ].join(" "));
  initHousingTables(db);initRoomsTables(db);initBankTables(db);
  initInventoryTables(db);initLegacyItemUseTables(db);
  initWholesaleTables(db);initPlayerStoreTables(db);
  db.exec([
    "INSERT INTO houses(id,owner_user_id,town_id,row_num,column_num,name,image,interior_rank,purchase_price,original_plot,created_at)",
    "VALUES(1,1,3,0,0,'商店住宅','house/kamakura.gif',3,6500000,'空地',1),",
    "(2,2,3,0,1,'顧客住宅','house/kamakura.gif',3,6500000,'空地',1);"
  ].join(" "));
  setRoomSlots(db,1,1,[{type:"1",title:"對外商店",url:""}],now);
  ensureWholesaleDay(db,catalog,calendarDay(now,zone),()=>0);
  let configured=true,clockCalls=0;
  const mapCalls=[],snapshots=[];
  const bank=id=>db.prepare("SELECT bank FROM characters WHERE user_id=?").get(id).bank;
  const money=id=>db.prepare("SELECT money FROM characters WHERE user_id=?").get(id).money;
  const stock=()=>db.prepare("SELECT quantity FROM player_shop_stock WHERE house_id=1 AND sku=?").get(item.sku)?.quantity??0;
  const shelf=()=>db.prepare("SELECT remaining FROM wholesale_stock WHERE sku=?").get(item.sku).remaining;
  const count=table=>db.prepare("SELECT COUNT(*) AS n FROM "+table).get().n;
  const routes=createPlayerCommerceRoutes({db,setPlayerStorePrice,buyPlayerStore,configurePlayerShop,buyWholesale,returnWholesale,wholesaleCatalog:catalog,
    publicTownMap:(actualDb,townId,solo)=>{assert.equal(actualDb,db);mapCalls.push([townId,solo]);return {configured,cells:[{key:"問屋"}]};},
    GAME_TIMEZONE:zone,calendarDay,gameNow:()=>{clockCalls++;return now;},
    snapshot:user=>{db.exec("BEGIN IMMEDIATE; COMMIT");const witness={actor:user.id,stock:stock(),bank:bank(user.id)};snapshots.push(witness);return {witness};},sendJson,HttpError});
  function request(handler,path,user,data){
    const calls=[];const res={writeHead(status,headers){calls.push([status,headers]);},end(body){calls.push(JSON.parse(body));}};
    routes[handler](path,res,user,data);
    assert.deepEqual(calls[0],[200,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}]);
    assert.equal(calls.length,2);
    return calls[1];
  }
  const store=(path,user,data)=>request("handlePlayerStore",path,user,data);
  const wholesale=(path,user,data)=>request("handleWholesale",path,user,data);
  const config=()=>wholesale("/api/shop/config",owner,{houseId:1,category:item.category,title:"原版商店"});
  return {db,bank,money,stock,shelf,count,store,wholesale,config,mapCalls,snapshots,clockCalls:()=>clockCalls,setMap:value=>configured=value};
}
const reject=pattern=>error=>error instanceof HttpError&&error.status===400&&pattern.test(error.message);

test("M91 商店問屋 HTTP：原店主配置、進貨及定價提交先於快照",()=>{
  const f=fixture();try{
    const config=f.config();assert.equal(config.wholesaleResult.title,"原版商店");
    assert.deepEqual(config.witness,{actor:1,stock:0,bank:100000});
    const before=f.shelf();
    const bought=f.wholesale("/api/wholesale/buy",owner,{...params,quantity:2,requestId:"m91_wholesale_buy"});
    assert.equal(bought.wholesaleResult.amount,-item.basePrice*2);
    assert.equal(bought.wholesaleResult.replayed,false);
    assert.deepEqual(bought.witness,{actor:1,stock:2,bank:100000-item.basePrice*2});
    assert.deepEqual(f.mapCalls,[[3,false]]);
    assert.equal(f.shelf(),before-2);assert.equal(f.money(1),100000);
    assert.equal(f.count("legacy_inventory_items"),0);
    const clock=f.clockCalls();
    const price=f.store("/api/shop/price",owner,{...params,price:item.basePrice});
    assert.equal(price.playerStoreResult.price,item.basePrice);
    assert.equal(f.clockCalls(),clock);
    assert.equal(viewPlayerStore(f.db,2,1).items[0].price,item.basePrice);
    assert.equal(f.snapshots.length,3);
  }finally{f.db.close();}
});
test("M91 商店問屋 HTTP：真雙帳交易及收據重送、跨帳拒絕不呼叫快照",()=>{
  const f=fixture();try{
    f.config();f.wholesale("/api/wholesale/buy",owner,{...params,quantity:3,requestId:"m91_stock_three"});
    const sellerBank=f.bank(1),buyerMoney=f.money(2);
    const data={...params,quantity:2,payment:"cash",requestId:"m91_store_purchase"};
    const first=f.store("/api/shop/buy",buyer,data);
    const result=first.playerStoreResult;
    assert.equal(result.paid,item.basePrice*4);
    assert.equal(result.cashback,Math.floor(result.paid/10));assert.equal(result.replayed,false);
    assert.equal(f.money(2),buyerMoney-result.paid+result.cashback);
    assert.equal(f.bank(1),sellerBank+result.paid);assert.equal(f.bank(2),100000);
    assert.equal(first.witness.stock,1);
    const row=f.db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=2").get();
    assert.equal(row.durability,item.durability*2);assert.equal(JSON.parse(row.raw_fields_json).length,33);
    const replay=f.store("/api/shop/buy",buyer,data);
    assert.equal(replay.playerStoreResult.replayed,true);assert.equal(replay.playerStoreResult.sourceLine,result.sourceLine);
    assert.equal(f.count("player_shop_sales"),1);assert.equal(f.stock(),1);
    const snaps=f.snapshots.length,bank=f.bank(1),cash=f.money(2);
    assert.throws(()=>f.store("/api/shop/buy",buyer,{...data,quantity:1}),reject(/購物識別碼/));
    assert.throws(()=>f.store("/api/shop/price",buyer,{...params,price:item.basePrice}),reject(/店主/));
    assert.equal(f.snapshots.length,snaps);assert.equal(f.bank(1),bank);assert.equal(f.money(2),cash);
  }finally{f.db.close();}
});
test("M91 商店問屋 HTTP：原地圖拒絕回滾、嚴格清庫確認及預設全退不回補",()=>{
  const f=fixture();try{
    f.config();f.setMap(false);
    const initial=f.shelf(),start=f.bank(1);
    assert.throws(()=>f.wholesale("/api/wholesale/buy",owner,{...params,quantity:2,requestId:"m91_map_denied"}),reject(/沒有原版問屋/));
    assert.equal(f.bank(1),start);assert.equal(f.shelf(),initial);assert.equal(f.stock(),0);
    assert.equal(f.count("wholesale_transactions"),0);assert.equal(f.snapshots.length,1);
    f.setMap(true);f.wholesale("/api/wholesale/buy",owner,{...params,quantity:2,requestId:"m91_return_stock"});
    const before=f.bank(1),snap=f.snapshots.length,maps=f.mapCalls.length;
    assert.throws(()=>f.wholesale("/api/shop/config",owner,{houseId:1,category:"書籍",title:"改類",confirmClear:"true"}),reject(/明確確認/));
    assert.equal(f.stock(),2);assert.equal(f.snapshots.length,snap);
    f.setMap(false);
    const data={...params,requestId:"m91_return_all"};
    const returned=f.wholesale("/api/wholesale/return",owner,data);
    assert.equal(returned.wholesaleResult.quantity,0);assert.equal(returned.wholesaleResult.returned,2);
    assert.equal(returned.wholesaleResult.amount,Math.floor(item.basePrice*2*0.75));
    assert.equal(f.bank(1),before+returned.wholesaleResult.amount);
    assert.equal(f.stock(),0);assert.equal(f.shelf(),initial-2);assert.equal(f.mapCalls.length,maps);
    const replay=f.wholesale("/api/wholesale/return",owner,data);
    assert.equal(replay.wholesaleResult.replayed,true);assert.equal(f.count("wholesale_transactions"),2);
    assert.equal(f.bank(1),before+returned.wholesaleResult.amount);
  }finally{f.db.close();}
});
