import test from "node:test";
import {createHealthcareRoutes} from "../src/routes/healthcare.mjs";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {initLegacyInventoryTables} from "../src/legacy-inventory.mjs";
import {initRetailTables} from "../src/retail.mjs";
import {
  ITEM_SLOT_LIMIT,SAME_ITEM_LIMIT,DAY_MS,parseLegacyInsurance,initInventoryTables,
  inventoryOverview,hasActiveHealthInsurance,listInsurancePurchases,buyHealthInsurance
} from "../src/inventory.mjs";

const NOW=1700000000000;
function source(price="10000",days="30",unit="日") {
  const row=Array(34).fill("0");
  row[0]="日用品";row[1]="健康保険";row[17]=price;
  row[21]=days;row[22]=unit;
  return "原版商品欄位\n"+row.join("<>")+"\n";
}
const insurance=parseLegacyInsurance(source());
function setup() {
  const db=new DatabaseSync(":memory:");
  db.exec([
    "PRAGMA foreign_keys=ON;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY);",
    "CREATE TABLE characters(id INTEGER PRIMARY KEY,user_id INTEGER UNIQUE NOT NULL REFERENCES users(id),money INTEGER NOT NULL);",
    "INSERT INTO users(id) VALUES(1),(2);",
    "INSERT INTO characters(user_id,money) VALUES(1,100000),(2,50000);"
  ].join("\n"));
  initInventoryTables(db);
  return db;
}
function buy(db,quantity=1,requestId="insurance-001",userId=1,now=NOW) {
  return buyHealthInsurance(db,userId,insurance,quantity,requestId,now);
}

test("原版商品資料解析使用正確的日用品、保險名稱、價格及耐久欄位",()=>{
  assert.deepEqual(insurance,{
    key:"health-insurance",category:"日用品",originalName:"健康保険",
    name:"健康保險",price:10000,days:30,unit:"日",maxQuantity:5
  });
  assert.equal(ITEM_SLOT_LIMIT,25);
  assert.equal(SAME_ITEM_LIMIT,5);
  assert.equal(DAY_MS,86400000);
  assert.throws(()=>parseLegacyInsurance(source("0")),/價錢/);
  assert.throws(()=>parseLegacyInsurance(source("-1")),/價錢/);
  assert.throws(()=>parseLegacyInsurance(source("10000","0")),/耐久天數/);
  assert.throws(()=>parseLegacyInsurance(source("10000","30","回")),/耐久格式/);
  assert.throws(()=>parseLegacyInsurance(source()+source().split("\n")[1]),/唯一辨識/);
});

test("健康保險購買以現金扣款、原版三十日為有效期限並儲存稽核紀錄",()=>{
  const db=setup();
  try {
    assert.equal(hasActiveHealthInsurance(db,1,insurance,NOW),false);
    const receipt=buy(db,1,"insurance-001");
    assert.deepEqual(receipt,{
      paid:10000,quantity:1,activeUntil:NOW+30*DAY_MS,replayed:false
    });
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,90000);
    const status=inventoryOverview(db,1,insurance,NOW);
    assert.equal(status.active,true);
    assert.equal(status.remainingDays,30);
    assert.equal(status.price,10000);
    assert.equal(status.maxSlots,25);
    assert.equal(status.activeUntil,NOW+30*DAY_MS);
    assert.equal(hasActiveHealthInsurance(db,1,insurance,NOW+30*DAY_MS-1),true);
    assert.equal(hasActiveHealthInsurance(db,1,insurance,NOW+30*DAY_MS),false);
    assert.deepEqual(listInsurancePurchases(db,1).map(x=>x.quantity),[1]);
    assert.equal(listInsurancePurchases(db,2).length,0);
  } finally {db.close();}
});

