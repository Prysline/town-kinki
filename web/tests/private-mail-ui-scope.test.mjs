import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {createMailboxView} from "../public/modules/mailbox-view.js";

const app=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");
const html=readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
test("A13.34 真前端郵件提交函式：跨帳號延遲回應、未確認附件及重送",async()=>{
  assert.match(html,/id="mail-kpoint"[^>]*name="kpointAmount"/);
  const mailboxView=readFileSync(new URL("../public/modules/mailbox-view.js",import.meta.url),"utf8");
  assert.match(mailboxView,/points\.textContent="K 點附件："/);
  assert.match(app,/physicalCouponSaleUI\.suspend\(\);suspendPrivateMail\(\)/);
  assert.match(app,/physicalCouponSaleUI\.resume\(\);resumePrivateMail\(\)/);
  const fields=Object.fromEntries(["mail-recipient","mail-message","mail-kpoint","mail-submit"].map(id=>[id,{value:"",disabled:false}]));
  fields["mail-compose"]={reset(){fields["mail-recipient"].value="";fields["mail-message"].value="";fields["mail-kpoint"].value="0";}};
  const storage=new Map(),calls=[],notices=[];
  const account=(scope,points)=>({mode:"multi",enterpriseReceiptScope:scope,character:{kpoint:points}});
  let id=0;
  const ctx=vm.createContext({state:account("alpha",10),el:id=>fields[id],text(){},window:{confirm:()=>true},
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    crypto:{randomUUID:()=>("mail_request_"+(++id))},render(){},notify:(...v)=>notices.push(v),
    api:(path,body)=>new Promise((resolve,reject)=>calls.push({path,body,resolve,reject}))});
  const start=app.indexOf("let pendingMailAction=null;"),end=app.indexOf("function renderMailbox(){",start);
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


test("M1 信箱顯示保留 A 家庭操作、禮品與 K 點附件、文字安全及本人刪除",()=>{
  const node=tag=>({tag,children:[],textContent:"",events:{},append(...v){this.children.push(...v);},replaceChildren(...v){this.children=v;},addEventListener(event,handler){this.events[event]=handler;}});
  const originalDocument=globalThis.document,mailbox=node("div"),calls=[],removed=[];
  const message='<img src=x onerror="bad()">';
  const mail={id:17,direction:"inbox",otherName:"甲",createdAt:0,message,type:"plain",giftName:"贈品",quantity:2,kpointAmount:5};
  let state={character:{},mailbox:[mail]};
  try{
    globalThis.document={createElement:node};
    const view=createMailboxView({getState:()=>state,el:id=>{assert.equal(id,"mail-messages");return mailbox;},text:(id,value)=>{assert.equal(id,"mail-status");calls.push(value);},deleteMailboxMessage:id=>removed.push(id),mailActions:(item,value)=>{assert.equal(value,mail);assert.equal(item.children.length,4);const button=node("button");button.textContent="家庭操作";item.append(button);}});
    view.renderMailbox();
    const item=mailbox.children[0].children[0];
    assert.equal(item.children[1].textContent,message);assert.equal(item.children[1].children.length,0);
    assert.match(item.children[2].textContent,/禮品：/);assert.match(item.children[2].textContent,/×2/);
    assert.equal(item.children[3].textContent,"K 點附件：5 點");assert.equal(item.children[4].textContent,"家庭操作");
    assert.equal(item.children[5].textContent,"刪除這封信");item.children[5].events.click();assert.deepEqual(removed,[17]);
    assert.match(calls[0],/1／50/);state={character:{},mailbox:[]};view.renderMailbox();assert.match(mailbox.children[0].textContent,/沒有收件或寄件/);
  }finally{if(originalDocument===undefined)delete globalThis.document;else globalThis.document=originalDocument;}
});
