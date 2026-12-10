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
  assert.match(app,/suspendPrivateMail\(\);\s*try\s*\{\s*await api\("logout"/);
  assert.match(app,/state=await api\("state"\);\s*resumePrivateMail\(\);render\(\)/);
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
