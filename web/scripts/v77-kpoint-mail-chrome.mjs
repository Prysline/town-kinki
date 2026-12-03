// 實際 Chrome CDP 瀏覽器操作；不使用 jsdom／假 DOM，亦不宣稱真人手動驗收。
// 此測試只讀原版 CGI 商品來源，資料寫在作業系統暫存 DATA_DIR。
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { settleDailyIllnessEvent } from "../src/events.mjs";
import {storeTownMap} from "../src/town-storage.mjs";
import { decodeLegacyText } from "../src/engine.mjs";
import { parseLegacyRetailCatalog } from "../src/retail.mjs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const WEB_ROOT=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const pause=ms=>new Promise(ok=>setTimeout(ok,ms));
async function freePort(){
  const socket=createServer();
  return new Promise((ok,fail)=>{
    socket.once("error",fail);
    socket.listen(0,"127.0.0.1",()=>{
      const port=socket.address().port;
      socket.close(()=>ok(port));
    });
  });
}
async function startWeb(dir,mode="solo"){
  const port=await freePort();
  const child=spawn(process.execPath,["src/server.mjs"],{
    cwd:WEB_ROOT,env:{...process.env,GAME_MODE:mode,
      HOST:"127.0.0.1",PORT:String(port),DATA_DIR:dir}
  });
  let output="";
  child.stdout.on("data",x=>output+=x);
  child.stderr.on("data",x=>output+=x);
  const url="http://127.0.0.1:"+port;
  for(let i=0;i<100;i++){
    if(child.exitCode!==null)break;
    try{
      if((await fetch(url+"/api/state",{signal:AbortSignal.timeout(350)})).ok)
        return {url,async stop(){
          if(child.exitCode!==null)return;
          const done=new Promise(ok=>child.once("exit",ok));
          child.kill();
          await Promise.race([done,pause(1500)]);
        }};
    }catch{}
    await pause(100);
  }
  child.kill();
  throw new Error("瀏覽器測試所需 Web 伺服器無法啟動："+output);
}
function chromeExecutable(){
  for(const cmd of [process.env.CHROME_BIN,"google-chrome",
      "google-chrome-stable","chromium","chromium-browser"]
    .filter(Boolean)){
    const r=spawnSync(cmd,["--version"],{encoding:"utf8",timeout:5000});
    if(r.status===0)return cmd;
  }
  throw new Error("GitHub Runner 找不到 Chrome/Chromium；瀏覽器驗收不可假裝通過");
}
// Chrome chooses and owns its debugging port; no release-and-rebind race.
// Retry only startup, never a game action, UI assertion, or completed transaction.
async function stopChromeProcess(child){
  if(child.exitCode!==null||child.signalCode!==null||!child.pid)return;
  const done=new Promise(ok=>child.once("exit",ok));
  const signal=s=>{
    if(process.platform!=="win32"){
      try{process.kill(-child.pid,s);}catch{child.kill(s);}
    }else child.kill(s);
  };
  signal("SIGTERM");
  await Promise.race([done,pause(2500)]);
  if(child.exitCode===null&&child.signalCode===null){
    signal("SIGKILL");await Promise.race([done,pause(2500)]);
  }
}
async function openChrome(browserDataDir){
  const command=chromeExecutable();
  const diagnostics=[];
  for(let attempt=1;attempt<=2;attempt++){
    const profile=browserDataDir+"-attempt-"+attempt;
    const child=spawn(command,[
      "--headless=new","--no-sandbox","--disable-dev-shm-usage",
      "--disable-gpu","--no-first-run","--no-default-browser-check",
      "--remote-allow-origins=*","--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      "--user-data-dir="+profile,"about:blank"
    ],{stdio:["ignore","ignore","pipe"],detached:process.platform!=="win32"});
    let stderr="",spawnError=null,ws=null,lastError="";
    child.stderr.on("data",x=>{stderr=(stderr+x).slice(-8000);});
    child.on("error",e=>{spawnError=e;});
    try{
      const deadline=Date.now()+18000;
      let socketUrl=null;
      while(Date.now()<deadline){
        if(spawnError||child.exitCode!==null||child.signalCode!==null)break;
        try{
          const port=Number(readFileSync(join(profile,"DevToolsActivePort"),"utf8").split(/\r?\n/)[0]);
          if(!Number.isInteger(port)||port<1||port>65535)throw Error("DevTools port 尚未寫入");
          const response=await fetch("http://127.0.0.1:"+port+"/json/list",{signal:AbortSignal.timeout(400)});
          if(!response.ok)throw Error("DevTools HTTP "+response.status);
          const entries=await response.json();
          socketUrl=entries.find(x=>x.type==="page")?.webSocketDebuggerUrl;
          if(socketUrl)break;
          lastError="DevTools page 尚未建立";
        }catch(e){lastError=e.message;}
        await pause(100);
      }
      if(!socketUrl)throw Error("Chrome DevTools 協定頁面無法開啟："+(spawnError?.message??lastError));
      ws=new WebSocket(socketUrl);
      await new Promise((ok,fail)=>{
        const timer=setTimeout(()=>fail(Error("Chrome WebSocket 啟動逾時")),4000);
        ws.addEventListener("open",()=>{clearTimeout(timer);ok();},{once:true});
        ws.addEventListener("error",()=>{clearTimeout(timer);fail(Error("Chrome WebSocket 啟動失敗"));},{once:true});
      });
      let lastId=0;
      const pending=new Map();
      const rejectPending=message=>{
        for(const slot of pending.values()){clearTimeout(slot.timer);slot.fail(Error(message));}
        pending.clear();
      };
      ws.addEventListener("close",()=>rejectPending("Chrome CDP 連線中斷"));
      ws.addEventListener("message",event=>{
        const message=JSON.parse(event.data);
        if(!message.id)return;
        const slot=pending.get(message.id);
        if(!slot)return;
        pending.delete(message.id);clearTimeout(slot.timer);
        if(message.error)slot.fail(Error(JSON.stringify(message.error)));
        else slot.ok(message.result??{});
      });
      const send=(method,params={})=>new Promise((ok,fail)=>{
        if(ws.readyState!==WebSocket.OPEN){fail(Error("Chrome CDP 未連線："+method));return;}
        const id=++lastId;
        const timer=setTimeout(()=>{pending.delete(id);fail(Error("Chrome CDP 指令逾時："+method));},15000);
        pending.set(id,{ok,fail,timer});
        try{ws.send(JSON.stringify({id,method,params}));}
        catch(e){pending.delete(id);clearTimeout(timer);fail(e);}
      });
      if(attempt>1)console.log("Chrome startup recovered on attempt "+attempt);
      return {send,async stop(){rejectPending("Chrome 已關閉");ws.close();await stopChromeProcess(child);await pause(500);}};
    }catch(e){
      if(ws&&ws.readyState!==WebSocket.CLOSED)ws.close();
      await stopChromeProcess(child);
      const detail="attempt "+attempt+"｜"+e.message+"｜exit="+child.exitCode+"｜signal="+child.signalCode+"｜stderr="+stderr;
      diagnostics.push(detail);console.log("Chrome startup diagnostic: "+detail);
    }
  }
  throw Error("Chrome 啟動兩次皆失敗（不跳過測試）\n"+diagnostics.join("\n"));
}
async function evaluate(cdp,expression){
  const outcome=await cdp.send("Runtime.evaluate",{
    expression,awaitPromise:true,returnByValue:true,userGesture:true
  });
  if(outcome.exceptionDetails)
    throw new Error("Chrome JS 評估錯誤："+JSON.stringify(outcome.exceptionDetails));
  return outcome.result?.value;
}
async function until(cdp,expression,label){
  for(let i=0;i<80;i++){
    if(await evaluate(cdp,expression))return;
    await pause(150);
  }
  throw new Error("Chrome UI 未達指定狀態："+label);
}
async function dismiss(cdp){
  await evaluate(cdp,"(function(){const d=document.getElementById('result-dialog');if(d?.open)document.getElementById('result-dialog-close')?.click();return true;})()");
}
async function click(cdp,selector){
  await dismiss(cdp);
  // 先完成瞬間捲動，再等待前端 scroll handler 同步顯示／隱藏固定狀態列；
  // 直接在同一 JS task 捲動並取 elementFromPoint 會錯把舊遮罩狀態當成按鈕阻擋。
  let info;
  // SPA 可能在第一次捲動後又改變佈局；確認真實視窗命中點後才發送滑鼠事件。
  // 不以 HTMLElement.click() 繞過不可見或被遮住的按鈕。
  for(let attempt=0;attempt<5;attempt++){
    await evaluate(cdp,"(function(){document.querySelector("+JSON.stringify(selector)+")"+
      "?.scrollIntoView({behavior:'instant',block:'center',inline:'nearest'});return true;})()");
    await pause(200+attempt*80);
    info=await evaluate(cdp,"(function(){const e=document.querySelector("+JSON.stringify(selector)+");"+
      "if(!e)return {error:'missing'};if(e.disabled)return {error:'disabled'};"+
      "const r=e.getBoundingClientRect();"+
      "const x=r.left+r.width/2,y=r.top+r.height/2;"+
      "if(!r.width||!r.height)return {error:'zero-size'};"+
      "if(x<0||y<0||x>=innerWidth||y>=innerHeight)"+
      "return {error:'outside-viewport',x,y,viewport:[innerWidth,innerHeight]};"+
      "const point=document.elementFromPoint(x,y);if(!point||!(e===point||e.contains(point)))"+
      "return {error:'blocked',tag:point?.tagName,id:point?.id,x,y};"+
      "return {x,y};})()");
    if(!info.error||["missing","disabled","zero-size"].includes(info.error))break;
  }
  assert.ok(!info.error,"點擊 "+selector+" 受阻："+JSON.stringify(info));
  await cdp.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:info.x,y:info.y});
  await cdp.send("Input.dispatchMouseEvent",{type:"mousePressed",x:info.x,y:info.y,button:"left",clickCount:1});
  await cdp.send("Input.dispatchMouseEvent",{type:"mouseReleased",x:info.x,y:info.y,button:"left",clickCount:1});
}
async function fill(cdp,selector,value){
  const result=await evaluate(cdp,"(function(){const e=document.querySelector("+JSON.stringify(selector)+");"+
    "if(!e)return false;const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;"+
    "setter.call(e,"+JSON.stringify(String(value))+");"+
    "e.dispatchEvent(new Event('input',{bubbles:true}));"+
    "e.dispatchEvent(new Event('change',{bubbles:true}));return true;})()");
  assert.ok(result,"無法填入表單："+selector);
}
// The real server commits before the test simulates a lost response. Record the
// actual UI-generated request payloads; do not synthesize a replay through HTTP.
async function loseBattleResponse(cdp,path){
  await evaluate(cdp,`(()=>{const real=window.fetch.bind(window);
    window.hRetry={lost:false,requests:[]};
    window.fetch=async(input,init)=>{
      const matches=String(input)===${JSON.stringify("/api/"+path)};
      if(matches)window.hRetry.requests.push(JSON.parse(init.body));
      const response=await real(input,init);
      if(matches&&response.ok&&!window.hRetry.lost){window.hRetry.lost=true;throw Error("H測試：交易已完成但回應遺失");}
      return response;
    };return true;})()`);
}
async function verifyBattleRetry(cdp){
  const record=await evaluate(cdp,"window.hRetry");
  assert.equal(record.lost,true);assert.equal(record.requests.length,2);
  assert.ok(record.requests[0].requestId);
  assert.deepEqual(record.requests[1],record.requests[0],"UI 重試必須沿用同一請求及參數");
}
async function browserBattleState(cdp,kind){
  return evaluate(cdp,`(async()=>{const s=await(await fetch('/api/state')).json();
    return {name:s.character.name,money:s.character.money,bank:s.character.bank,kpoint:s.character.kpoint,coupons:s.couponBalance,history:s[${JSON.stringify(kind)}].history};})()`);
}
async function viewport(cdp,width,height){
  await cdp.send("Emulation.setDeviceMetricsOverride",{
    width,height,deviceScaleFactor:1,mobile:width<=768,
    screenWidth:width,screenHeight:height
  });
  await pause(150);
  const actual=await evaluate(cdp,"({width:innerWidth,client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})");
  assert.equal(actual.width,width,"Chrome 視埠寬度不符");
  assert.ok(actual.scroll<=actual.client+8,
    width+"px 文件寬度溢出："+JSON.stringify(actual));
}


