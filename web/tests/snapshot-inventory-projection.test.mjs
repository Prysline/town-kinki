import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {decodeLegacyText,createCharacterData} from "../src/engine.mjs";
import {parseLegacyInsurance,initInventoryTables,inventoryOverview,hasActiveHealthInsurance,listInsurancePurchases,buyHealthInsurance,DAY_MS} from "../src/inventory.mjs";
import {initLegacyItemUseTables} from "../src/legacy-item-use.mjs";
import {listLegacyInventoryItems} from "../src/legacy-inventory.mjs";
import {inventorySlotUsage} from "../src/inventory-life.mjs";
import {retailItemDetails} from "../src/retail.mjs";
import {getTreatmentQuote} from "../src/health.mjs";
import {projectSnapshotInventory} from "../src/snapshot-inventory-projection.mjs";

const now=1700000000000;
const insuranceItem=parseLegacyInsurance(decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url))));
const user={id:1};
const keys=["hospital","insurance","insurancePurchases","legacyInventory","inventoryCapacity"];
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),money INTEGER NOT NULL); INSERT INTO users VALUES(1),(2); INSERT INTO characters VALUES(1,1000000),(2,1000000)");
  initInventoryTables(db);initLegacyItemUseTables(db);
  return db;
}
function add(db,{id=1,line,category="飲料",name="物品",unit="回",durability=1,purchased=now/1000,remaining=null}){
  const raw=Array(33).fill("0");
  raw[0]=category;raw[1]=name;raw[9]="無";raw[21]=String(durability);raw[22]=unit;raw[23]="3";raw[30]=String(purchased);
  db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id,"__web_retail__",line,category,name,"無",durability,unit,purchased,0,JSON.stringify(raw));
  if(remaining!==null)db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(?,?,?,?)").run(id,line,remaining,now-60000);
}
const deps=db=>({db,getTreatmentQuote,hasActiveHealthInsurance,inventoryOverview,insuranceItem,listInsurancePurchases,listLegacyInventoryItems,retailItemDetails,inventorySlotUsage});
test("M64 主狀態背包：真 SQLite 保險到期、物品可見性、容量、帳號隔離與唯讀",()=>{
  const db=fixture();
  try{
    const receipt=buyHealthInsurance(db,1,insuranceItem,1,"m64-insurance",now);
    add(db,{line:1,name:"可用物品"});
    add(db,{line:2,name:"耗盡冷卻",remaining:0});
    add(db,{line:3,name:"到期日制",unit:"日",purchased:now/1000-86400});
    add(db,{line:4,category:"ギフト",name:"本人禮品"});
    add(db,{line:5,category:"ギフト商品",name:"收到禮品"});
    add(db,{id:2,line:1,name:"另一玩家"});
    const player=createCharacterData("居民","other",now),before=structuredClone(player);
    const changes=db.prepare("SELECT total_changes() AS n").get().n;
    const p=projectSnapshotInventory(deps(db),user,player,now);
    assert.deepEqual(Object.keys(p),keys);
    assert.deepEqual(p.hospital,getTreatmentQuote(player,true));assert.equal(p.insurance.active,true);
    assert.equal(p.insurance.activeUntil,receipt.activeUntil);
    assert.deepEqual(p.insurancePurchases,listInsurancePurchases(db,1));
    assert.deepEqual(p.legacyInventory,listLegacyInventoryItems(db,1,50,retailItemDetails,now));
    assert.deepEqual(p.legacyInventory.map(x=>x.sourceLine),[1,2,4,5]);
    assert.equal(p.legacyInventory[1].remaining,0);assert.equal(p.legacyInventory[1].removeAt,now+120001);
    assert.deepEqual(p.inventoryCapacity,{general:{used:1,limit:25},purchasedGift:{used:1,limit:10},receivedGift:{used:1,limit:10}});
    const expiry=projectSnapshotInventory(deps(db),user,player,receipt.activeUntil);
    assert.equal(expiry.insurance.active,false);assert.deepEqual(expiry.hospital,getTreatmentQuote(player,false));
    const other=projectSnapshotInventory(deps(db),{id:2},player,now);
    assert.equal(other.insurance.active,false);assert.deepEqual(other.insurancePurchases,[]);
    assert.deepEqual(other.legacyInventory.map(x=>x.name),["另一玩家"]);
    assert.equal(db.prepare("SELECT total_changes() AS n").get().n,changes);
    assert.deepEqual(player,before);
  }finally{db.close();}
});
test("M64 主狀態背包：受控超量 fixture 保留顯示 50 筆與完整有效格數兩個原契約",()=>{
  const db=fixture();
  try{
    // Deliberately over-capacity archived fixture, not a legal player acquisition.
    for(let line=1;line<=52;line++)add(db,{line,name:"物品"+line});
    const p=projectSnapshotInventory(deps(db),user,createCharacterData("居民","other",now),now);
    assert.deepEqual(p.legacyInventory.map(x=>x.sourceLine),Array.from({length:50},(_,i)=>i+1));
    assert.equal(p.inventoryCapacity.general.used,52);assert.equal(p.inventoryCapacity.general.limit,25);
    assert.equal(db.prepare("SELECT count(*) AS n FROM legacy_inventory_items").get().n,52);
  }finally{db.close();}
});
test("M64 主狀態背包：原查詢次序、參數、無角色空值及拒絕後不續查",()=>{
  const db={},player={},trace=[],result={};
  const d={db,insuranceItem,retailItemDetails,
    hasActiveHealthInsurance:(...args)=>{assert.deepEqual(args,[db,1,insuranceItem,now]);trace.push("coverage");return true;},
    getTreatmentQuote:(...args)=>{assert.deepEqual(args,[player,true]);trace.push("quote");return result;},
    inventoryOverview:(...args)=>{assert.deepEqual(args,[db,1,insuranceItem,now]);trace.push("insurance");return result;},
    listInsurancePurchases:(...args)=>{assert.deepEqual(args,[db,1]);trace.push("purchases");return result;},
    listLegacyInventoryItems:(...args)=>{assert.deepEqual(args,[db,1,50,retailItemDetails,now]);trace.push("items");return result;},
    inventorySlotUsage:(...args)=>{assert.deepEqual(args,[db,1,now]);trace.push("capacity");return result;}};
  const p=projectSnapshotInventory(d,user,player,now);
  assert.deepEqual(trace,["coverage","quote","insurance","purchases","items","capacity"]);
  assert.deepEqual(Object.values(p),keys.map(()=>result));trace.length=0;
  assert.deepEqual(projectSnapshotInventory(d,null,null,now),{hospital:null,insurance:null,insurancePurchases:[],legacyInventory:[],inventoryCapacity:null});
  assert.deepEqual(trace,[]);
  const error=new Error("原查詢拒絕");
  assert.throws(()=>projectSnapshotInventory({...d,listInsurancePurchases:()=>{throw error;}},user,player,now),e=>e===error);
  assert.deepEqual(trace,["coverage","quote","insurance"]);
});
