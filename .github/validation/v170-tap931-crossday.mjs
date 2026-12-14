
import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {pathToFileURL} from "node:url";
import {DatabaseSync} from "node:sqlite";
const root=process.env.TOWN_TARGET_WEB;
assert.ok(root);
const {settleDailyIllnessEvent}=await import(pathToFileURL(join(root,"src/events.mjs")));
const {advanceSoloClock,gameTimestamp}=await import(pathToFileURL(join(root,"src/solo-clock.mjs")));
const {calendarDay}=await import(pathToFileURL(join(root,"src/training.mjs")));
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const defaultStats=()=>Object.fromEntries("kokugo suugaku rika syakai eigo ongaku bijutu looks tairyoku kenkou speed power wanryoku kyakuryoku love unique etti".split(" ").map(k=>[k,20]));
async function start(mode){
 const directory=mkdtempSync(join(tmpdir(),"town-v170-crossday-"));
 const child=spawn(process.execPath,["src/server.mjs"],{cwd:root,env:{...process.env,HOST:"127.0.0.1",PORT:"0",GAME_MODE:mode,DATA_DIR:directory}});
 let output="",errors="";
 child.stdout.on("data",x=>output+=x);child.stderr.on("data",x=>errors+=x);
 const srv={directory,child,async stop(){if(child.exitCode===null&&child.signalCode===null){const p=once(child,"exit");child.kill();await p;}rmSync(directory,{recursive:true,force:true});}};
 for(let i=0;i<120;i++){if(child.exitCode!==null)break;const url=output.match(/^TOWN Web \[(?:solo|multi)\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];if(url)try{if((await fetch(url+"/api/state",{signal:AbortSignal.timeout(500)})).ok){srv.url=url;return srv;}}catch{}await pause(100);}
 await srv.stop();throw Error(output+errors);
}
function dbRun(srv,fn){const db=new DatabaseSync(join(srv.directory,"solo.sqlite"));try{db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");return fn(db);}finally{db.close();}}
const witness=srv=>dbRun(srv,db=>({offset:db.prepare("SELECT offset_ms FROM solo_clock WHERE id=1").get().offset_ms,characters:db.prepare("SELECT user_id,last_event_day,money,bank,kpoint FROM characters ORDER BY user_id").all(),events:db.prepare("SELECT id,user_id,day,original_id,event_key,created_at,effects_json FROM character_events ORDER BY id").all(),challenges:db.prepare("SELECT * FROM character_cockroach_challenges ORDER BY event_id").all()}));
async function api(srv,route,body){
 const before=witness(srv);
 const r=await fetch(srv.url+"/api/"+route,{method:body===undefined?"GET":"POST",headers:body===undefined?{}:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 const result=await r.json(),after=witness(srv);
 console.log("V170_STEP "+JSON.stringify({route,body,status:r.status,error:result.error??null,gameTimeMs:result.gameTimeMs??null,offset:result.gameTimeOffsetMs??null,challenge:result.cockroachChallenge??null,before,after}));
 return {status:r.status,result,before,after};
}
function anchor(srv,hour,minute){
 const now=Date.now(),day=86400000;
 const midnight=Math.floor((now+8*3600000)/day)*day-8*3600000+day;
 const offset=midnight+hour*3600000+minute*60000-now;
 assert.ok(offset>0&&offset<2*day);
 dbRun(srv,db=>assert.equal(db.prepare("UPDATE solo_clock SET offset_ms=? WHERE id=1").run(offset).changes,1));
 return offset;
}

test("V170_NATURAL historical TAP931 strict sequence Taipei 22:10 anchor",{timeout:120000},async()=>{
  const srv=await start("solo");
  try{
    assert.equal((await api(srv,"solo/time/advance",{preset:"5m"})).status,409);
    const baseline=anchor(srv,22,10);
    const created=await api(srv,"character",{name:"時光居民",gender:"other",stats:defaultStats()});
    assert.equal(created.status,200);
    assert.equal(created.result.mode,"solo");
    assert.equal(created.result.gameTimeOffsetMs,baseline+0);
    assert.equal((await api(srv,"job",{key:"legacy-2"})).status,200);
    const work=await api(srv,"work",{});
    assert.equal(work.status,200);
    assert.ok(work.result.workCooldownMs>0);
    assert.equal((await api(srv,"work",{})).status,400);

    const jumped=await api(srv,"solo/time/advance",{preset:"5m"});
    assert.equal(jumped.status,200);
    assert.equal(jumped.result.timeAdvance.advancedMs,300000);
    assert.equal(jumped.result.gameTimeOffsetMs,baseline+300000);
    assert.equal(jumped.result.workCooldownMs,0);
    assert.equal((await api(srv,"work",{})).status,200);

    // 這個測試要連續吃兩份相同餐點；避免抽到單份可買、第二份卻付不起的隨機餐點。
    const mealKey=jumped.result.meals.find(meal=>meal.stock>=2&&
      meal.price*2<=jumped.result.character.money)?.key;
    assert.ok(mealKey,"應有可負擔的食堂餐點");
    assert.equal((await api(srv,"meal/eat",{key:mealKey})).status,200);
    const eaten=await api(srv,"state");
    assert.ok(eaten.result.mealCooldownMs>0);
    const half=await api(srv,"solo/time/advance",{preset:"30m"});
    assert.equal(half.status,200);
    assert.equal(half.result.gameTimeOffsetMs,baseline+2100000);
    assert.ok(half.result.mealCooldownMs>0);
    assert.equal((await api(srv,"meal/eat",{key:mealKey})).status,400);
    const hour=await api(srv,"solo/time/advance",{preset:"30m"});
    assert.equal(hour.status,200);
    assert.equal(hour.result.mealCooldownMs,0);
    // 遊戲可能於午夜跨日，原版食堂會換菜單；第二次應買「新時點真正上架」的餐點。
    const nextMealKey=hour.result.meals.find(meal=>
      meal.stock>0&&meal.price<=hour.result.character.money)?.key;
    assert.ok(nextMealKey,"快轉後本日菜單應有可支付餐點");
    assert.equal((await api(srv,"meal/eat",{key:nextMealKey})).status,200);
    const oneHour=await api(srv,"solo/time/advance",{preset:"1h"});
    assert.equal(oneHour.status,200);
    assert.equal(oneHour.result.timeAdvance.advancedMs,3600000);
    assert.equal(oneHour.result.gameTimeOffsetMs,baseline+7500000);
    assert.notEqual(calendarDay(oneHour.result.gameTimeMs),calendarDay(created.result.gameTimeMs),"controlled original sequence must cross Taipei midnight before final 1d");
    const next=await api(srv,"solo/time/advance",{preset:"1d"});
    assert.equal(next.status,200);
    assert.equal(next.result.timeAdvance.advancedMs,86400000);
    assert.equal(next.result.gameTimeOffsetMs,baseline+93900000);
    assert.equal(next.result.gameTimeMs>=created.result.gameTimeMs+93900000,true);
    const db=new DatabaseSync(join(srv.directory,"solo.sqlite"));
    try{
      assert.equal(db.prepare("SELECT offset_ms FROM solo_clock WHERE id=1").get().offset_ms,baseline+93900000);
    }finally{db.close();}
  }finally{await srv.stop();}
});

test("V170_CONTROLLED #44 real daily event and HTTP guard across Taipei midnight",{timeout:120000},async()=>{
 const srv=await start("solo");
 try{
  const baseline=anchor(srv,23,55);
  const created=await api(srv,"character",{name:"跨日驗證",gender:"other",stats:defaultStats()});
  assert.equal(created.status,200);assert.equal(created.result.gameTimeOffsetMs,baseline);
  const day0=calendarDay(created.result.gameTimeMs);
  const opened=dbRun(srv,db=>{
   const advanced=advanceSoloClock(db,"30m");
   const now=gameTimestamp(db),day=calendarDay(now);
   assert.notEqual(day,day0);
   const uid=db.prepare("SELECT user_id FROM characters").get().user_id;
   const rolls=[0,43.5/44];let count=0;
   const event=settleDailyIllnessEvent(db,uid,day,now,()=>{assert.ok(count<rolls.length);return rolls[count++];},"solo");
   assert.equal(count,2);assert.equal(event.originalId,44);assert.equal(event.checked,true);
   return {advanced,now,day,uid,event};
  });
  const pre=witness(srv);
  assert.equal(pre.events.length,1);assert.equal(pre.events[0].original_id,44);assert.equal(pre.events[0].day,opened.day);
  assert.equal(pre.challenges.length,1);assert.equal(pre.challenges[0].event_id,pre.events[0].id);assert.equal(pre.challenges[0].expires_at-pre.challenges[0].started_at,20000);
  const denied=await api(srv,"solo/time/advance",{preset:"1d"});
  assert.equal(denied.status,409);assert.match(denied.result.error,/限時事件/);assert.deepEqual(denied.after,pre);
  const state=await api(srv,"state");assert.equal(state.status,200);assert.equal(state.result.cockroachChallenge.eventId,pre.events[0].id);assert.equal(state.result.cockroachChallenge.status,"active");assert.equal(state.result.gameTimeOffsetMs,baseline+1800000);
  await pause(Math.max(0,pre.challenges[0].expires_at-(Date.now()+baseline+1800000)+50));
  const expired=await api(srv,"state");assert.equal(expired.result.cockroachChallenge.status,"expired");
  const claimed=await api(srv,"events/cockroach/claim",{eventId:pre.events[0].id});
  assert.equal(claimed.status,200);assert.deepEqual(claimed.result.cockroachResult,{status:"escaped",reward:0,kpoint:0,looks:0});assert.equal(claimed.after.challenges[0].status,"escaped");assert.equal(claimed.after.characters[0].money,expired.after.characters[0].money);
  const next=await api(srv,"solo/time/advance",{preset:"1d"});assert.equal(next.status,200);assert.equal(next.result.timeAdvance.advancedMs,86400000);assert.equal(next.after.offset,baseline+1800000+86400000);assert.equal(next.result.gameTimeOffsetMs,next.after.offset);
  console.log("V170_CONTROLLED "+JSON.stringify({day0,day1:opened.day,eventId:pre.events[0].id,originalId:44,guardStatus:denied.status,guardBody:denied.result.error,offsetUnchanged:true,actualWait:true,expiredReward:0,afterExpiryAdvance:200,controlledClock:true,controlledRNG:true,historicalCauseProven:false,human:false}));
 }finally{await srv.stop();}
});
