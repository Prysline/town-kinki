import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {DAY_MS,parseLegacyInsurance,initInventoryTables,insuranceCoverage,inventoryOverview,hasActiveHealthInsurance,listInsurancePurchases,buyHealthInsurance} from "../src/inventory.mjs";
import {initRetailTables} from "../src/retail.mjs";
const now=1700000000000;
const insurance=parseLegacyInsurance(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url),"utf8"));
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE characters(id INTEGER PRIMARY KEY,user_id INTEGER UNIQUE NOT NULL REFERENCES users(id),money INTEGER NOT NULL); INSERT INTO users VALUES(1),(2); INSERT INTO characters(user_id,money) VALUES(1,100000),(2,100000);");
  initInventoryTables(db);
  const changes=()=>db.prepare("SELECT total_changes() AS n").get().n;
  function seed({id=1,line,start=now,days=30,receipt=true,receiptUser=id,shop="depart1",rawDays=days,originalId="__web_retail__"}){
    const raw=Array(33).fill("0");raw[0]="日用品";raw[1]="健康保険";raw[9]="無";raw[21]=String(rawDays);raw[22]="日";raw[30]=String(start/1000);
    db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id,originalId,line,"日用品","健康保険","無",days,"日",start/1000,0,JSON.stringify(raw));
    if(receipt)db.prepare("INSERT INTO retail_purchases(user_id,shop,sku,name,paid,source_line,request_id,created_at) VALUES(?,?,?,?,?,?,?,?)").run(receiptUser,shop,"legacy-356","健康保険",10000,line,"fixture-ins-"+line,start);
  }
  return {db,changes,seed};
}
test("M103 保險讀模型：缺舊百貨表、本人直購、有效期邊界與唯讀",()=>{
  const f=fixture();try{
    assert.deepEqual(insuranceCoverage(f.db,1,now),{activeUntil:null,remainingMs:0,lastPurchasedAt:null});
    const receipt=buyHealthInsurance(f.db,1,insurance,1,"m103-direct",now);
    assert.equal(receipt.activeUntil,now+30*DAY_MS);
    const before=f.changes();
    assert.equal(inventoryOverview(f.db,1,insurance,now).remainingDays,30);
    assert.equal(hasActiveHealthInsurance(f.db,1,insurance,receipt.activeUntil-1),true);
    assert.deepEqual(insuranceCoverage(f.db,1,receipt.activeUntil),{activeUntil:null,remainingMs:0,lastPurchasedAt:now});
    assert.equal(hasActiveHealthInsurance(f.db,2,insurance,now),false);
    assert.equal(listInsurancePurchases(f.db,1).length,1);assert.equal(listInsurancePurchases(f.db,2).length,0);
    assert.throws(()=>insuranceCoverage(f.db,0,now),/玩家帳號/);
    assert.throws(()=>insuranceCoverage(f.db,1,-1),/購買時間/);
    assert.equal(f.changes(),before);
  }finally{f.db.close();}
});
test("M103 保險讀模型：舊百貨本人流水、33欄一致性及非本人排除",()=>{
  const f=fixture();try{
    initRetailTables(f.db);
    f.seed({line:1000001,receipt:false});
    f.seed({line:1000002,receiptUser:2});
    f.seed({line:1000003,rawDays:60});
    f.seed({line:1000004,originalId:"fixture-legacy"});
    assert.equal(insuranceCoverage(f.db,1,now).activeUntil,null);
    f.seed({line:1000005,shop:"depart2"});
    const before=f.changes();
    assert.deepEqual(insuranceCoverage(f.db,1,now),{activeUntil:now+30*DAY_MS,remainingMs:30*DAY_MS,lastPurchasedAt:now});
    assert.equal(insuranceCoverage(f.db,2,now).activeUntil,null);
    assert.equal(f.changes(),before);
  }finally{f.db.close();}
});
test("M103 保險讀模型：原最晚期限而非相加、續購與原購買紀錄權威",()=>{
  const f=fixture();try{
    initRetailTables(f.db);
    f.seed({line:1000001,start:now-DAY_MS});
    f.seed({line:1000002,start:now});
    assert.equal(insuranceCoverage(f.db,1,now).remainingMs,30*DAY_MS);
    const receipt=buyHealthInsurance(f.db,1,insurance,2,"m103-renew",now);
    assert.equal(receipt.activeUntil,now+90*DAY_MS);
    const before=f.changes();
    assert.deepEqual(insuranceCoverage(f.db,1,now),{activeUntil:receipt.activeUntil,remainingMs:90*DAY_MS,lastPurchasedAt:now});
    assert.equal(inventoryOverview(f.db,1,insurance,now).canBuy,true);
    assert.equal(listInsurancePurchases(f.db,1)[0].quantity,2);
    assert.equal(f.changes(),before);
  }finally{f.db.close();}
});
