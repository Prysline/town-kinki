import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {settleSnapshotMarkets} from "../src/snapshot-market-rotation.mjs";

const today="2026-12-06",now=1796500000000,zone="Asia/Taipei",actor={townId:3};
const full=["R2","R1","V","販売1","E","C","G","X","W"];
function fixture(cells=full,configured=true){
  const db=new DatabaseSync(":memory:"),trace=[];
  db.exec("CREATE TABLE rotations (name TEXT NOT NULL)");
  const meals=[{key:"meal"}],retailCatalog=[{sku:"r"}],vendingCatalog=[{sku:"v"}],fishingCatalog={bait:[{sku:"b"}]},wholesaleCatalog=[{sku:"w"}];
  const map={configured,cells:cells.map(key=>({key}))};
  const rowNames=()=>db.prepare("SELECT name FROM rotations ORDER BY rowid").all().map(x=>x.name);
  const put=name=>{assert.equal(db.isTransaction,true);trace.push(name);db.prepare("INSERT INTO rotations VALUES(?)").run(name);};
  const read=name=>{assert.equal(db.isTransaction,false);trace.push(name);};
  const deps={db,meals,retailCatalog,vendingCatalog,fishingCatalog,wholesaleCatalog,
    RETAIL_SHOPS:{first:"R1",second:"R2"},VENDING_SYMBOL:"V",EQUIPMENT_SYMBOL:"E",COUPON_SHOP_SYMBOL:"C",GIFT_SHOP_SYMBOL:"G",RECYCLE_SYMBOL:"X",WHOLESALE_SYMBOL:"W",GAME_TIMEZONE:zone,
    ensureDiningRotation(...args){assert.deepEqual(args,[db,meals,today]);put("dining");},
    listedDiningMeals(...args){assert.deepEqual(args,[db,meals]);read("diningRead");return [{key:"meal",stock:3}];},
    publicTownMap(...args){assert.deepEqual(args,[db,3,false]);read("map");return map;},
    ensureRetailDay(...args){assert.deepEqual(args,[db,retailCatalog,today]);put("retail");},
    listRetailStock(d,c,allowed){assert.equal(d,db);assert.equal(c,retailCatalog);read("retailRead");return allowed.map(shop=>({shop,sku:"r"}));},
    ensureVendingRotation(...args){assert.deepEqual(args,[db,vendingCatalog,now,zone]);put("vending");},
    listVendingStock(...args){assert.deepEqual(args,[db,vendingCatalog]);read("vendingRead");return [{sku:"v",stock:2}];},
    retailItemDetails(item){assert.equal(item,vendingCatalog[0]);read("details");return {usage:"supported"};},
    ensureFishingStock(...args){assert.deepEqual(args,[db,fishingCatalog.bait,today]);put("bait");},
    ensureWholesaleDay(...args){assert.deepEqual(args,[db,wholesaleCatalog,today]);put("wholesale");},
    listWholesaleGoods(...args){assert.deepEqual(args,[db,wholesaleCatalog]);read("wholesaleRead");return [{sku:"w"}];}
  };
  return {db,trace,map,deps,rowNames};
}
const run=(f,c=actor)=>settleSnapshotMarkets(f.deps,c,today,now);
const allOrder=["dining","diningRead","map","retail","retailRead","vending","vendingRead","details","bait","wholesale","wholesaleRead"];

