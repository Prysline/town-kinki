import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {parseHouseCatalog,initHousingTables,buildHouse,remodelHouse,listHouses,listHouseEvents,listHouseRemodelEvents} from "../src/housing.mjs";
import {initTownMapTable,storeTownMap,readTownMap} from "../src/town-storage.mjs";
import {emptyTownMap} from "../src/town-map.mjs";
import {initBankTables} from "../src/banking.mjs";
import {sendJson,HttpError} from "../src/http-json.mjs";
import {createHousingLifecycleRoutes} from "../src/routes/housing-lifecycle.mjs";

const houseCatalog=parseHouseCatalog(readFileSync(new URL("../../town_ini.cgi",import.meta.url),"utf8"),
  readFileSync(new URL("../../command.pl",import.meta.url),"utf8"));
const small="house/kamakura.gif",large="house/house_1.gif",now=2000;
const reject=pattern=>error=>error instanceof HttpError&&error.status===400&&pattern.test(error.message);
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec(["PRAGMA foreign_keys=ON;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT NOT NULL);",
    "CREATE TABLE characters(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),name TEXT NOT NULL,town_id INTEGER NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL);",
    "INSERT INTO users VALUES(1,'owner'),(2,'other');",
    "INSERT INTO characters(user_id,name,town_id,money,bank) VALUES(1,'甲',3,100000000,100000000),(2,'乙',3,100000000,100000000);"].join("\n"));
  initTownMapTable(db);initHousingTables(db);initBankTables(db);
  const tiles=emptyTownMap();tiles[0]="空地";storeTownMap(db,3,{tiles},"web-edited");
  const id=buildHouse(db,houseCatalog,1,{row:0,column:0},{image:small,interiorRank:3,payment:"cash"},1000).houseId;
  const balances=user=>({...db.prepare("SELECT money,bank FROM characters WHERE user_id=?").get(user)});
  const state=()=>({balance:balances(1),house:listHouses(db,1)[0],history:listHouseRemodelEvents(db,1),events:listHouseEvents(db,1),tile:readTownMap(db,3).tiles[0]});
  let clocks=0;const snapshots=[];
  const {handleHouseRemodel}=createHousingLifecycleRoutes({db,houseCatalog,remodelHouse,gameNow:()=>{clocks++;return now;},
    snapshot:user=>{db.exec("BEGIN IMMEDIATE; COMMIT");const witness={actor:user.id,...state()};snapshots.push(witness);return {witness};},sendJson,HttpError});
  function request(user,data){
    const out=[],res={writeHead(status,headers){out.push([status,headers]);},end(body){out.push(JSON.parse(body));}};
    handleHouseRemodel(res,{id:user},data);
    assert.deepEqual(out[0],[200,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}]);
    assert.equal(out.length,2);return out[1];
  }
  return {db,id,state,balances,request,snapshots,clocks:()=>clocks};
}
test("M98 住宅改裝 HTTP：真外觀費用、本人及提交後快照，不變更土地識別",()=>{
  const f=fixture();try{
    const before=f.state(),other=f.balances(2);
    const result=f.request(1,{houseId:f.id,image:large,interiorRank:null,userId:2,amount:1});
    assert.equal(result.houseRemodelResult.houseId,f.id);assert.equal(result.houseRemodelResult.quote.total,1600000);
    assert.equal(result.witness.actor,1);assert.equal(result.witness.balance.money,before.balance.money-1600000);
    assert.equal(result.witness.balance.bank,before.balance.bank);assert.equal(result.witness.house.image,large);
    assert.equal(result.witness.house.interiorRank,3);assert.equal(result.witness.house.purchasePrice,before.house.purchasePrice);
    assert.equal(result.witness.tile,before.tile);assert.deepEqual(result.witness.events,before.events);
    assert.equal(result.witness.history[0].occurredAt,now);assert.equal(result.witness.history[0].amount,1600000);
    assert.deepEqual(f.balances(2),other);assert.equal(f.clocks(),1);assert.equal(f.snapshots.length,1);
  }finally{f.db.close();}
});
test("M98 住宅改裝 HTTP：原室內升降級均付完整選定等級費用",()=>{
  const f=fixture();try{
    const before=f.state();
    const up=f.request(1,{houseId:f.id,image:null,interiorRank:0});
    const down=f.request(1,{houseId:f.id,image:null,interiorRank:2});
    assert.equal(up.houseRemodelResult.quote.total,12000000);assert.equal(down.houseRemodelResult.quote.total,4000000);
    assert.equal(down.witness.balance.money,before.balance.money-16000000);
    assert.equal(down.witness.house.image,small);assert.equal(down.witness.house.interiorRank,2);
    assert.equal(down.witness.tile,before.tile);assert.deepEqual(down.witness.history.map(x=>x.newInteriorRank),[2,0]);
    assert.equal(f.clocks(),2);assert.equal(f.snapshots.length,2);
  }finally{f.db.close();}
});
test("M98 住宅改裝 HTTP：越權、無效、晚期寫入失敗及地圖不一致均回滾",()=>{
  const f=fixture();try{
    const before=f.state(),other=f.balances(2),valid={houseId:f.id,image:large,interiorRank:null};
    assert.throws(()=>f.request(2,{...valid,userId:1}),reject(/找不到你擁有/));
    assert.throws(()=>f.request(1,{...valid,image:"unknown"}),reject(/外觀/));
    f.db.exec("CREATE TRIGGER fail_m98_remodel BEFORE INSERT ON house_remodel_events BEGIN SELECT RAISE(ABORT,'forced remodel'); END;");
    assert.throws(()=>f.request(1,valid),reject(/forced remodel/));assert.deepEqual(f.state(),before);
    f.db.exec("DROP TRIGGER fail_m98_remodel");
    const map=readTownMap(f.db,3),tiles=[...map.tiles];tiles[0]="42_1=空地";storeTownMap(f.db,3,{...map,tiles},"legacy-import");
    const broken=f.state();assert.throws(()=>f.request(1,valid),reject(/資料不一致/));
    assert.deepEqual(f.state(),broken);assert.deepEqual(f.balances(2),other);
    assert.equal(f.clocks(),4);assert.equal(f.snapshots.length,0);f.db.exec("BEGIN IMMEDIATE; COMMIT");
  }finally{f.db.close();}
});
