// V111 diagnostic only; preserve original HTTP calls and assertions.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const path=process.argv[2];assert.ok(path);
const original=readFileSync(path,"utf8");
const start='test("單機快轉：5 分鐘解鎖工作、半小時累加、1 小時用餐，並將日期推進一天"';
const end='test("快轉只限單人：多人帳號不能修改世界時間，原本登出依然失效工作階段"';
assert.equal(original.split(start).length,2);
assert.equal(original.split(end).length,2);
const begin=original.indexOf(start),finish=original.indexOf(end);
assert.ok(begin>=0&&finish>begin);
let section=original.slice(begin,finish);
const calls=[...section.matchAll(/await api\(/g)].length;
assert.ok(calls>=12);
section=section.replaceAll("await api(","await traceApi(");
const anchor='  const srv=await start("solo");';
assert.equal(section.split(anchor).length,2);
const trace=String.raw`
  async function traceApi(...args){
    const before=Date.now();
    const response=await api(...args);
    const r=response.result??{};
    console.log("V111_CLOCK_HTTP "+JSON.stringify({
      route:args[1],request:args[2]??null,before,after:Date.now(),
      status:response.status,gameTimeMs:r.gameTimeMs,gameTimeOffsetMs:r.gameTimeOffsetMs,
      workCooldownMs:r.workCooldownMs,mealCooldownMs:r.mealCooldownMs,
      timeAdvance:r.timeAdvance,cockroachChallenge:r.cockroachChallenge,
      healthEvents:r.healthEvents?.slice(0,3),lastEventDay:r.character?.lastEventDay,
      character:r.character?{money:r.character.money,
        bank:r.character.bank,health:r.character.kenkou}:null,
      rejection:response.status!==200?r:null
    }));
    return response;
  }
`;
section=section.replace(anchor,()=>anchor+trace);
// Additional controlled test, separate from unmodified original TAP846 assertions.
const controlled="\ntest(\"V113 controlled TAP846 boundary: actual second meal, real event settlement, active guard and recovery\",async()=>{\n  const srv=await start(\"solo\");\n  try{\n    anchorSoloTestAtNoon(srv); // explicit controlled time, avoid unrelated midnight settlement\n    const created=await api(srv.url,\"character\",{name:\"時光事件居民\",gender:\"other\",stats:defaultStats()});\n    assert.equal(created.status,200);\n    const offset=created.result.gameTimeOffsetMs;\n    assert.equal((await api(srv.url,\"job\",{key:\"legacy-2\"})).status,200);\n    const work=await api(srv.url,\"work\",{});assert.equal(work.status,200);\n    assert.ok(work.result.workCooldownMs>0);\n    assert.equal((await api(srv.url,\"work\",{})).status,400);\n    const jumped=await api(srv.url,\"solo/time/advance\",{preset:\"5m\"});\n    assert.equal(jumped.status,200);assert.equal(jumped.result.gameTimeOffsetMs,offset+300000);\n    assert.equal(jumped.result.workCooldownMs,0);\n    assert.equal((await api(srv.url,\"work\",{})).status,200);\n    const mealKey=jumped.result.meals.find(m=>m.stock>=2&&m.price*2<=jumped.result.character.money)?.key;\n    assert.ok(mealKey);\n    assert.equal((await api(srv.url,\"meal/eat\",{key:mealKey})).status,200);\n    const eaten=await api(srv.url,\"state\");assert.ok(eaten.result.mealCooldownMs>0);\n    const half=await api(srv.url,\"solo/time/advance\",{preset:\"30m\"});\n    assert.equal(half.status,200);assert.ok(half.result.mealCooldownMs>0);\n    assert.equal((await api(srv.url,\"meal/eat\",{key:mealKey})).status,400);\n    const hour=await api(srv.url,\"solo/time/advance\",{preset:\"30m\"});\n    assert.equal(hour.status,200);assert.equal(hour.result.mealCooldownMs,0);\n    const nextMealKey=hour.result.meals.find(m=>m.stock>0&&m.price<=hour.result.character.money)?.key;\n    assert.ok(nextMealKey);\n    const meal=await api(srv.url,\"meal/eat\",{key:nextMealKey});\n    assert.equal(meal.status,200);assert.ok(meal.result.mealCooldownMs>0);\n    assert.equal(meal.result.gameTimeOffsetMs,offset+3900000);\n    assert.equal(meal.result.cockroachChallenge,null);\n    // Explicit controlled prior-day eligibility and RNG, actual shared event\n    // transaction. No product hook, direct challenge-row insert or altered guard.\n    const db=new DatabaseSync(join(srv.directory,\"solo.sqlite\"));\n    let eventId,challenge;\n    const readDb=()=>{\n      const c=db.prepare(\"SELECT user_id,money,kpoint,last_event_day FROM characters WHERE name=?\").get(\"時光事件居民\");\n      return {offset:db.prepare(\"SELECT offset_ms FROM solo_clock WHERE id=1\").get().offset_ms,character:{...c},challenges:db.prepare(\"SELECT * FROM character_cockroach_challenges WHERE user_id=? ORDER BY event_id\").all(c.user_id).map(r=>({...r}))};\n    };\n    try{\n      const before=readDb(),uid=before.character.user_id,day=before.character.last_event_day;\n      assert.match(day,/^\\d{4}-\\d{2}-\\d{2}$/);\n      assert.equal(db.prepare(\"UPDATE characters SET last_event_day=date(?,'-1 day') WHERE user_id=?\").run(day,uid).changes,1);\n      const rolls=[0,(44-.5)/44];\n      const result=settleDailyIllnessEvent(db,uid,day,Date.now()+before.offset,()=>{assert.ok(rolls.length);return rolls.shift();});\n      assert.equal(result.originalId,44);assert.equal(rolls.length,0);\n      const armed=readDb();challenge=armed.challenges.at(-1);eventId=challenge.event_id;\n      assert.equal(challenge.status,\"pending\");assert.equal(challenge.expires_at-challenge.started_at,20000);\n      const denied=await api(srv.url,\"solo/time/advance\",{preset:\"1h\"});\n      assert.equal(denied.status,409);assert.equal(denied.result.error,\"限時事件進行中，請先處理或等待結束再快轉\");\n      assert.deepEqual(readDb(),armed);\n      const state=await api(srv.url,\"state\");\n      assert.equal(state.status,200);assert.equal(state.result.cockroachChallenge.eventId,eventId);\n      assert.equal(state.result.cockroachChallenge.status,\"active\");\n      assert.equal(state.result.gameTimeOffsetMs,offset+3900000);\n      const claim=await api(srv.url,\"events/cockroach/claim\",{eventId});\n      assert.equal(claim.status,200);assert.equal(claim.result.cockroachResult.status,\"caught\");\n      assert.ok(claim.result.cockroachResult.reward>=1&&claim.result.cockroachResult.reward<=20000);\n      assert.equal(claim.result.character.money,armed.character.money+claim.result.cockroachResult.reward);\n      assert.equal(claim.result.character.kpoint,armed.character.kpoint+3);\n      assert.equal(claim.result.cockroachChallenge,null);\n      assert.equal(readDb().challenges.at(-1).status,\"caught\");\n      const recovered=await api(srv.url,\"solo/time/advance\",{preset:\"1h\"});\n      assert.equal(recovered.status,200);assert.equal(recovered.result.gameTimeOffsetMs,offset+7500000);\n      assert.equal(recovered.result.mealCooldownMs,0);\n      console.log(\"V113_CLOCK_CONTROLLED \"+JSON.stringify({controlledClock:true,controlledEventRng:true,originalId:44,eventId,secondMealStatus:meal.status,beforeOffset:armed.offset,challenge,deniedStatus:denied.status,deniedBody:denied.result,unchangedOnDenial:true,recoveryStatus:recovered.status,recoveryOffset:recovered.result.gameTimeOffsetMs,claimStatus:claim.result.cockroachResult.status,historicalCauseProven:false,human:false}));\n    }finally{db.close();}\n  }finally{await srv.stop();}\n});\n";
writeFileSync(path,original.slice(0,begin)+section+original.slice(finish)+"\n"+controlled);
console.log("V111_CLOCK_INSTRUMENTED "+JSON.stringify({calls,assertionsUnchanged:true,extraHttpCalls:0}));