const original=new TextDecoder("utf-8",{fatal:true}).decode(readFileSync(resolve(WEB_ROOT,"../command.pl")));
const body=original.slice(original.indexOf("sub mail_do {"));
assert.ok(body.includes("$kpoint -= $in{'okuru_kpoint'};"));
assert.ok(body.includes("$aite_kpoint += $in{'okuru_kpoint'};"));
assert.ok(body.includes('if($kpoint<0)'));
assert.ok(body.includes('Ｋポイントが$in{\'okuru_kpoint\'}Ｐ贈られてきました。'));
assert.ok(body.includes('Ｋポイントを$in{\'okuru_kpoint\'}Ｐ贈りました。'));
const accounts=[["v77_sender","寄信甲"],["v77_receiver","收信乙"],["v77_third","第三丙"]];
const pw="v77-mail-pw-2026";
const message="ありがとう K點附件驗證 <b>文字</b>";
const visible='document.querySelector("#game")?.hidden===false';
test("V77 actual Chrome ordinary K point mail: cancellation, rollback, lost response, account scope, independent copies and restart",{timeout:180000},async()=>{
 const ws=mkdtempSync(join(tmpdir(),"town-v77-mail-")),dir=join(ws,"sqlite");let web,chrome;
 const sql=(fn,write=false)=>{const d=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:!write});try{d.exec("PRAGMA busy_timeout=5000");return fn(d);}finally{d.close();}};
 const snapshot=()=>sql(d=>({
  balances:d.prepare("SELECT name,kpoint FROM characters ORDER BY user_id").all(),
  events:d.prepare("SELECT * FROM private_mail_events ORDER BY id").all(),
  mails:d.prepare("SELECT * FROM gift_mail_messages ORDER BY id").all()
 }));
 const browserPost=(path,data)=>evaluate(chrome,"(async()=>{const r=await fetch('/api/"+path+"',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify("+JSON.stringify(data)+")});return {status:r.status,body:await r.json()};})()");
 const state=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
 const login=async([username,name])=>{
   await until(chrome,'document.querySelector("#auth")?.hidden===false',"登入頁");
   await fill(chrome,'#login-form [name="username"]',username);await fill(chrome,'#login-form [name="password"]',pw);
   await click(chrome,'#login-form button[type=submit]');
   await until(chrome,visible+'&&document.querySelector("#character-name")?.textContent==='+JSON.stringify(name),"帳號 "+name);
 };
 const switchTo=async(account)=>{await click(chrome,"#logout");await login(account);};
 const mailOpen=async()=>{
   await click(chrome,'#facility-shortcuts button[data-facility="mail-panel"]');
   await until(chrome,'document.querySelector("#mail-submit")?.getBoundingClientRect().height>0',"信箱可見");
 };
 const compose=async(recipient,amount)=>{
   await fill(chrome,"#mail-recipient",recipient);await fill(chrome,"#mail-kpoint",String(amount));
   assert.equal(await evaluate(chrome,"(()=>{const e=document.querySelector('#mail-message');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,"+JSON.stringify(message)+");e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return e.value;})()"),message);
 };
 const pending='document.querySelector("#mail-submit")?.textContent==="重送未確認郵件"&&document.querySelector("#mail-submit")?.disabled===false';
 const expectedBalances=(v)=>assert.deepEqual(snapshot().balances.map(row=>({...row})),accounts.map((x,i)=>({name:x[1],kpoint:v[i]})));
 try{
   web=await startWeb(dir,"multi");chrome=await openChrome(join(ws,"chrome"));
   await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
   await chrome.send("Page.navigate",{url:web.url});await until(chrome,'document.querySelector("#auth")?.hidden===false',"登入頁實際載入");
   const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(k=>[k,20]));
   for(const [username,name] of accounts){
     assert.equal((await browserPost("register",{username,password:pw})).status,200);
     assert.equal((await browserPost("character",{name,gender:"male",stats})).status,200);
   }
   sql(d=>{const set=d.prepare("UPDATE characters SET kpoint=? WHERE name=?");for(let i=0;i<3;i++)assert.equal(set.run([12,-4,8][i],accounts[i][1]).changes,1);},true);
   await chrome.send("Page.reload");await until(chrome,visible+'&&document.querySelector("#character-name")?.textContent==="第三丙"',"第三者主畫面");
   await switchTo(accounts[0]);await mailOpen();expectedBalances([12,-4,8]);
   assert.equal((await state()).character.kpoint,12);
   const before=snapshot();
   await compose(accounts[1][1],5);await evaluate(chrome,"window.confirm=()=>false");await click(chrome,"#mail-submit");
   assert.deepEqual(snapshot(),before);
   const req={recipientName:accounts[1][1],message,requestId:"v77_fault_request_01",kpointAmount:5};
   for(const data of [{...req,kpointAmount:13},{...req,kpointAmount:-1},{...req,recipientName:accounts[0][1]}]){
     assert.equal((await browserPost("mail/send",data)).status,400);assert.deepEqual(snapshot(),before);
   }
   sql(d=>d.exec("CREATE TRIGGER v77_mail_fault BEFORE INSERT ON gift_mail_messages WHEN NEW.direction='sent' BEGIN SELECT RAISE(ABORT,'v77 sent fault'); END"),true);
   const fault=await browserPost("mail/send",req);assert.equal(fault.status,400);assert.match(fault.body.error,/v77 sent fault/);assert.deepEqual(snapshot(),before);
   sql(d=>d.exec("DROP TRIGGER v77_mail_fault"),true);
   await evaluate(chrome,"window.confirm=()=>true;window.v77RealFetch=window.fetch.bind(window)");
   await loseBattleResponse(chrome,"mail/send");await click(chrome,"#mail-submit");await until(chrome,pending,"回應遺失且待重送");
   assert.equal(await evaluate(chrome,"window.hRetry.lost"),true);
   assert.equal(await evaluate(chrome,"document.querySelector('#mail-kpoint').disabled"),true);
   expectedBalances([7,1,8]);const committed=snapshot();
   assert.equal(committed.events.length,before.events.length+1);assert.equal(committed.mails.length,before.mails.length+2);
   const receipt=committed.events.at(-1);assert.equal(receipt.kpoint_amount,5);
   const copies=committed.mails.filter(x=>x.private_event_id===receipt.id);assert.equal(copies.length,2);assert.deepEqual(copies.map(x=>x.direction).sort(),["inbox","sent"]);assert.ok(copies.every(x=>x.kpoint_amount===5&&x.message===message));
   const request=await evaluate(chrome,"window.hRetry.requests[0]");assert.equal(request.kpointAmount,5);assert.equal(request.recipientName,accounts[1][1]);assert.equal(request.message,message);
   await switchTo(accounts[1]);await viewport(chrome,768,1024);await mailOpen();
   assert.equal(await evaluate(chrome,"document.querySelector('#mail-submit').textContent"),"寄出私人站內信");
   assert.equal(await evaluate(chrome,"document.querySelector('#mail-kpoint').value"),"0");
   const receiver=await state();assert.equal(receiver.character.kpoint,1);
   const received=receiver.mailbox.find(m=>m.direction==="inbox"&&m.message===message);assert.equal(received.kpointAmount,5);
   assert.ok(await evaluate(chrome,"document.querySelector('#mail-messages').textContent.includes('K 點附件：5 點')"));
   assert.ok(await evaluate(chrome,"document.querySelector('#mail-messages').textContent.includes('<b>文字</b>')&&!document.querySelector('#mail-messages b')"));
   await switchTo(accounts[2]);await viewport(chrome,375,812);await mailOpen();
   assert.equal((await state()).character.kpoint,8);assert.ok(!(await state()).mailbox.some(m=>m.message===message));
   assert.equal((await browserPost("mail/delete",{mailId:received.id})).status,400);assert.deepEqual(snapshot(),committed);
   await switchTo(accounts[0]);await mailOpen();await until(chrome,pending,"原帳號待重送恢復");
   assert.equal(await evaluate(chrome,"document.querySelector('#mail-kpoint').value"),"5");
   await click(chrome,"#mail-submit");await until(chrome,'document.querySelector("#mail-submit")?.textContent==="寄出私人站內信"',"原請求重送確認");
   await verifyBattleRetry(chrome);assert.deepEqual(snapshot(),committed);
   const sent=(await state()).mailbox.find(m=>m.direction==="sent"&&m.message===message);assert.equal(sent.kpointAmount,5);
   await evaluate(chrome,"window.fetch=window.v77RealFetch");
   assert.equal((await browserPost("mail/send",{...request,kpointAmount:4})).status,400);assert.deepEqual(snapshot(),committed);
   assert.equal((await browserPost("mail/delete",{mailId:sent.id})).status,200);
   expectedBalances([7,1,8]);const deleted=snapshot();assert.equal(deleted.mails.length,committed.mails.length-1);assert.ok(deleted.mails.some(m=>m.id===received.id));
   await chrome.stop();chrome=null;await web.stop();web=await startWeb(dir,"multi");
   async function loginHttp([username]){
     const r=await fetch(web.url+"/api/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({username,password:pw})});assert.equal(r.status,200);
     const cookie=r.headers.get("set-cookie")?.split(";")[0];assert.ok(cookie);return {cookie,body:await r.json()};
   }
   const b=await loginHttp(accounts[1]);assert.equal(b.body.character.kpoint,1);assert.ok(b.body.mailbox.some(m=>m.id===received.id&&m.kpointAmount===5));
   const aa=await loginHttp(accounts[0]);assert.equal(aa.body.character.kpoint,7);assert.ok(!aa.body.mailbox.some(m=>m.id===sent.id));
   const replay=await fetch(web.url+"/api/mail/send",{method:"POST",headers:{"Content-Type":"application/json",Cookie:aa.cookie},body:JSON.stringify(request)});
   assert.equal(replay.status,200);assert.equal((await replay.json()).mailResult.replayed,true);assert.deepEqual(snapshot(),deleted);
   console.log("V77_KPOINT_MAIL "+JSON.stringify({actualHTTP:true,realChrome:true,sqlite:true,controlledInitialBalances:true,originalKpointTransfer:true,negativeReceiver:true,cancel:true,faultRollback:true,lostResponse:true,accountScope:true,replay:true,independentCopies:true,literalText:true,restart:true,widths:[1440,768,375],human:false}));
 }finally{await chrome?.stop();await web?.stop();rmSync(ws,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});
