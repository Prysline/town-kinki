import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createGameClock,advanceSoloClock,soloOffset} from "../src/solo-clock.mjs";
import {createSoloTimeRoute} from "../src/routes/solo-time.mjs";

class HttpError extends Error { constructor(status,message){super(message);this.status=status;} }
const user={id:7},res={};
const run=(fixture,preset="5m")=>fixture.handle(res,user,{preset});
function fixture(MODE="solo"){
  const db=new DatabaseSync(":memory:"),trace=[];
  const clock=createGameClock(db,MODE);
  const deps={db,MODE,HttpError,getCharacter(id){assert.equal(id,7);trace.push("character");return {id};},
    gameNow(){trace.push("now");return clock.gameNow();},
    getCockroachChallenge(d,id,now){assert.equal(d,db);assert.equal(id,7);assert.ok(Number.isSafeInteger(now));trace.push("challenge");return null;},
    advanceSoloClock(d,preset){assert.equal(d,db);trace.push("advance");return advanceSoloClock(d,preset);},
    snapshot(actor){assert.equal(actor,user);assert.equal(db.isTransaction,false);trace.push("snapshot");return {offset:clock.gameTimeOffset()};},
    sendJson(response,status,value){assert.equal(response,res);assert.equal(status,200);trace.push("send");return value;}
  };
  return {db,trace,clock,deps,handle:(...args)=>createSoloTimeRoute(deps)(...args)};
}
test("M56 共用遊戲時鐘：單機持久偏移、重新組裝與多人真實時間隔離",()=>{
  const solo=new DatabaseSync(":memory:"),multi=new DatabaseSync(":memory:");
  try{
    const s=createGameClock(solo,"solo"),m=createGameClock(multi,"multi");
    assert.equal(s.gameTimeOffset(),0);assert.equal(m.gameTimeOffset(),0);
    assert.equal(multi.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='solo_clock'").get().n,0);
    advanceSoloClock(solo,"30m");
    const before=Date.now(),soloTime=s.gameNow(),multiTime=m.gameNow(),after=Date.now();
    assert.ok(soloTime>=before+1800000&&soloTime<=after+1800000);
    assert.ok(multiTime>=before&&multiTime<=after);
    assert.equal(createGameClock(solo,"solo").gameTimeOffset(),1800000);
    assert.equal(m.gameTimeOffset(),0);
    assert.equal(multi.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='solo_clock'").get().n,0);
  }finally{solo.close();multi.close();}
});
test("M56 快轉路由：多人、缺角色、限時事件及無效步長保留拒絕順序",()=>{
  const multi=fixture("multi"),solo=fixture();
  try{
    assert.throws(()=>run(multi),e=>e.status===403&&e.message==="只有單機模式可以快轉時間");
    assert.deepEqual(multi.trace,[]);
    solo.deps.getCharacter=id=>{assert.equal(id,7);solo.trace.push("character");return null;};
    assert.throws(()=>run(solo),e=>e.status===409&&e.message==="請先建立角色");
    assert.deepEqual(solo.trace,["character"]);assert.equal(soloOffset(solo.db),0);
    solo.deps.getCharacter=id=>{assert.equal(id,7);solo.trace.push("character");return {id};};
    solo.deps.getCockroachChallenge=()=>{solo.trace.push("challenge");return {status:"active"};};
    solo.trace.length=0;
    assert.throws(()=>run(solo),e=>e.status===409&&e.message==="限時事件進行中，請先處理或等待結束再快轉");
    assert.deepEqual(solo.trace,["character","now","challenge"]);assert.equal(soloOffset(solo.db),0);
    solo.deps.getCockroachChallenge=()=>{solo.trace.push("challenge");return {status:"expired"};};
    solo.trace.length=0;
    assert.throws(()=>run(solo,"999h"),e=>e.status===400&&e.message==="不支援的單機快轉時間");
    assert.deepEqual(solo.trace,["character","now","challenge","advance"]);assert.equal(soloOffset(solo.db),0);
  }finally{multi.db.close();solo.db.close();}
});
test("M56 快轉路由：先提交真 SQLite 時鐘再組裝主狀態，後段例外不回滾",()=>{
  const f=fixture();
  try{
    const result=run(f);
    assert.deepEqual(f.trace,["character","now","challenge","advance","snapshot","send"]);
    assert.equal(result.offset,300000);
    assert.equal(result.timeAdvance.advancedMs,300000);
    assert.equal(result.timeAdvance.offsetMs,300000);
    assert.equal(soloOffset(f.db),300000);
    const error=new Error("snapshot failure");
    f.deps.snapshot=()=>{assert.equal(f.db.isTransaction,false);f.trace.push("snapshot");throw error;};
    f.trace.length=0;
    assert.throws(()=>run(f),e=>e===error);
    assert.deepEqual(f.trace,["character","now","challenge","advance","snapshot"]);
    assert.equal(soloOffset(f.db),600000);
    assert.equal(f.db.isTransaction,false);
  }finally{f.db.close();}
});
