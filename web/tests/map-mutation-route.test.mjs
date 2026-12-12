import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createMapMutationRoutes} from "../src/routes/map-mutation.mjs";
import {initTownMapTable,readTownMap,storeTownMap,editTownTile} from "../src/town-storage.mjs";
import {createSoloStarterTown,SOLO_STARTER_LAYOUT} from "../src/solo-starter-town.mjs";
import {emptyTownMap} from "../src/town-map.mjs";
import {HttpError,sendJson} from "../src/http-json.mjs";

const response=()=>({calls:[],writeHead(s,h){this.calls.push([s,h]);},end(v){this.calls.push(JSON.parse(v));}});
const rejects=(fn,status,message)=>assert.throws(fn,e=>e instanceof HttpError&&e.status===status&&e.message===message);
function fixture(MODE,character={townId:2}){
  const db=new DatabaseSync(":memory:");
  initTownMapTable(db);
  db.exec("CREATE TABLE houses(id INTEGER PRIMARY KEY,town_id INTEGER NOT NULL)");
  const events=[],user={id:17};
  const routes=createMapMutationRoutes({db,MODE,getCharacter(id){
    events.push(["character",id]);return character;
  },createSoloStarterTown,editTownTile,snapshot(u){
    events.push(["snapshot",u.id,db.isTransaction]);
    return {map:readTownMap(db,character.townId),userId:u.id};
  },sendJson,HttpError});
  const rows=()=>db.prepare("SELECT * FROM town_maps ORDER BY town_id").all();
  return {db,user,routes,events,rows};
}
test("M87 地圖 HTTP adapter：本人城鎮試玩配置、原始格子與來源、禁止覆蓋",()=>{
  const {db,user,routes,events,rows}=fixture("solo");
  try{
    const res=response();
    routes.handleMapStarter(res,user);
    assert.equal(res.calls[0][0],200);
    const map=readTownMap(db,2);
    assert.equal(map.source,"web-solo-starter");
    assert.equal(map.tiles.length,192);
    const expected=emptyTownMap();
    for(const {row,column,symbol} of SOLO_STARTER_LAYOUT)expected[row*16+column]=symbol;
    assert.deepEqual(map.tiles,expected);
    assert.deepEqual(res.calls[1],{map,userId:17,mapStarterResult:{townId:2,placed:SOLO_STARTER_LAYOUT.length,source:"web-solo-starter"}});
    assert.deepEqual(events,[["character",17],["snapshot",17,false]]);
    assert.equal(rows().length,1);
    assert.equal(readTownMap(db,0).configured,false);
    const before=rows(),bad=response();
    rejects(()=>routes.handleMapStarter(bad,user),400,"這座城鎮已有街區配置，不能用試玩配置覆蓋");
    assert.deepEqual(rows(),before);assert.deepEqual(bad.calls,[]);
    assert.equal(events.filter(e=>e[0]==="snapshot").length,1);
    assert.equal(db.isTransaction,false);
  }finally{db.close();}
});
test("M87 地圖 HTTP adapter：原格子編輯、本人城鎮隔離、住宅保護及拒絕回滾",()=>{
  const {db,user,routes,events,rows}=fixture("solo");
  try{
    const other=emptyTownMap();other[0]="駅";storeTownMap(db,0,{tiles:other},"legacy");
    const own=emptyTownMap();own[17]="webhouse_99";storeTownMap(db,2,{tiles:own},"legacy");
    const beforeOther=rows()[0],res=response();
    routes.handleMapTile(res,user,{townId:0,userId:99,row:0,column:0,symbol:"銀行"});
    assert.equal(res.calls[0][0],200);
    assert.deepEqual(res.calls[1],{map:readTownMap(db,2),userId:17});
    assert.equal(readTownMap(db,2).tiles[0],"銀行");
    assert.equal(readTownMap(db,2).source,"web-edited");
    assert.deepEqual(rows()[0],beforeOther);
    const before=rows();
    for(const [data,msg] of [
      [{row:1,column:1,symbol:"銀行"},"房屋已有人持有，不可透過地圖編輯器清除或覆蓋"],
      [{row:12,column:0,symbol:"銀行"},"無效的街區格子位置"],
      [{row:0,column:0,symbol:"../../secret"},"不支援的街區圖示"]
    ]){
      const bad=response();rejects(()=>routes.handleMapTile(bad,user,data),400,msg);
      assert.deepEqual(rows(),before);assert.deepEqual(bad.calls,[]);assert.equal(db.isTransaction,false);
    }
    assert.equal(events.filter(e=>e[0]==="snapshot").length,1);
    routes.handleMapTile(response(),user,{row:0,column:0,symbol:""});
    assert.equal(readTownMap(db,2).tiles[0],"");
    assert.equal(readTownMap(db,2).tiles[17],"webhouse_99");
  }finally{db.close();}
});
test("M87 地圖 HTTP adapter：多人模式先拒絕、無角色拒絕、既有住宅初始化保護",()=>{
  for(const [MODE,character,starterStatus,starterMsg,tileStatus,tileMsg] of [
    ["multi",null,403,"只有單機模式可以建立試玩街區",403,"多人模式只能由伺服器管理員匯入街區地圖"],
    ["solo",null,409,"請先建立角色",409,"請先建立角色"]
  ]){
    const {db,user,routes,events,rows}=fixture(MODE,character);
    try{
      const a=response(),b=response();
      rejects(()=>routes.handleMapStarter(a,user),starterStatus,starterMsg);
      rejects(()=>routes.handleMapTile(b,user,{}),tileStatus,tileMsg);
      assert.deepEqual(rows(),[]);assert.deepEqual(a.calls,[]);assert.deepEqual(b.calls,[]);
      assert.deepEqual(events,MODE==="multi"?[]:[["character",17],["character",17]]);
    }finally{db.close();}
  }
  const {db,user,routes,events,rows}=fixture("solo");
  try{
    db.prepare("INSERT INTO houses VALUES(?,?)").run(99,2);
    const res=response();
    rejects(()=>routes.handleMapStarter(res,user),400,"這座城鎮已有住宅，不能初始化試玩街區");
    assert.deepEqual(rows(),[]);assert.deepEqual(res.calls,[]);assert.deepEqual(events,[["character",17]]);
    assert.equal(db.isTransaction,false);
  }finally{db.close();}
});
