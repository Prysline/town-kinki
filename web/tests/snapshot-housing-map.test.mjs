import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {parseHouseCatalog,initHousingTables,buildHouse,renameHouse,remodelHouse,sellHouse,listHouses,getHouseSaleQuote} from "../src/housing.mjs";
import {initTownMapTable,storeTownMap,readTownMap,publicTownMap} from "../src/town-storage.mjs";
import {emptyTownMap} from "../src/town-map.mjs";
import {initBankTables} from "../src/banking.mjs";
import {projectSnapshotHousingMap} from "../src/snapshot-housing-map.mjs";

const houseCatalog=parseHouseCatalog(readFileSync(new URL("../../town_ini.cgi",import.meta.url),"utf8"),readFileSync(new URL("../../command.pl",import.meta.url),"utf8"));
const small="house/kamakura.gif",large="house/house_1.gif",options={image:small,interiorRank:3,payment:"cash"};
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT NOT NULL); CREATE TABLE characters(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),name TEXT NOT NULL,town_id INTEGER NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL); INSERT INTO users VALUES(1,'alice'),(2,'bob'); INSERT INTO characters(user_id,name,town_id,money,bank) VALUES(1,'甲',3,100000000,100000000),(2,'乙',3,100000000,100000000);");
  initTownMapTable(db);initHousingTables(db);initBankTables(db);
  for(const town of [2,3]){const tiles=emptyTownMap();tiles[0]="空地";tiles[1]="空地2";storeTownMap(db,town,{tiles},"web-edited");}
  const changes=()=>db.prepare("SELECT total_changes() AS n").get().n;
  const project=(id,town,MODE="multi")=>projectSnapshotHousingMap({db,listHouses,getHouseSaleQuote,houseCatalog,publicTownMap,MODE},{id},{townId:town});
  return {db,changes,project};
}
test("M100 住宅地圖快照：本人跨城持有與所在城鎮公開住宅分離、原出售報價",()=>{
  const f=fixture();try{
    const one=buildHouse(f.db,houseCatalog,1,{row:0,column:0},options,1000).houseId;
    const two=buildHouse(f.db,houseCatalog,2,{row:0,column:1},options,1100).houseId;
    f.db.prepare("UPDATE characters SET town_id=2 WHERE user_id=1").run();
    // The current Web product permits only one normal house per actor.
    assert.throws(()=>buildHouse(f.db,houseCatalog,1,{row:0,column:0},options,1200),/目前僅支援建造第一筆一般住宅/);
    // Controlled projection-only fixture: seed an additional already-held row via
    // a third actor's legitimate build, then assign its ownership in SQLite.
    // This is not a supported player acquisition or a legacy-save import.
    f.db.exec("INSERT INTO users VALUES(3,'fixture-third'); INSERT INTO characters(user_id,name,town_id,money,bank) VALUES(3,'丙',2,100000000,100000000);");
    const distant=buildHouse(f.db,houseCatalog,3,{row:0,column:0},options,1200).houseId;
    assert.equal(f.db.prepare("UPDATE houses SET owner_user_id=1 WHERE id=? AND owner_user_id=3").run(distant).changes,1);
    const before=f.changes(),result=f.project(1,2);
    assert.deepEqual(result.ownedHouses.map(h=>[h.id,h.townId,h.saleRefund]),[[one,3,5000000],[distant,2,10000000]]);
    assert.deepEqual(result.townHouses.map(h=>h.id),[distant]);assert.equal(result.map.townId,2);
    const other=f.project(2,3);
    assert.deepEqual(other.ownedHouses.map(h=>h.id),[two]);assert.deepEqual(other.townHouses.map(h=>h.id),[one,two]);
    assert.equal(other.map.editable,false);assert.deepEqual(other.map.palette,[]);
    assert.equal(f.changes(),before);
  }finally{f.db.close();}
});
test("M100 住宅地圖快照：真改名改裝與出售、地圖原識別及唯讀資料",()=>{
  const f=fixture();try{
    const id=buildHouse(f.db,houseCatalog,1,{row:0,column:0},options,1000).houseId;
    renameHouse(f.db,1,id,"小小住宅");remodelHouse(f.db,houseCatalog,1,id,{image:large,interiorRank:null},2000);
    const before=f.changes(),result=f.project(1,3,"solo"),cell=result.map.cells[0];
    assert.equal(cell.raw,"webhouse_"+id+"=空地");assert.equal(cell.label,"小小住宅（屋主：甲）");
    assert.equal(cell.image,large);assert.equal(cell.category,"house");assert.equal(cell.houseId,id);
    assert.equal(result.map.editable,true);assert.ok(result.map.palette.length>0);
    assert.equal(f.changes(),before);assert.equal(readTownMap(f.db,3).tiles[0],cell.raw);
    sellHouse(f.db,houseCatalog,1,id,3000);
    const sold=f.project(1,3);assert.deepEqual(sold.ownedHouses,[]);assert.deepEqual(sold.townHouses,[]);
    assert.equal(sold.map.cells[0].raw,"空地");assert.equal(sold.map.cells[0].houseId,undefined);
  }finally{f.db.close();}
});
test("M100 住宅地圖快照：原地圖識別不符不覆蓋、匿名無角色不讀取",()=>{
  const f=fixture();try{
    const id=buildHouse(f.db,houseCatalog,1,{row:0,column:0},options,1000).houseId;
    const map=readTownMap(f.db,3),tiles=[...map.tiles];tiles[0]="42_1=空地";storeTownMap(f.db,3,{...map,tiles},"legacy-import");
    const before=f.changes(),raw=publicTownMap(f.db,3,false),result=f.project(1,3);
    assert.equal(result.ownedHouses[0].id,id);assert.equal(result.townHouses[0].id,id);
    assert.deepEqual(result.map.cells[0],raw.cells[0]);assert.equal(f.changes(),before);
    const forbidden=()=>{throw Error("must not read");};
    const deps={db:f.db,listHouses:forbidden,getHouseSaleQuote:forbidden,houseCatalog,publicTownMap:forbidden,MODE:"multi"};
    assert.deepEqual(projectSnapshotHousingMap(deps,null,null),{ownedHouses:[],townHouses:[],map:null});
    assert.deepEqual(projectSnapshotHousingMap(deps,{id:1},null),{ownedHouses:[],townHouses:[],map:null});
  }finally{f.db.close();}
});