test("M54 主狀態市場輪替：原五段交易、地圖門檻、日期時區及貨架投影",()=>{
  const f=fixture();
  try{
    const result=run(f);
    assert.deepEqual(f.trace,allOrder);
    assert.deepEqual(f.rowNames(),["dining","retail","vending","bait","wholesale"]);
    assert.equal(f.db.isTransaction,false);
    assert.equal(result.retailMap,f.map);
    assert.deepEqual(result,{dailyMeals:[{key:"meal",stock:3}],retailMap:f.map,retailAvailable:["first","second"],retailGoods:[{shop:"first",sku:"r"},{shop:"second",sku:"r"}],vendingAvailable:true,vendingGoods:[{sku:"v",stock:2,details:{usage:"supported"}}],equipmentAvailable:true,couponShopAvailable:true,giftShopAvailable:true,recycleAvailable:true,wholesaleAvailable:true,wholesaleGoods:[{sku:"w"}]});
  }finally{f.db.close();}
});
test("M54 主狀態市場輪替：無角色、未設定地圖、選擇性設施不產生額外交易",()=>{
  const f=fixture();
  try{
    const empty={dailyMeals:[],retailMap:null,retailAvailable:[],retailGoods:[],vendingAvailable:false,vendingGoods:[],equipmentAvailable:false,couponShopAvailable:false,giftShopAvailable:false,recycleAvailable:false,wholesaleAvailable:false,wholesaleGoods:[]};
    assert.deepEqual(run(f,null),empty);assert.deepEqual(f.trace,[]);assert.deepEqual(f.rowNames(),[]);
  }finally{f.db.close();}
  const hidden=fixture(full,false);
  try{
    const r=run(hidden);
    assert.deepEqual(hidden.trace,["dining","diningRead","map"]);assert.deepEqual(hidden.rowNames(),["dining"]);
    assert.deepEqual([r.retailAvailable,r.retailGoods,r.vendingAvailable,r.equipmentAvailable,r.couponShopAvailable,r.giftShopAvailable,r.recycleAvailable,r.wholesaleAvailable],[[],[],false,false,false,false,false,false]);
  }finally{hidden.db.close();}
  const selected=fixture(["R2","販売1","G"]);
  try{
    const r=run(selected);
    assert.deepEqual(selected.trace,["dining","diningRead","map","retail","retailRead","bait"]);
    assert.deepEqual(selected.rowNames(),["dining","retail","bait"]);
    assert.deepEqual(r.retailAvailable,["second"]);assert.equal(r.giftShopAvailable,true);assert.equal(r.vendingAvailable,false);assert.equal(r.wholesaleAvailable,false);
  }finally{selected.db.close();}
});
test("M54 主狀態市場輪替：各段失敗僅回滾該段，讀取錯誤與呼叫方交易原樣保留",()=>{
  const methods=["ensureDiningRotation","ensureRetailDay","ensureVendingRotation","ensureFishingStock","ensureWholesaleDay"],names=["dining","retail","vending","bait","wholesale"],err=new Error("rotation failed");
  for(const [i,method] of methods.entries()){
    const f=fixture();
    try{
      const original=f.deps[method];f.deps[method]=(...args)=>{original(...args);throw err;};
      assert.throws(()=>run(f),e=>e===err);
      assert.deepEqual(f.rowNames(),names.slice(0,i));assert.equal(f.db.isTransaction,false);
      assert.deepEqual(f.trace,allOrder.slice(0,allOrder.indexOf(names[i])+1));
    }finally{f.db.close();}
  }
  const readFail=fixture();
  try{
    readFail.deps.listVendingStock=()=>{throw err;};
    assert.throws(()=>run(readFail),e=>e===err);
    assert.deepEqual(readFail.rowNames(),["dining","retail","vending"]);assert.equal(readFail.db.isTransaction,false);
  }finally{readFail.db.close();}
  const caller=fixture();
  try{
    caller.db.exec("BEGIN IMMEDIATE");caller.db.prepare("INSERT INTO rotations VALUES('caller')").run();
    assert.throws(()=>run(caller),/within a transaction/);
    assert.equal(caller.db.isTransaction,true);assert.deepEqual(caller.rowNames(),["caller"]);assert.deepEqual(caller.trace,[]);
    caller.db.exec("ROLLBACK");assert.deepEqual(caller.rowNames(),[]);
  }finally{caller.db.close();}
});
