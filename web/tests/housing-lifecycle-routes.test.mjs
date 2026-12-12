import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {parseHouseCatalog,initHousingTables,buildHouse,sellHouse,renameHouse,listHouses,listHouseEvents} from "../src/housing.mjs";
import {initTownMapTable,storeTownMap,readTownMap} from "../src/town-storage.mjs";
import {emptyTownMap} from "../src/town-map.mjs";
import {initBankTables,bankLedger} from "../src/banking.mjs";
import {HttpError,sendJson} from "../src/http-json.mjs";
import {createHousingLifecycleRoutes} from "../src/routes/housing-lifecycle.mjs";

const houseCatalog=parseHouseCatalog(
  readFileSync(new URL("../../town_ini.cgi",import.meta.url),"utf8"),
  readFileSync(new URL("../../command.pl",import.meta.url),"utf8"));
const image="house/kamakura.gif",owner={id:1},other={id:2},now=123456;
const buildOptions={row:0,column:1,image,interiorRank:3,payment:"bank"};
const reject=pattern=>error=>error instanceof HttpError&&error.status===400&&pattern.test(error.message);

function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec([
    "PRAGMA foreign_keys=ON;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT NOT NULL);",
    "CREATE TABLE characters(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),name TEXT NOT NULL,town_id INTEGER NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL);",
    "INSERT INTO users(id,username) VALUES(1,'player1'),(2,'player2');",
    "INSERT INTO characters(user_id,name,town_id,money,bank) VALUES(1,'甲',3,100000000,100000000),(2,'乙',3,100000000,100000000);"
  ].join("\n"));
  initTownMapTable(db);initHousingTables(db);initBankTables(db);
  const tiles=emptyTownMap();tiles[0]="空地";tiles[1]="空地2";tiles[2]="空地3";tiles[3]="銀行";
  storeTownMap(db,3,{tiles},"web-edited");
  const balances=id=>db.prepare("SELECT money,bank FROM characters WHERE user_id=?").get(id);
  const tile=column=>readTownMap(db,3).tiles[column];
  const snapshots=[];let clockCalls=0;
  const routes=createHousingLifecycleRoutes({db,houseCatalog,buildHouse,sellHouse,renameHouse,
    gameNow:()=>{clockCalls++;return now;},
    snapshot:user=>{db.exec("BEGIN IMMEDIATE; COMMIT");const value={actor:user.id,balances:balances(user.id),houses:listHouses(db,user.id),tiles:[tile(0),tile(1),tile(2)],events:listHouseEvents(db,user.id)};snapshots.push(value);return {witness:value};},sendJson,HttpError});
  function request(handler,user,data){
    const calls=[];const res={writeHead(status,headers){calls.push([status,headers]);},end(body){calls.push(JSON.parse(body));}};
    routes[handler](res,user,data);
    assert.deepEqual(calls[0],[200,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}]);
    assert.equal(calls.length,2);return calls[1];
  }
  return {db,balances,tile,snapshots,clockCalls:()=>clockCalls,
    build:(user,data)=>request("handleHouseBuild",user,data),
    sell:(user,data)=>request("handleHouseSell",user,data),
    rename:(user,data)=>request("handleHouseRename",user,data)};
}
test("M92 一般住宅 HTTP：原銀行付款與地圖所有權提交先於快照、改名不讀時鐘",()=>{
  const f=fixture();try{
    const built=f.build(owner,{...buildOptions,price:1,userId:2});
    const id=built.houseResult.houseId;
    assert.equal(built.houseResult.quote.total,6500000);
    assert.deepEqual(built.witness.balances,{money:100000000,bank:93500000});
    assert.equal(built.witness.houses[0].ownerUserId,1);
    assert.equal(built.witness.houses[0].builtAt,now);
    assert.equal(built.witness.tiles[1],"webhouse_"+id+"=空地2");
    assert.equal(built.witness.events[0].action,"built");
    assert.equal(bankLedger(f.db,1)[0].debit,6500000);
    assert.equal(f.clockCalls(),1);
    const renamed=f.rename(owner,{houseId:id,name:" 小小住宅 ",userId:2});
    assert.deepEqual(Object.keys(renamed),["witness"]);
    assert.equal(renamed.witness.houses[0].name,"小小住宅");
    assert.equal(f.clockCalls(),1);assert.equal(f.snapshots.length,2);
    assert.deepEqual({...f.balances(2)},{money:100000000,bank:100000000});
  }finally{f.db.close();}
});
test("M92 一般住宅 HTTP：原售屋僅退地價、精確還原空地及舊識別碼拒絕",()=>{
  const f=fixture();try{
    const first=f.build(owner,buildOptions).houseResult.houseId;
    const sold=f.sell(owner,{houseId:first,refund:999999999});
    assert.equal(sold.houseSaleResult.refund,5000000);
    assert.equal(sold.houseSaleResult.originalPlot,"空地2");
    assert.deepEqual(sold.witness.houses,[]);
    assert.equal(sold.witness.tiles[1],"空地2");
    assert.deepEqual(sold.witness.balances,{money:105000000,bank:93500000});
    assert.deepEqual(sold.witness.events.map(x=>[x.action,x.amount]),[["sold",5000000],["built",6500000]]);
    const second=f.build(owner,{...buildOptions,column:2,payment:"cash"}).houseResult.houseId;
    assert.notEqual(second,first);
    const before=f.balances(1),n=f.snapshots.length;
    assert.throws(()=>f.sell(owner,{houseId:first}),reject(/可能已出售/));
    assert.deepEqual(f.balances(1),before);assert.equal(f.snapshots.length,n);
    assert.equal(f.tile(2),"webhouse_"+second+"=空地3");
  }finally{f.db.close();}
});
test("M92 一般住宅 HTTP：原跨帳與錯誤地圖拒絕、交易回滾不呼叫快照",()=>{
  const f=fixture();try{
    const id=f.build(owner,{...buildOptions,payment:"cash"}).houseResult.houseId;
    const before=f.balances(1),otherBefore=f.balances(2),n=f.snapshots.length;
    assert.throws(()=>f.build(other,{...buildOptions,payment:"cash"}),reject(/不是可建造/));
    assert.throws(()=>f.rename(other,{houseId:id,name:"竄改"}),reject(/找不到你擁有/));
    assert.throws(()=>f.rename(owner,{houseId:id,name:"<img>"}),reject(/有效字元/));
    assert.throws(()=>f.sell(other,{houseId:id}),reject(/找不到你擁有/));
    const map=readTownMap(f.db,3),tiles=[...map.tiles];tiles[1]="42_1=空地";
    storeTownMap(f.db,3,{...map,tiles},"legacy-import");
    assert.throws(()=>f.sell(owner,{houseId:id}),reject(/資料不一致/));
    assert.equal(f.tile(1),"42_1=空地");
    assert.deepEqual(f.balances(1),before);assert.deepEqual(f.balances(2),otherBefore);
    assert.equal(listHouses(f.db,1).length,1);assert.equal(listHouseEvents(f.db,1).length,1);
    assert.equal(f.snapshots.length,n);
    f.db.exec("BEGIN IMMEDIATE; COMMIT");
  }finally{f.db.close();}
});
