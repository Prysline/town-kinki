import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {STAT_KEYS} from "../src/engine.mjs";
import {initBankTables} from "../src/banking.mjs";
import {initCLeagueTables,cLeagueOverview,trainCLeague,playCLeague,C_SEASON_MS} from "../src/c-league.mjs";
import {sendJson,HttpError} from "../src/http-json.mjs";
import {createCLeagueRoutes} from "../src/routes/c-league.mjs";

const reject=(status,pattern)=>error=>error instanceof HttpError&&error.status===status&&pattern.test(error.message);
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); INSERT INTO users VALUES(1),(2),(3); CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),name TEXT,money INTEGER,bank INTEGER,kpoint INTEGER,stats_json TEXT,body_energy INTEGER,brain_energy INTEGER);");
  initBankTables(db);initCLeagueTables(db);
  const insert=db.prepare("INSERT INTO characters VALUES(?,?,?,?,?,?,?,?)");
  for(const id of [1,2])insert.run(id,"居民"+id,1000000,100000,0,JSON.stringify(Object.fromEntries(STAT_KEYS.map(k=>[k,100]))),100,100);
  const actor=id=>({...db.prepare("SELECT * FROM characters WHERE user_id=?").get(id)});
  let now=1000000;
  const trace=[],snapshots=[];
  const routes=createCLeagueRoutes({db,getCharacter:id=>db.prepare("SELECT * FROM characters WHERE user_id=?").get(id),
    cLeagueOverview,trainCLeague,playCLeague,gameNow:()=>{trace.push("clock");return now;},
    calendarDay:(time,zone)=>{assert.equal(time,now);assert.equal(zone,"Asia/Tokyo");trace.push("day");return "2026-11-25";},
    GAME_TIMEZONE:"Asia/Tokyo",snapshot:user=>{
      db.exec("BEGIN IMMEDIATE; COMMIT");
      trace.push("snapshot");
      const witness={id:user.id,money:actor(user.id).money,season:cLeagueOverview(db,user.id,now,{activate:false}).season};
      snapshots.push(witness);return {witness};
    },sendJson,HttpError});
  function request(path,id,data){
    const responses=[],res={writeHead(status,headers){responses.push([status,headers]);},end(body){responses.push(JSON.parse(body));}};
    if(path==="open")routes.handleCLeagueOpen(res,{id},data);
    else routes.handleCLeagueMutation("/api/c-league/"+path,res,{id},data);
    assert.deepEqual(responses[0],[200,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}]);
    assert.equal(responses.length,2);return responses[1];
  }
  return {db,actor,trace,snapshots,request,setNow:value=>{now=value;}};
}
test("M97 C 聯賽 HTTP：明確進入才啟動及跨季結算，拒絕不取時鐘",()=>{
  const f=fixture();try{
    assert.equal(cLeagueOverview(f.db,1,1000000,{activate:false}).started,false);
    assert.throws(()=>f.request("open",3,{requestId:"open"}),reject(409,/建立居民/));
    assert.throws(()=>f.request("open",1,{requestId:"bad",actor:2}),reject(400,/格式/));
    assert.throws(()=>f.request("open",1,{requestId:"?"}),reject(400,/格式/));
    assert.deepEqual(f.trace,[]);
    const opened=f.request("open",1,{requestId:"open"});assert.deepEqual(opened.cLeagueResult,{season:1});
    assert.equal(opened.witness.id,1);assert.deepEqual(f.trace,["clock","snapshot"]);
    f.setNow(1000000+C_SEASON_MS);
    assert.deepEqual(f.request("open",1,{requestId:"next"}).cLeagueResult,{season:2});
    assert.deepEqual(f.trace,["clock","snapshot","clock","snapshot"]);
  }finally{f.db.close();}
});
test("M97 C 聯賽 HTTP：培育本人資產及重送，拒絕與交易回滾不取快照",()=>{
  const f=fixture();try{
    const other=f.actor(2);
    const data={requestId:"train",name:"培育",transfers:{kenkou:1}};
    const result=f.request("train",1,data);assert.equal(result.cLeagueResult.cost,10000);
    assert.equal(result.cLeagueResult.character.userId,1);assert.equal(result.witness.money,990000);
    assert.equal(JSON.parse(f.actor(1).stats_json).kenkou,99);
    assert.equal(f.request("train",1,data).cLeagueResult.replayed,true);
    const paid=f.actor(1);assert.equal(paid.money,990000);
    assert.throws(()=>f.request("train",1,{...data,requestId:"bad",userId:2}),reject(400,/格式/));
    f.db.exec("CREATE TRIGGER fail_m97_train BEFORE INSERT ON c_league_requests BEGIN SELECT RAISE(ABORT,'forced'); END;");
    assert.throws(()=>f.request("train",1,{...data,requestId:"late"}),reject(400,/forced/));
    assert.deepEqual(f.actor(1),paid);assert.deepEqual(f.actor(2),other);assert.equal(f.snapshots.length,2);
    assert.deepEqual(f.trace,["clock","day","snapshot","clock","day","snapshot","clock","day","clock","day"]);
  }finally{f.db.close();}
});
test("M97 C 聯賽 HTTP：零能力原戰鬥、本人獎金與冷卻重送",()=>{
  const f=fixture();try{
    f.request("train",1,{requestId:"zero",name:"零能力"});
    const before=f.actor(1),other=f.actor(2);
    const a=f.request("play",1,{requestId:"match"});
    assert.equal(a.cLeagueResult.outcome,"win");assert.equal(a.cLeagueResult.mimic,true);
    assert.equal(a.cLeagueResult.reward,100);assert.equal(a.witness.money,before.money+100);
    assert.equal(f.request("play",1,{requestId:"match"}).cLeagueResult.replayed,true);
    assert.throws(()=>f.request("play",1,{requestId:"new"}),reject(400,/間隔/));
    assert.throws(()=>f.request("play",1,{requestId:"fake",opponentId:2}),reject(400,/格式/));
    assert.equal(f.actor(1).money,before.money+100);assert.deepEqual(f.actor(2),other);
    assert.equal(f.snapshots.length,3);
    assert.equal(cLeagueOverview(f.db,1,1000000,{activate:false}).record.wins,1);
  }finally{f.db.close();}
});
