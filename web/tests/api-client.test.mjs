import test from "node:test";
import assert from "node:assert/strict";
import {createApiClient} from "../public/modules/api-client.js";
import {shouldReturnToTown,returnReceiptKey} from "../public/modules/town-return.js";

const live=()=>({character:{name:"居民"},stock:{},roadTravel:{pending:null}});
const response=(result,status=200)=>({ok:status>=200&&status<300,status,json:async()=>result});
test("M61 共用 API：原 GET／POST、JSON 與同源憑證，讀取不觸發返回交易",async()=>{
  const calls=[],result=live();
  let currentFetch=async(...args)=>{calls.push(args);return response(result);};
  const api=createApiClient({fetch:(...args)=>currentFetch(...args),shouldReturnToTown,
    returnTownFor:()=>{throw Error("unexpected town return");},returnReceiptKey});
  assert.equal(await api("state"),result);
  assert.deepEqual(calls.shift(),["/api/state",{method:"GET",headers:{},body:undefined,credentials:"same-origin"}]);
  assert.equal(await api("work"),result); // Undefined data means GET even for a town-return path.
  assert.equal(calls.shift()[1].method,"GET");
  assert.equal(await api("retail/buy",{sourceLine:7,name:"商品"}),result);
  assert.deepEqual(calls.shift(),["/api/retail/buy",{method:"POST",headers:{"Content-Type":"application/json"},body:'{"sourceLine":7,"name":"商品"}',credentials:"same-origin"}]);
  assert.equal(await api("state",null),result);
  assert.equal(calls.shift()[1].body,"null");
  const replacement={mode:"solo"};currentFetch=async()=>response(replacement);
  assert.equal(await api("state"),replacement);
});
test("M61 共用 API：原 HTTP 拒絕、JSON 解析及遺失回應不偽造成功",async()=>{
  let currentFetch=async()=>response({error:"銀行餘額不足"},409);
  let returns=0;
  const api=createApiClient({fetch:(...args)=>currentFetch(...args),shouldReturnToTown,
    returnTownFor:()=>{returns++;},returnReceiptKey});
  await assert.rejects(api("bank",{}),e=>e.message==="銀行餘額不足"&&e.status===409);
  currentFetch=async()=>response({},403);
  await assert.rejects(api("bank",{}),e=>e.message==="操作失敗"&&e.status===403);
  const parseError=new SyntaxError("invalid JSON");
  currentFetch=async()=>({ok:false,status:500,json:async()=>{throw parseError;}});
  await assert.rejects(api("bank",{}),e=>e===parseError);
  const lost=new Error("response lost");currentFetch=async()=>{throw lost;};
  await assert.rejects(api("bank",{}),e=>e===lost);
  assert.equal(returns,0);
});
test("M61 共用 API：原返回城鎮順序、固定收據與原交易結果不重送",async()=>{
  const result=live(),trace=[],delta={stock:{settled:true}};
  let entered,finish;
  const started=new Promise(resolve=>{entered=resolve;}),wait=new Promise(resolve=>{finish=resolve;});
  const api=createApiClient({fetch:async(path,opts)=>{
    trace.push(["fetch",path,opts.body]);
    return response(path==="/api/town/return"?delta:result);
  },shouldReturnToTown,returnReceiptKey,returnTownFor:async(target,key)=>{
    assert.equal(target,result);
    trace.push(["return",key]);entered();await wait;
    const receipt=await api("town/return",{requestId:key});target.stock=receipt.stock;
    return false; // Preserve the original API contract: callback result is not substituted for the action result.
  }});
  let settled=false;
  const action=api("bank/transfer",{requestId:"abcdefgh"}).then(value=>{settled=true;return value;});
  await started;assert.equal(settled,false);
  assert.deepEqual(trace,[["fetch","/api/bank/transfer",'{"requestId":"abcdefgh"}'],["return","stock_return_bank_transfer_abcdefgh"]]);
  finish();assert.equal(await action,result);assert.deepEqual(result.stock,delta.stock);
  assert.deepEqual(trace.at(-1),["fetch","/api/town/return",'{"requestId":"stock_return_bank_transfer_abcdefgh"}']);
  assert.equal(trace.length,3);
});
