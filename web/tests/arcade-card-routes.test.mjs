import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {decodeLegacyText} from "../src/engine.mjs";
import {initTownMapTable,storeTownMap} from "../src/town-storage.mjs";
import {parseOriginalArcadeHighLow,initArcadeHighLowTables,playArcadeHighLow} from "../src/arcade-highlow.mjs";
import {parseOriginalArcadeDonuts,initArcadeDonutTables,playArcadeDonut} from "../src/arcade-donuts.mjs";
import {createArcadeCardRoutes} from "../src/routes/arcade-card.mjs";
import {sendJson,HttpError} from "../src/http-json.mjs";
const original=name=>decodeLegacyText(readFileSync(new URL("../../"+name,import.meta.url)));
const args=[original("gamerand.cgi"),original("donut.cgi"),original("town_ini.cgi")];
const arcadeHighLowSource=parseOriginalArcadeHighLow(...args);
const arcadeDonutsSource=parseOriginalArcadeDonuts(...args);
const NOW=Date.parse("2026-11-21T10:00:00Z");
const reject=pattern=>e=>e instanceof HttpError&&e.status===400&&pattern.test(e.message);
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec(["PRAGMA foreign_keys=ON;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY);",
    "CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,town_id INTEGER NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL);",
    "INSERT INTO users(id) VALUES(1),(2);",
    "INSERT INTO characters VALUES(1,0,5000000,89000),(2,1,5000000,78000);"].join("\n"));
  initTownMapTable(db);
  const tiles=Array(192).fill("");tiles[0]="ゲーセン";
  storeTownMap(db,0,{tiles},"web-edited");
  initArcadeHighLowTables(db);initArcadeDonutTables(db);
  let now=NOW,clocks=0,draws=0;
  const samples=[];
  const randomIndex=()=>{draws++;return 0;};
  const wrap=fn=>(db,id,source,options)=>fn(db,id,source,{...options,randomIndex});
  const cash=id=>({...db.prepare("SELECT money,bank FROM characters WHERE user_id=?").get(id)});
  const count=table=>db.prepare("SELECT COUNT(*) n FROM "+table).get().n;
  const routes=createArcadeCardRoutes({db,arcadeHighLowSource,arcadeDonutsSource,
    playArcadeHighLow:wrap(playArcadeHighLow),playArcadeDonut:wrap(playArcadeDonut),
    gameNow:()=>{clocks++;return now;},snapshot:user=>{
      db.exec("BEGIN IMMEDIATE; COMMIT");
      const witness={actor:user.id,...cash(user.id),high:count("arcade_highlow_rounds"),donut:count("arcade_donut_rounds")};
      samples.push(witness);return {witness};
    },sendJson,HttpError});
  function call(handler,id,data){
    let status,body;
    routes[handler]({writeHead(code){status=code;},end(value){body=JSON.parse(value);}},{id},data);
    assert.equal(status,200);return body;
  }
  return {db,samples,cash,clocks:()=>clocks,draws:()=>draws,setNow:v=>{now=v;},
    high:(id,data)=>call("handleArcadeHighLow",id,data),donut:(id,data)=>call("handleArcadeDonut",id,data)};
}
test("M95 卡牌 HTTP：High／Low 原玩家、時間、提交後快照及重送不再扣發",()=>{
  const f=fixture();try{
    const input={guess:"hi",requestId:"m95_high_first",userId:2,now:1,randomIndex:4};
    const first=f.high(1,input);
    assert.equal(first.arcadeHighLowResult.playedAt,NOW);
    assert.equal(first.arcadeHighLowResult.drawnCard,1);
    assert.equal(first.arcadeHighLowResult.delta,10000);
    assert.deepEqual(first.witness,{actor:1,money:5010000,bank:89000,high:1,donut:0});
    const repeat=f.high(1,input);
    assert.equal(repeat.arcadeHighLowResult.replayed,true);
    assert.deepEqual(repeat.witness,first.witness);
    assert.equal(f.draws(),1);assert.equal(f.clocks(),2);
    assert.deepEqual(f.cash(2),{money:5000000,bank:78000});
  }finally{f.db.close();}
});
test("M95 卡牌 HTTP：原三種 Donuts 各自結算、同碼重送及冷卻",()=>{
  const f=fixture();try{
    for(const [mode,delta] of [["donus",10000],["donus2",20000],["donus3",100000]]){
      const input={mode,requestId:"m95_"+mode};
      const first=f.donut(1,input);
      assert.equal(first.arcadeDonutResult.delta,delta);
      assert.equal(first.arcadeDonutResult.playedAt,NOW);
      const repeat=f.donut(1,input);
      assert.equal(repeat.arcadeDonutResult.replayed,true);
      assert.deepEqual(repeat.witness,first.witness);
    }
    assert.deepEqual(f.cash(1),{money:5130000,bank:89000});
    f.setNow(NOW+4999);
    assert.throws(()=>f.donut(1,{mode:"donus",requestId:"m95_donus_early"}),reject(/冷卻/));
    assert.equal(f.samples.length,6);assert.equal(f.draws(),3);assert.equal(f.clocks(),7);
    assert.equal(f.samples.at(-1).donut,3);
  }finally{f.db.close();}
});
test("M95 卡牌 HTTP：無遊樂中心與同碼改猜測／模式拒絕，不呼叫快照",()=>{
  const f=fixture();try{
    assert.throws(()=>f.high(2,{guess:"hi",requestId:"m95_far_high"}),reject(/遊樂中心/));
    assert.throws(()=>f.donut(2,{mode:"donus",requestId:"m95_far_donut"}),reject(/遊樂中心/));
    f.high(1,{guess:"hi",requestId:"m95_high_conflict"});
    f.donut(1,{mode:"donus",requestId:"m95_donut_conflict"});
    const balance=f.cash(1);
    assert.throws(()=>f.high(1,{guess:"low",requestId:"m95_high_conflict"}),reject(/不可更改猜測/));
    assert.throws(()=>f.donut(1,{mode:"donus2",requestId:"m95_donut_conflict"}),reject(/不可更換模式/));
    assert.deepEqual(f.cash(1),balance);
    assert.equal(f.samples.length,2);assert.equal(f.draws(),2);assert.equal(f.clocks(),6);
    f.db.exec("BEGIN IMMEDIATE; COMMIT");
  }finally{f.db.close();}
});
