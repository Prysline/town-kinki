import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const app=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");
const html=readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
test("A13.34 真前端郵件提交函式：跨帳號延遲回應、未確認附件及重送",async()=>{
  assert.match(html,/id="mail-kpoint"[^>]*name="kpointAmount"/);
  const mailboxView=readFileSync(new URL("../public/modules/mailbox-view.js",import.meta.url),"utf8");
  assert.match(mailboxView,/points\.textContent="K 點附件："/);
  assert.match(app,/physicalCouponSaleUI\.suspend\(\);suspendPrivateMail\(\)/);
  assert.match(app,/physicalCouponSaleUI\.resume\(\);resumePrivateMail\(\)/);
  assert.match(app,/suspendPrivateMail\(\);\s*try\s*\{\s*await api\("logout"/);
  assert.match(app,/state=await api\("state"\);familyUI\.resume\(\);townNewsUI\.resume\(\);couponMailUI\.resume\(\);physicalCouponSaleUI\.resume\(\);resumePrivateMail\(\);render\(\)/);
  const fields=Object.fromEntries(["mail-recipient","mail-message","mail-kpoint","mail-submit"].map(id=>[id,{value:"",disabled:false}]));
  fields["mail-compose"]={reset(){fields["mail-recipient"].value="";fields["mail-message"].value="";fields["mail-kpoint"].value="0";}};
  const storage=new Map(),calls=[],notices=[];
  const account=(scope,points)=>({mode:"multi",enterpriseReceiptScope:scope,character:{kpoint:points}});
  let id=0;
  const ctx=vm.createContext({state:account("alpha",10),el:id=>fields[id],text(){},window:{confirm:()=>true},
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    crypto:{randomUUID:()=>("mail_request_"+(++id))},render(){},notify:(...v)=>notices.push(v),
    api:(path,body)=>new Promise((resolve,reject)=>calls.push({path,body,resolve,reject}))});
  const start=app.indexOf("let pendingMailAction=null;"),end=app.indexOf("const {renderMailbox}=createMailboxView(",start);
  assert.ok(start>=0&&end>start);
  vm.runInContext(app.slice(start,end),ctx);
  const run=source=>vm.runInContext(source,ctx);
  run("syncPrivateMailScope()");
  const first=run('submitPrivateMail("乙","附件",5)');
  assert.equal(calls.length,1);assert.equal(calls[0].body.kpointAmount,5);
  await run('submitPrivateMail("丙","另一封",1)');assert.equal(calls.length,1);
  run("suspendPrivateMail()");ctx.state=account("beta",20);run("resumePrivateMail()");
  const second=run('submitPrivateMail("甲","回信",2)');
  assert.equal(calls.length,2);assert.notEqual(calls[0].body.requestId,calls[1].body.requestId);
  calls[0].resolve({...account("alpha",5),mailResult:{recipientName:"乙",kpointAmount:5,replayed:false}});
  await first;assert.equal(ctx.state.enterpriseReceiptScope,"beta");assert.equal(notices.length,0);
  calls[1].reject(Error("network lost"));await second;
  assert.equal(fields["mail-kpoint"].disabled,true);
  run("suspendPrivateMail()");ctx.state=account("alpha",5);run("resumePrivateMail()");
  assert.equal(fields["mail-kpoint"].value,"5");
  const again=run('submitPrivateMail("乙","附件",5)');
  assert.equal(calls[2].body.requestId,calls[0].body.requestId);
  calls[2].resolve({...account("alpha",5),mailResult:{recipientName:"乙",kpointAmount:5,replayed:true}});
  await again;assert.equal(storage.has("town-private-mail-pending:alpha"),false);
  assert.equal(storage.has("town-private-mail-pending:beta"),true);
  assert.equal(ctx.state.character.kpoint,5);
  run("suspendPrivateMail()");ctx.state=account("beta",18);run("resumePrivateMail()");
  assert.equal(fields["mail-kpoint"].value,"2");
  const retry=run('submitPrivateMail("甲","回信",2)');
  assert.equal(calls[3].body.requestId,calls[1].body.requestId);
  calls[3].resolve({...account("beta",18),mailResult:{recipientName:"甲",kpointAmount:2,replayed:true}});
  await retry;assert.equal(storage.size,0);
});

test("A13.89 普通禮品及 K 點共用郵件 scope／請求、遺失回應及耗盡後重送",async()=>{
  assert.match(html,/id="mail-gift"[^>]*name="giftAttachment"/);
  assert.match(html,/id="mail-gift-quantity"[^>]*name="giftQuantity"/);
  const fields=Object.fromEntries(["mail-recipient","mail-message","mail-kpoint","mail-submit","mail-gift","mail-gift-quantity"].map(id=>[id,{value:"",disabled:false}]));
  fields["mail-gift"].replaceChildren=function(...options){this.options=options;this.value="";};
  fields["mail-compose"]={reset(){for(const id of ["mail-recipient","mail-message","mail-gift"])fields[id].value="";fields["mail-kpoint"].value="0";fields["mail-gift-quantity"].value="1";}};
  const storage=new Map(),calls=[],notices=[];
  const account=(scope,points,gifts=[],coupons=0)=>({mode:"multi",enterpriseReceiptScope:scope,character:{kpoint:points},giftSources:gifts,couponBalance:coupons});
  const item={sourceLine:42,name:"普通禮品",canSend:true,quantity:2};
  const other={sourceLine:43,name:"另一件禮品",canSend:true,quantity:3};
  let id=0;
  const ctx=vm.createContext({state:account("alpha",10,[item]),el:id=>fields[id],text(){},window:{confirm:()=>true},document:{createElement:()=>({})},displayRetailItemName:x=>x,
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    crypto:{randomUUID:()=>("composite_request_"+(++id))},render(){},notify:(...v)=>notices.push(v),
    api:(path,body)=>new Promise((resolve,reject)=>calls.push({path,body,resolve,reject}))});
  const start=app.indexOf("let pendingMailAction=null;"),end=app.indexOf("const {renderMailbox}=createMailboxView(",start);
  assert.ok(start>=0&&end>start);vm.runInContext(app.slice(start,end),ctx);
  const run=source=>vm.runInContext(source,ctx);
  run("syncPrivateMailScope()");
  assert.deepEqual(fields["mail-gift"].options.map(o=>o.value),["","42"]);
  const first=run('submitPrivateMail("乙","普通禮品",5,{sourceLine:42,quantity:2})');
  assert.equal(calls[0].path,"gift/send");assert.equal(calls[0].body.sourceLine,42);assert.equal(calls[0].body.quantity,2);assert.equal(calls[0].body.kpointAmount,5);
  await run('submitPrivateMail("乙","普通禮品",5,{sourceLine:42,quantity:1})');assert.equal(calls.length,1);
  assert.equal(notices.length,0,"處理中直接拒絕替換，無額外回應");
  run("suspendPrivateMail()");ctx.state=account("beta",8,[other],3);run("resumePrivateMail()");
  assert.deepEqual(fields["mail-gift"].options.map(o=>o.value),["","43","coupon"]); // Candidate explicitly supports the retained coupon attachment.
  const second=run('submitPrivateMail("甲","另一件禮品",3,{sourceLine:43,quantity:3})');
  assert.equal(calls[1].path,"gift/send");assert.equal(calls[1].body.giftCoupon,undefined);assert.equal(calls[1].body.sourceLine,43);
  const receipt=(s,line,quantity,kpointAmount,replayed,name)=>({...s,giftResult:{action:"send",sourceLine:line,quantity,kpointAmount,replayed,name,recipientUserId:2}});
  calls[0].resolve(receipt(account("alpha",5),42,2,5,false,"普通禮品"));await first;
  assert.equal(ctx.state.enterpriseReceiptScope,"beta");assert.equal(notices.length,0);
  calls[1].reject(Error("network lost"));await second;
  const beforeRejected=notices.length;
  await run('submitPrivateMail("甲","另一件禮品",3,{sourceLine:43,quantity:2})');
  assert.equal(calls.length,2);assert.equal(notices.length,beforeRejected+1);assert.match(notices.at(-1)[0],/重送原未確認/);
  run("suspendPrivateMail()");ctx.state=account("alpha",5);run("resumePrivateMail()");
  assert.equal(fields["mail-gift"].value,"42");assert.equal(fields["mail-gift-quantity"].value,"2");assert.equal(fields["mail-gift"].disabled,true);
  const again=run('submitPrivateMail("乙","普通禮品",5,{sourceLine:42,quantity:2})');
  assert.equal(calls[2].body.requestId,calls[0].body.requestId);
  calls[2].resolve(receipt(account("alpha",5),42,2,5,true,"普通禮品"));await again;
  assert.equal(storage.has("town-private-mail-pending:alpha"),false);
  run("suspendPrivateMail()");ctx.state=account("beta",5);run("resumePrivateMail()");
  assert.equal(fields["mail-gift"].value,"43");assert.equal(fields["mail-gift-quantity"].value,"3");
  const retry=run('submitPrivateMail("甲","另一件禮品",3,{sourceLine:43,quantity:3})');
  assert.equal(calls[3].body.requestId,calls[1].body.requestId);
  calls[3].resolve(receipt(account("beta",5),43,3,4,true,"另一件禮品"));await retry;
  assert.equal(storage.has("town-private-mail-pending:beta"),true,"不符 K 點回執不得清除待確認請求");
  const final=run('submitPrivateMail("甲","另一件禮品",3,{sourceLine:43,quantity:3})');
  assert.equal(calls[4].body.requestId,calls[1].body.requestId);
  calls[4].resolve(receipt(account("beta",5),43,3,3,true,"另一件禮品"));await final;
  assert.equal(storage.size,0);assert.equal(ctx.state.character.kpoint,5);
});

test("A13.36 複合郵件使用同一 scope／請求；普通禮品與券、遺失回應及耗盡後重送",async()=>{
  assert.match(html,/id="mail-gift"[^>]*name="giftAttachment"/);
  assert.match(html,/id="mail-gift-quantity"[^>]*name="giftQuantity"/);
  const fields=Object.fromEntries(["mail-recipient","mail-message","mail-kpoint","mail-submit","mail-gift","mail-gift-quantity"].map(id=>[id,{value:"",disabled:false}]));
  fields["mail-gift"].replaceChildren=function(...options){this.options=options;this.value="";};
  fields["mail-compose"]={reset(){for(const id of ["mail-recipient","mail-message","mail-gift"])fields[id].value="";fields["mail-kpoint"].value="0";fields["mail-gift-quantity"].value="1";}};
  const storage=new Map(),calls=[],notices=[];
  const account=(scope,points,gifts=[],coupons=0)=>({mode:"multi",enterpriseReceiptScope:scope,character:{kpoint:points},giftSources:gifts,couponBalance:coupons});
  const item={sourceLine:42,name:"普通禮品",canSend:true,quantity:2};
  let id=0;
  const ctx=vm.createContext({state:account("alpha",10,[item]),el:id=>fields[id],text(){},window:{confirm:()=>true},document:{createElement:()=>({})},displayRetailItemName:x=>x,
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    crypto:{randomUUID:()=>("composite_request_"+(++id))},render(){},notify:(...v)=>notices.push(v),
    api:(path,body)=>new Promise((resolve,reject)=>calls.push({path,body,resolve,reject}))});
  const start=app.indexOf("let pendingMailAction=null;"),end=app.indexOf("const {renderMailbox}=createMailboxView(",start);
  assert.ok(start>=0&&end>start);vm.runInContext(app.slice(start,end),ctx);
  const run=source=>vm.runInContext(source,ctx);
  run("syncPrivateMailScope()");
  assert.deepEqual(fields["mail-gift"].options.map(o=>o.value),["","42"]);
  const first=run('submitPrivateMail("乙","普通禮品",5,{sourceLine:42,quantity:2})');
  assert.equal(calls[0].path,"gift/send");assert.equal(calls[0].body.sourceLine,42);assert.equal(calls[0].body.quantity,2);assert.equal(calls[0].body.kpointAmount,5);
  await run('submitPrivateMail("乙","普通禮品",5,{sourceLine:42,quantity:1})');assert.equal(calls.length,1);
  assert.equal(notices.length,0,"處理中直接拒絕替換，無額外回應");
  run("suspendPrivateMail()");ctx.state=account("beta",8,[],3);run("resumePrivateMail()");
  assert.deepEqual(fields["mail-gift"].options.map(o=>o.value),["","coupon"]);
  const second=run('submitPrivateMail("甲","優惠券",3,{giftCoupon:true,quantity:3})');
  assert.equal(calls[1].path,"gift/send");assert.equal(calls[1].body.giftCoupon,true);assert.equal(calls[1].body.sourceLine,undefined);
  const receipt=(s,line,quantity,kpointAmount,replayed,name)=>({...s,giftResult:{action:"send",sourceLine:line,quantity,kpointAmount,replayed,name,recipientUserId:2}});
  calls[0].resolve(receipt(account("alpha",5),42,2,5,false,"普通禮品"));await first;
  assert.equal(ctx.state.enterpriseReceiptScope,"beta");assert.equal(notices.length,0);
  calls[1].reject(Error("network lost"));await second;
  const beforeRejected=notices.length;
  await run('submitPrivateMail("甲","優惠券",3,{giftCoupon:true,quantity:2})');
  assert.equal(calls.length,2);assert.equal(notices.length,beforeRejected+1);assert.match(notices.at(-1)[0],/重送原未確認/);
  run("suspendPrivateMail()");ctx.state=account("alpha",5);run("resumePrivateMail()");
  assert.equal(fields["mail-gift"].value,"42");assert.equal(fields["mail-gift-quantity"].value,"2");assert.equal(fields["mail-gift"].disabled,true);
  const again=run('submitPrivateMail("乙","普通禮品",5,{sourceLine:42,quantity:2})');
  assert.equal(calls[2].body.requestId,calls[0].body.requestId);
  calls[2].resolve(receipt(account("alpha",5),42,2,5,true,"普通禮品"));await again;
  assert.equal(storage.has("town-private-mail-pending:alpha"),false);
  run("suspendPrivateMail()");ctx.state=account("beta",5);run("resumePrivateMail()");
  assert.equal(fields["mail-gift"].value,"coupon");assert.equal(fields["mail-gift-quantity"].value,"3");
  const retry=run('submitPrivateMail("甲","優惠券",3,{giftCoupon:true,quantity:3})');
  assert.equal(calls[3].body.requestId,calls[1].body.requestId);
  calls[3].resolve(receipt(account("beta",5),0,3,4,true,"クーポン"));await retry;
  assert.equal(storage.has("town-private-mail-pending:beta"),true,"不符 K 點回執不得清除待確認請求");
  const final=run('submitPrivateMail("甲","優惠券",3,{giftCoupon:true,quantity:3})');
  assert.equal(calls[4].body.requestId,calls[1].body.requestId);
  calls[4].resolve(receipt(account("beta",5),0,3,3,true,"クーポン"));await final;
  assert.equal(storage.size,0);assert.equal(ctx.state.character.kpoint,5);
});
