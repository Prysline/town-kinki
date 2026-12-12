import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {STAT_KEYS,TOWNS,decodeLegacyText} from "../src/engine.mjs";
import {calendarDay} from "../src/training.mjs";
import {initTownMapTable,storeTownMap} from "../src/town-storage.mjs";
import {initRoadTravelTables} from "../src/road-travel.mjs";
import {initCockroachChallenges} from "../src/event-cockroach.mjs";
import {parseOriginalOnsenConfig} from "../src/onsen-source.mjs";
import {initOnsenTables,activeOnsenVisit,onsenOverview,enterOnsen,leaveOnsen} from "../src/onsen.mjs";
import {createOnsenBoundary} from "../src/onsen-boundary.mjs";
import {HttpError,sendJson} from "../src/http-json.mjs";

const NOW=Date.parse("2026-11-26T04:00:00Z");
const ZONE="Asia/Tokyo";
const config=parseOriginalOnsenConfig(decodeLegacyText(readFileSync(new URL("../../town_ini.cgi",import.meta.url))));
const stats=Object.fromEntries(STAT_KEYS.map(k=>[k,20]));
const user={id:1,username:"alice"},other={id:2,username:"bob"};
const response=()=>({calls:[],writeHead(s,h){this.calls.push([s,h]);},end(v){this.calls.push(JSON.parse(v));}});
const rejects=(fn,status,message)=>assert.throws(fn,e=>e instanceof HttpError&&e.status===status&&e.message===message);
function fixture(MODE="solo"){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(id INTEGER PRIMARY KEY);INSERT INTO users VALUES(1),(2);"+
    "CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,town_id INTEGER NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL,stats_json TEXT NOT NULL,body_energy INTEGER NOT NULL,brain_energy INTEGER NOT NULL,recovered_at INTEGER NOT NULL);"+
    "CREATE TABLE character_events(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE);");
  for(const id of [1,2])db.prepare("INSERT INTO characters VALUES(?,?,?,?,?,?,?,?)")
    .run(id,0,2000000,123456,JSON.stringify(stats),0,0,NOW);
  initTownMapTable(db);initRoadTravelTables(db);initCockroachChallenges(db);initOnsenTables(db);
  const tiles=Array(192).fill("");tiles[0]="温泉";storeTownMap(db,0,{tiles},"web-edited");
  let now=NOW;
  const calls=[],row=id=>db.prepare("SELECT * FROM characters WHERE user_id=?").get(id);
  const getCharacter=id=>{
    calls.push(["character",id]);const r=row(id);
    return r?{townId:r.town_id,money:r.money,bank:r.bank,stats:JSON.parse(r.stats_json),bodyEnergy:r.body_energy,brainEnergy:r.brain_energy,recoveredAt:r.recovered_at}:null;
  };
  // Controlled witness for the unchanged normal snapshot: no resident settlement here.
  const boundary=createOnsenBoundary({db,MODE,GAME_TIMEZONE:ZONE,TOWNS,onsenConfig:config,
    gameNow(){calls.push(["clock",now]);return now;},
    gameTimeOffset(){calls.push(["offset"]);return 123;},
    calendarDay(n,z){calls.push(["day",n,z]);return calendarDay(n,z);},
    getCharacter,activeOnsenVisit,onsenOverview,enterOnsen,leaveOnsen,
    snapshot(u){
      calls.push(["snapshot",u.id,db.isTransaction]);
      return boundary.projectActiveOnsenSnapshot(u,now)??{normalUser:u.id};
    },sendJson,HttpError});
  const rows=()=>({characters:db.prepare("SELECT * FROM characters ORDER BY user_id").all(),visits:db.prepare("SELECT * FROM onsen_visits ORDER BY id").all()});
  return {db,boundary,calls,row,rows,setNow:n=>{now=n;}};
}
const data={bathKey:"futuu",requestId:"m88_bath_1"};
test("M88 入浴邊界：真 SQLite 本人入浴、精確唯讀快照、原時鐘及重送",()=>{
  const {db,boundary,calls,row,rows,setNow}=fixture();
  try{
    assert.equal(boundary.projectActiveOnsenSnapshot(null,NOW),null);
    assert.equal(boundary.projectActiveOnsenSnapshot(user,NOW),null);
    assert.deepEqual(calls,[]);
    const otherBefore=row(2),res=response();
    boundary.handleOnsenEnter(res,user,{...data,userId:2,now:0});
    const visit=activeOnsenVisit(db,1);
    assert.equal(res.calls[0][0],200);
    assert.equal(visit.bathKey,"futuu");
    assert.equal(visit.enteredAt,NOW);
    assert.equal(row(1).money,2000000-visit.entry.fee);
    assert.deepEqual(row(2),otherBefore);
    const expected={mode:"solo",gameTimeMs:NOW,gameTimeZone:ZONE,gameTimeOffsetMs:123,
      user:{username:"單機玩家"},character:res.calls[1].character,onsen:onsenOverview(db,1,config,NOW),
      maxBodyEnergy:visit.entry.maxima.body,maxBrainEnergy:visit.entry.maxima.brain,towns:TOWNS};
    assert.deepEqual(res.calls[1],{...expected,onsenResult:{...visit,replayed:false}});
    assert.equal(expected.character.money,row(1).money);
    assert.deepEqual(calls,[["clock",NOW],["day",NOW,ZONE],["snapshot",1,false],["character",1],["offset"]]);
    const paid=rows();
    setNow(NOW+1000);
    const preview=boundary.projectActiveOnsenSnapshot(user,NOW+1000);
    assert.deepEqual(preview.onsen,onsenOverview(db,1,config,NOW+1000));
    assert.equal(boundary.projectActiveOnsenSnapshot(other,NOW+1000),null);
    assert.deepEqual(rows(),paid);
    const replay=response();boundary.handleOnsenEnter(replay,user,data);
    assert.equal(replay.calls[1].onsenResult.replayed,true);
    assert.deepEqual(rows(),paid);
  }finally{db.close();}
});
test("M88 入浴邊界：浴中原操作例外、多人隔離、出浴回到正常快照與重送",()=>{
  const {db,boundary,calls,rows,setNow}=fixture("multi");
  try{
    const res=response();boundary.handleOnsenEnter(res,user,data);
    const visit=res.calls[1].onsenResult;
    assert.deepEqual(res.calls[1].user,{username:"alice"});
    for(const path of ["/api/solo/time/advance","/api/solo/character/delete"])assert.doesNotThrow(()=>boundary.assertBathResidentAction(user,path));
    for(const path of ["/api/move","/api/work","/api/map/tile"])rejects(()=>boundary.assertBathResidentAction(user,path),409,"目前正在泡溫泉，請先離開浴池");
    assert.doesNotThrow(()=>boundary.assertBathResidentAction(other,"/api/work"));
    const paid=rows(),bad=response();
    setNow(NOW+1000);
    rejects(()=>boundary.handleOnsenLeave(bad,other,{visitId:visit.id}),400,"找不到本人的入浴紀錄");
    assert.deepEqual(bad.calls,[]);assert.deepEqual(rows(),paid);
    calls.length=0;
    const out=response();boundary.handleOnsenLeave(out,user,{visitId:visit.id,now:0});
    assert.equal(out.calls[0][0],200);assert.equal(out.calls[1].normalUser,1);
    assert.equal(out.calls[1].onsenResult.completedAt,NOW+1000);
    assert.equal(activeOnsenVisit(db,1),null);
    assert.deepEqual(calls,[["clock",NOW+1000],["snapshot",1,false]]);
    assert.doesNotThrow(()=>boundary.assertBathResidentAction(user,"/api/work"));
    const closed=rows(),again=response();
    setNow(NOW+2000);boundary.handleOnsenLeave(again,user,{visitId:visit.id});
    assert.equal(again.calls[1].onsenResult.replayed,true);assert.deepEqual(rows(),closed);
  }finally{db.close();}
});
test("M88 入浴邊界：原交易拒絕不呼叫快照、缺角色浴中快照保留原錯誤",()=>{
  const {db,boundary,calls,rows}=fixture();
  try{
    const before=rows(),bad=response();
    rejects(()=>boundary.handleOnsenEnter(bad,user,{...data,bathKey:"invalid"}),400,"未知的原版浴池");
    assert.deepEqual(rows(),before);assert.deepEqual(bad.calls,[]);
    assert.deepEqual(calls,[["clock",NOW],["day",NOW,ZONE]]);
    const ok=response();boundary.handleOnsenEnter(ok,user,data);
    db.prepare("DELETE FROM characters WHERE user_id=1").run();
    const broken=rows();calls.length=0;
    assert.throws(()=>boundary.projectActiveOnsenSnapshot(user,NOW),e=>!(e instanceof HttpError)&&e.message==="入浴角色資料不存在");
    assert.deepEqual(calls,[["character",1]]);assert.deepEqual(rows(),broken);
  }finally{db.close();}
});
