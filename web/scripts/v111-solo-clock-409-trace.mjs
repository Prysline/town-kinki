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
      timeAdvance:r.timeAdvance,character:r.character?{money:r.character.money,
        bank:r.character.bank,health:r.character.kenkou}:null,
      rejection:response.status!==200?r:null
    }));
    return response;
  }
`;
section=section.replace(anchor,()=>anchor+trace);
writeFileSync(path,original.slice(0,begin)+section+original.slice(finish));
console.log("V111_CLOCK_INSTRUMENTED "+JSON.stringify({calls,assertionsUnchanged:true,extraHttpCalls:0}));
