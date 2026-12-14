import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createOrdinarySaleController} from "../public/modules/ordinary-sale.js";

const regular={itemId:2,sourceLine:20,name:"油取り紙",category:"A",amount:36};
const dual={...regular,targetItemId:1,targetSourceLine:10,amount:0};
const state=s=>({enterpriseReceiptScope:s,character:{name:s}});
function fixture(storage=null,initial="a"){
  let current=state(initial),visible,seq=0,allowed=true;const calls=[],notices=[],prompts=[];
  const controller=createOrdinarySaleController({getState:()=>current,getScope:()=>current?.enterpriseReceiptScope??null,
    storage,view:v=>{visible=v;},confirm:p=>{prompts.push(p);return allowed;},random:()=>"sale_request_"+(++seq),
    accept:s=>{current=s;},notice:m=>notices.push(m),api:(path,body)=>new Promise((resolve,reject)=>calls.push({path,body,resolve,reject}))});
  return {controller,calls,notices,prompts,get view(){return visible;},setState:s=>{current=s;controller.sync();},allow:v=>allowed=v,get state(){return current;}};
}
async function offers(f){
  const p=f.controller.refresh();
  assert.deepEqual([f.calls.at(-1).path,f.calls.at(-1).body],["inventory/open",{}]);
  f.calls.at(-1).resolve({removed:false});await Promise.resolve();
  const [a,b]=f.calls.slice(-2);assert.equal(a.path,"inventory/direct-sale");assert.equal(b.path,"inventory/direct-sale/confirmed-target");
  assert.equal(a.body,undefined);assert.equal(b.body,undefined);
  a.resolve({items:[regular]});b.resolve({items:[dual]});await p;
}
test("A13.100 ordinary sale controller uses explicit original open and server offer identities, retries same receipt",async()=>{
  const f=fixture();f.controller.sync();assert.equal(f.calls.length,0);
  await offers(f);assert.equal(f.view.offers.length,2);
  f.allow(false);await f.controller.submit(f.view.offers[1]);assert.equal(f.calls.length,3);
  f.allow(true);const p=f.controller.submit(f.view.offers[1]);const first=f.calls.at(-1);
  assert.match(f.prompts.at(-1),/20.*10.*0 元/);
  assert.equal(first.path,"inventory/direct-sale/confirmed-target");
  assert.deepEqual(first.body,{itemId:2,sourceLine:20,name:regular.name,category:"A",requestId:"sale_request_2",targetItemId:1,targetSourceLine:10,confirm:true});
  first.reject(Error("lost"));await p;assert.ok(f.view.pending);
  const retry=f.controller.submit();const second=f.calls.at(-1);assert.deepEqual(second.body,first.body);
  const result={...state("a"),inventoryDirectSaleResult:{itemId:1,sourceLine:10,name:regular.name,category:"A",amount:0,replayed:true,form:{itemId:2,sourceLine:20}}};
  second.resolve(result);await retry;assert.equal(f.state,result);assert.equal(f.view.pending,null);assert.equal(f.notices.length,1);
  f.controller.sync();assert.equal(f.calls.length,5);
});
test("A13.100 ordinary sale controller rejects stale account projections and responses",async()=>{
  const f=fixture();f.controller.sync();const old=f.controller.refresh();
  f.setState(state("b"));f.calls[0].resolve({removed:true});await old;assert.equal(f.calls.length,1);assert.deepEqual(f.view.offers,[]);
  await offers(f);const p=f.controller.submit(f.view.offers[0]);const call=f.calls.at(-1);
  assert.deepEqual(call.body,{itemId:2,sourceLine:20,name:regular.name,category:"A",requestId:"sale_request_1"});
  f.controller.suspend();f.setState(state("c"));f.controller.resume();
  call.resolve({...state("b"),inventoryDirectSaleResult:{...regular,replayed:false}});await p;
  assert.equal(f.state.enterpriseReceiptScope,"c");assert.equal(f.notices.length,0);assert.deepEqual(f.view.offers,[]);
  f.controller.sync();assert.equal(f.calls.length,5);
});
test("A13.100 original inventory panel wires sale controls without passive fetch or alternate route",()=>{
  const app=readFileSync(new URL("../public/app.js",import.meta.url),"utf8"),html=readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
  assert.match(html,/id="ordinary-sale-panel"/);assert.match(html,/id="ordinary-sale-refresh"/);
  assert.match(app,/ordinarySaleUI\.sync\(\);\s*const lobby/);
  assert.match(app,/ordinarySaleUI\.suspend\(\);\s*suspendPrivateMail\(\)/);
  assert.doesNotMatch(app,/ordinarySaleUI\.refresh\(/);
});

test("A13.100 explicit abandon is not cancellation, does not issue a new sale",async()=>{
  const f=fixture();f.controller.sync();await offers(f);
  const p=f.controller.submit(f.view.offers[0]);f.calls.at(-1).reject(Error("unconfirmed"));await p;
  assert.ok(f.view.pending);f.allow(false);f.controller.abandon();assert.ok(f.view.pending);
  f.allow(true);f.controller.abandon();assert.equal(f.view.pending,null);assert.deepEqual(f.view.offers,[]);
  assert.equal(f.calls.length,4);assert.match(f.prompts.at(-1),/不會取消已完成/);
  await offers(f);assert.equal(f.calls.length,7);
});

test("A13.103 reload restores only own unconfirmed sale, never auto-posts, retries exact dual pins",async()=>{
  const rows=new Map(),storage={getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)};
  const a=fixture(storage);a.controller.sync();await offers(a);
  const p=a.controller.submit(a.view.offers[1]),first=a.calls.at(-1);
  assert.ok(rows.has("town-ordinary-sale-pending:a"),"persist before response");
  first.reject(Error("lost response"));await p;
  const b=fixture(storage,"b");b.controller.sync();assert.equal(b.view.pending,null);assert.equal(b.calls.length,0);
  const reload=fixture(storage);reload.controller.sync();assert.deepEqual(reload.view.pending.body,first.body);assert.equal(reload.calls.length,0);
  reload.allow(false);await reload.controller.submit();assert.equal(reload.calls.length,0);
  reload.allow(true);const retry=reload.controller.submit();assert.equal(reload.calls[0].path,first.path);assert.deepEqual(reload.calls[0].body,first.body);
  reload.calls[0].resolve({...state("a"),inventoryDirectSaleResult:{itemId:1,sourceLine:10,name:regular.name,category:"A",amount:0,replayed:true,form:{itemId:2,sourceLine:20}}});
  await retry;assert.equal(reload.view.pending,null);assert.equal(rows.size,0);
  const again=fixture(storage);again.controller.sync();assert.equal(again.view.pending,null);assert.equal(again.calls.length,0);
});
test("A13.103 malformed persisted sale cannot generate a request; explicit abandon clears valid receipt",async()=>{
  const rows=new Map(),storage={getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)},key="town-ordinary-sale-pending:a";
  for(const invalid of [{route:"mail/send",body:{requestId:"sale_request_1"}},{route:"inventory/direct-sale",body:{...regular,requestId:"sale_request_1"}},{route:"inventory/direct-sale/confirmed-target",body:{itemId:2,sourceLine:20,name:regular.name,category:"A",requestId:"sale_request_1",targetItemId:2,targetSourceLine:20,confirm:true}}]){
    rows.set(key,JSON.stringify(invalid));const f=fixture(storage);f.controller.sync();assert.equal(f.view.pending,null);await f.controller.submit();assert.equal(f.calls.length,0);assert.equal(rows.has(key),false);
  }
  const f=fixture(storage);f.controller.sync();await offers(f);const p=f.controller.submit(f.view.offers[0]);f.calls.at(-1).reject(Error("lost"));await p;
  const reload=fixture(storage);reload.controller.sync();assert.ok(reload.view.pending);reload.controller.abandon();assert.equal(rows.has(key),false);assert.equal(reload.calls.length,0);
});
test("A13.103 storage unavailable preserves same-page receipt retry",async()=>{
  const unavailable={getItem(){throw Error("blocked")},setItem(){throw Error("blocked")},removeItem(){throw Error("blocked")}};
  const f=fixture(unavailable);f.controller.sync();await offers(f);const p=f.controller.submit(f.view.offers[0]);const first=f.calls.at(-1);first.reject(Error("lost"));await p;
  const retry=f.controller.submit();assert.deepEqual(f.calls.at(-1).body,first.body);f.calls.at(-1).resolve({...state("a"),inventoryDirectSaleResult:{...regular,replayed:true}});await retry;assert.equal(f.view.pending,null);
});