test("相同 requestId 只結算一次，即使重新送出也不得再次扣款或延長期限",()=>{
  const db=setup();
  try {
    const first=buy(db,2,"same-request-A",1,NOW);
    const duplicate=buy(db,2,"same-request-A",1,NOW+DAY_MS);
    assert.equal(duplicate.replayed,true);
    assert.equal(duplicate.paid,20000);
    assert.equal(duplicate.activeUntil,first.activeUntil);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,80000);
    assert.equal(listInsurancePurchases(db,1).length,1);
    assert.throws(()=>buy(db,1,"same-request-A"),/不同操作/);
    assert.equal(listInsurancePurchases(db,1).length,1);
  } finally {db.close();}
});

test("保險可續購並累加剩餘有效日數，但有效耐久不得超過原版五份上限",()=>{
  const db=setup();
  try {
    buy(db,2,"ins-two-001",1,NOW);
    const second=buy(db,3,"ins-three-002",1,NOW+DAY_MS);
    assert.equal(second.paid,30000);
    assert.equal(second.activeUntil,NOW+(2+3)*30*DAY_MS);
    assert.equal(inventoryOverview(db,1,insurance,NOW+DAY_MS).remainingDays,149);
    const before=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    assert.throws(()=>buy(db,1,"ins-extra-003",1,NOW+DAY_MS),/5 份/);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,before);
    assert.equal(listInsurancePurchases(db,1).length,2);
    assert.equal(inventoryOverview(db,1,insurance,NOW+(2+3)*30*DAY_MS).active,false);
    const renewed=buy(db,1,"ins-renew-004",1,NOW+(2+3)*30*DAY_MS);
    assert.equal(renewed.activeUntil,NOW+180*DAY_MS);
  } finally {db.close();}
});

test("購買數量與金額資料只能由伺服器原版商品計算，拒絕造假資料或超量",()=>{
  const db=setup();
  try {
    for(const quantity of [0,6,0.1,-1,"1",null]) {
      assert.throws(()=>buy(db,quantity,"bad-quantity-01"),/購買數量/);
    }
    for(const requestId of ["x","bad id","",null]){
      assert.throws(()=>buy(db,1,requestId),/識別碼/);
    }
    assert.throws(()=>buy(db,1,"safe-req-0001",3),/建立角色/);
    assert.throws(()=>buyHealthInsurance(db,1,{...insurance,key:"forged"},1,
      "safe-req-0001",NOW),/不支援/);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,100000);
    assert.equal(listInsurancePurchases(db,1).length,0);
  } finally {db.close();}
});

test("費用不足整筆回滾；先修正資金後相同請求識別碼仍可重新購買",()=>{
  const db=setup();
  try {
    db.prepare("UPDATE characters SET money=999 WHERE user_id=1").run();
    assert.throws(()=>buy(db,1,"no-money-001"),/現金不足/);
    assert.equal(listInsurancePurchases(db,1).length,0);
    assert.equal(inventoryOverview(db,1,insurance,NOW).active,false);
    db.prepare("UPDATE characters SET money=12000 WHERE user_id=1").run();
    const receipt=buy(db,1,"no-money-001");
    assert.equal(receipt.paid,10000);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,2000);
  } finally {db.close();}
});

test("多人帳號資料完全隔離，包括相同請求識別碼也不能跨帳號去重",()=>{
  const db=setup();
  try {
    buy(db,1,"shared-key-01",1,NOW);
    buy(db,3,"shared-key-01",2,NOW);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,90000);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=2").get().money,20000);
    assert.equal(inventoryOverview(db,1,insurance,NOW).remainingDays,30);
    assert.equal(inventoryOverview(db,2,insurance,NOW).remainingDays,90);
    assert.equal(listInsurancePurchases(db,1).length,1);
    assert.equal(listInsurancePurchases(db,2).length,1);
    assert.equal(buy(db,3,"shared-key-01",2,NOW).replayed,true);
  } finally {db.close();}
});

