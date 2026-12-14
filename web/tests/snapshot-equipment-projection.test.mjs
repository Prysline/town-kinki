import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {decodeLegacyText} from "../src/engine.mjs";
import {parseLegacyEquipmentCatalog,initEquipmentTables,listEquipmentItems,listEquipmentTransactions,buyEquipment,equipEquipment,sellEquipment,forgeEquipment} from "../src/equipment.mjs";
import {projectSnapshotEquipment} from "../src/snapshot-equipment-projection.mjs";

const catalog=parseLegacyEquipmentCatalog(decodeLegacyText(readFileSync(new URL("../../dat_dir/soubi.cgi",import.meta.url))));
const now=1700000000000;
const opts=requestId=>({requestId,now,hasBuilding:()=>true});
const deps=db=>({db,listEquipmentItems,listEquipmentTransactions});
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),money INTEGER NOT NULL,town_id INTEGER NOT NULL); INSERT INTO users VALUES(1),(2); INSERT INTO characters VALUES(1,1000000,0),(2,1000000,0)");
  initEquipmentTables(db);
  return db;
}

test("M67 裝備主狀態：原商品目錄、建築可見與無角色空值獨立",()=>{
  const db=fixture();
  try{
    const d=deps(db),p={};
    const available=projectSnapshotEquipment(d,{id:1},p,true,catalog);
    assert.deepEqual(Object.keys(available),["equipmentAvailable","equipmentGoods","equipmentItems","equipmentTransactions"]);
    assert.equal(available.equipmentGoods,catalog);
    assert.equal(available.equipmentGoods.length,27);
    assert.equal(available.equipmentGoods[0].name,"HBの鉛筆");
    assert.deepEqual(projectSnapshotEquipment(d,null,null,false,catalog),{equipmentAvailable:false,equipmentGoods:[],equipmentItems:[],equipmentTransactions:[]});
    assert.deepEqual(projectSnapshotEquipment(d,null,null,true,catalog),{equipmentAvailable:true,equipmentGoods:catalog,equipmentItems:[],equipmentTransactions:[]});
  }finally{db.close();}
});

test("M67 裝備主狀態：真 SQLite 換裝鍛造出售、無建築仍見本人倉庫與唯讀歷史",()=>{
  const db=fixture();
  try{
    const a=buyEquipment(db,1,catalog,{sku:catalog[0].sku,...opts("m67_buy_a")});
    const b=buyEquipment(db,1,catalog,{sku:catalog[1].sku,...opts("m67_buy_b")});
    equipEquipment(db,1,{itemId:a.itemId,...opts("m67_equip_a")});
    forgeEquipment(db,1,{itemId:a.itemId,powerUp:1,usesUp:3,...opts("m67_forge_a")});
    sellEquipment(db,1,catalog,{itemId:b.itemId,...opts("m67_sell_b")});
    buyEquipment(db,2,catalog,{sku:catalog[1].sku,...opts("m67_other_buy")});
    const before=db.prepare("SELECT total_changes() AS n").get().n;
    const d=deps(db),p={};
    const own=projectSnapshotEquipment(d,{id:1},p,false,catalog);
    assert.equal(own.equipmentAvailable,false);
    assert.deepEqual(own.equipmentGoods,[]);
    assert.deepEqual(own.equipmentItems,listEquipmentItems(db,1));
    assert.deepEqual(own.equipmentItems.map(i=>[i.id,i.status]),[[a.itemId,"equipped"]]);
    assert.equal(own.equipmentItems[0].power,catalog[0].power+1);
    assert.deepEqual(own.equipmentTransactions,listEquipmentTransactions(db,1));
    assert.equal(own.equipmentTransactions.length,5);
    const other=projectSnapshotEquipment(d,{id:2},p,true,catalog);
    assert.equal(other.equipmentItems.length,1);
    assert.notEqual(other.equipmentItems[0].id,a.itemId);
    assert.equal(other.equipmentTransactions.length,1);
    assert.equal(db.prepare("SELECT total_changes() AS n").get().n,before);
  }finally{db.close();}
});

test("M67 裝備主狀態：原查詢次序及20筆交易歷史上限、例外不續查",()=>{
  const db=fixture();
  try{
    const insert=db.prepare("INSERT INTO equipment_transactions(user_id,request_id,action,sku,item_id,name,amount,created_at) VALUES(?,?,?,?,?,?,?,?)");
    for(let i=1;i<=22;i++)insert.run(1,"m67_history_"+i,"buy","sku",i,"name",-i,now+i);
    insert.run(2,"m67_history_other","buy","sku",99,"other",-99,now);
    const trace=[],items=[];
    const d={db,listEquipmentItems:(...args)=>{assert.deepEqual(args,[db,1]);trace.push("items");return items;},listEquipmentTransactions:(...args)=>{assert.deepEqual(args,[db,1]);trace.push("history");return listEquipmentTransactions(...args);}};
    assert.equal(projectSnapshotEquipment(d,null,null,false,catalog).equipmentTransactions.length,0);
    assert.deepEqual(trace,[]);
    const result=projectSnapshotEquipment(d,{id:1},{},true,catalog);
    assert.equal(result.equipmentItems,items);
    assert.deepEqual(result.equipmentTransactions.map(t=>t.amount),Array.from({length:20},(_,i)=>i-22));
    assert.deepEqual(trace,["items","history"]);
    trace.length=0;
    const error=new Error("原倉庫查詢拒絕");
    assert.throws(()=>projectSnapshotEquipment({...d,listEquipmentItems:()=>{throw error;}},{id:1},{},false,catalog),e=>e===error);
    assert.deepEqual(trace,[]);
  }finally{db.close();}
});