test("升級舊 Web 資料庫不重設角色金錢、保險有效期或購買歷史",()=>{
  const db=setup();
  try {
    buy(db,1,"upgrade-key-01",1,NOW);
    initInventoryTables(db);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,90000);
    assert.equal(inventoryOverview(db,1,insurance,NOW).active,true);
    assert.equal(listInsurancePurchases(db,1).length,1);
    assert.equal(listInsurancePurchases(db,1,1).length,1);
  } finally {db.close();}
});


test("舊版百貨已購入的真實 33 欄健康保險可被醫院辨識，續購不重複計算原有效期",()=>{
  const db=setup();try{
    initRetailTables(db);
    const raw=Array(33).fill("0");
    raw[0]="日用品";raw[1]="健康保険";raw[9]="無";
    raw[21]="30";raw[22]="日";raw[30]=String(NOW/1000);
    db.prepare([
      "INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,",
      "effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json)",
      "VALUES(?,?,?,?,?,?,?,?,?,?,?)"
    ].join(" ")).run(1,"__web_retail__",1000001,"日用品","健康保険",
      "無",30,"日",NOW/1000,0,JSON.stringify(raw));
    db.prepare([
      "INSERT INTO retail_purchases(user_id,shop,sku,name,paid,source_line,request_id,created_at)",
      "VALUES(1,'depart1','legacy-356','健康保険',30000,1000001,?,?)"
    ].join(" ")).run("retail_insurance_seed",NOW);
    assert.equal(hasActiveHealthInsurance(db,1,insurance,NOW),true);
    assert.equal(inventoryOverview(db,1,insurance,NOW).remainingDays,30);
    assert.equal(inventoryOverview(db,1,insurance,NOW).activeUntil,NOW+30*DAY_MS);
    const direct=buy(db,2,"insurance_retail_merge",1,NOW);
    assert.equal(direct.activeUntil,NOW+90*DAY_MS);
    assert.equal(inventoryOverview(db,1,insurance,NOW).remainingDays,90);
    assert.equal(inventoryOverview(db,1,insurance,NOW+DAY_MS).remainingDays,89);
    assert.throws(()=>buy(db,3,"insurance_retail_over",1,NOW),/5 份/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM inventory_purchases WHERE user_id=1").get().n,1);
  }finally{db.close();}
});

test("完整 33 欄若沒有本人百貨交易流水，仍不能自行獲得醫療保險",()=>{
  const db=setup();try{
    initRetailTables(db);
    const raw=Array(33).fill("0");
    raw[0]="日用品";raw[1]="健康保険";raw[9]="無";
    raw[21]="30";raw[22]="日";raw[30]=String(NOW/1000);
    db.prepare([
      "INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,",
      "effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json)",
      "VALUES(?,?,?,?,?,?,?,?,?,?,?)"
    ].join(" ")).run(1,"__web_retail__",1000001,"日用品","健康保険",
      "無",30,"日",NOW/1000,0,JSON.stringify(raw));
    assert.equal(hasActiveHealthInsurance(db,1,insurance,NOW),false);
  }finally{db.close();}
});

test("同名偽造或內容不一致的百貨保險不能取得醫院折扣",()=>{
  const db=setup();try{
    initRetailTables(db);
    const raw=Array(33).fill("0");
    raw[0]="日用品";raw[1]="健康保険";raw[9]="無";
    raw[21]="60";raw[22]="日";raw[30]=String(NOW/1000);
    db.prepare([
      "INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,",
      "effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json)",
      "VALUES(?,?,?,?,?,?,?,?,?,?,?)"
    ].join(" ")).run(1,"__web_retail__",1000001,"日用品","健康保険",
      "無",30,"日",NOW/1000,0,JSON.stringify(raw));
    db.prepare([
      "INSERT INTO retail_purchases(user_id,shop,sku,name,paid,source_line,request_id,created_at)",
      "VALUES(1,'depart1','legacy-356','健康保険',30000,1000001,?,?)"
    ].join(" ")).run("retail_insurance_seed",NOW);
    assert.equal(hasActiveHealthInsurance(db,1,insurance,NOW),false);
  }finally{db.close();}
});

test("醫療 HTTP adapter 依本人保險權威與共用角色交易，保留原扣款及回應順序",()=>{
  const db=setup();try{
    db.exec("ALTER TABLE characters ADD COLUMN health_index INTEGER NOT NULL DEFAULT -71");
    const calls=[];let clock=NOW;
    class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}
    const response={};
    const read=id=>db.prepare("SELECT money,health_index AS healthIndex FROM characters WHERE user_id=?").get(id);
    const {handleHospitalTreat,handleInsuranceBuy}=createHealthcareRoutes({
      db,insuranceItem:insurance,
      gameNow:()=>{calls.push("clock");return clock;},
      // Controlled adapter fixture: real SQLite, original treatment and insurance
      // cores; production mutateCharacter remains exercised by server.test.mjs.
      mutateCharacter:(id,operation)=>{
        calls.push("mutate:"+id);db.exec("BEGIN IMMEDIATE");
        try{
          const result=operation(read(id));
          db.prepare("UPDATE characters SET money=?,health_index=? WHERE user_id=?").run(result.character.money,result.character.healthIndex,id);
          db.exec("COMMIT");calls.push("commit");return result;
        }catch(error){db.exec("ROLLBACK");calls.push("rollback");throw error;}
      },
      snapshot:user=>{assert.equal(db.isTransaction,false);calls.push("snapshot:"+user.id);return read(user.id);},
      sendJson:(res,status,value)=>{assert.equal(res,response);assert.equal(status,200);calls.push("response");return value;},HttpError
    });
    const purchase={quantity:1,requestId:"adapter_health_insurance",userId:2};
    const bought=handleInsuranceBuy(response,{id:1},purchase);
    assert.equal(bought.money,90000);assert.equal(bought.insuranceResult.paid,10000);
    assert.equal(hasActiveHealthInsurance(db,1,insurance,NOW),true);
    assert.equal(hasActiveHealthInsurance(db,2,insurance,NOW),false);
    assert.deepEqual(calls.splice(0),["clock","snapshot:1","response"]);
    assert.equal(handleInsuranceBuy(response,{id:1},purchase).insuranceResult.replayed,true);
    assert.deepEqual(calls.splice(0),["clock","snapshot:1","response"]);
    assert.equal(listInsurancePurchases(db,1).length,1);
    const treated=handleHospitalTreat(response,{id:1});
    assert.deepEqual(treated.hospitalResult,{paid:Math.floor(64000/3),previousDisease:"腦瘤"});
    assert.equal(treated.money,90000-Math.floor(64000/3));assert.equal(treated.healthIndex,50);
    assert.deepEqual(calls.splice(0),["clock","mutate:1","commit","snapshot:1","response"]);
    assert.throws(()=>handleHospitalTreat(response,{id:2}),e=>e instanceof HttpError&&e.status===400&&/現金不足/.test(e.message));
    assert.deepEqual(calls.splice(0),["clock","mutate:2","rollback"]);
    assert.equal(read(2).money,50000);assert.equal(read(2).healthIndex,-71);
    db.prepare("UPDATE characters SET money=100000,health_index=-71 WHERE user_id=1").run();
    clock=NOW+30*DAY_MS;
    const expired=handleHospitalTreat(response,{id:1});
    assert.deepEqual(expired.hospitalResult,{paid:64000,previousDisease:"腦瘤"});
    assert.equal(expired.money,36000);assert.equal(expired.healthIndex,50);
    assert.deepEqual(calls.splice(0),["clock","mutate:1","commit","snapshot:1","response"]);
    assert.throws(()=>handleInsuranceBuy(response,{id:2},{...purchase,quantity:0}),e=>e instanceof HttpError&&e.status===400&&/購買數量/.test(e.message));
    assert.deepEqual(calls.splice(0),["clock"]);
    assert.equal(listInsurancePurchases(db,2).length,0);
  }finally{db.close();}
});
