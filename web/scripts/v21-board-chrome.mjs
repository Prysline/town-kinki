// 實際 Chrome CDP 瀏覽器操作；不使用 jsdom／假 DOM，亦不宣稱真人手動驗收。
// 此測試只讀原版 CGI 商品來源，資料寫在作業系統暫存 DATA_DIR。
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { settleDailyIllnessEvent } from "../src/events.mjs";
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
  // V21 explicitly closes a visible dialog by real CDP click.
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
import {storeTownMap} from "../src/town-storage.mjs";
const dir=mkdtempSync(join(tmpdir(),"v21-board-"));let web,chrome;
const stats=Object.fromEntries("kokugo suugaku rika syakai eigo ongaku bijutu looks tairyoku kenkou speed power wanryoku kyakuryoku love unique etti".split(" ").map(k=>[k,20]));
const password="V21-controlled-password";
const session={};
async function fixture(path,data,who){
 const resp=await fetch(web.url+"/api/"+path,{method:"POST",headers:{"Content-Type":"application/json",...(session[who]?{Cookie:session[who]}:{})},body:JSON.stringify(data)});
 const obj=await resp.json();assert.equal(resp.status,200,path+" "+JSON.stringify(obj).slice(0,500));
 const c=resp.headers.get("set-cookie");if(c)session[who]=c.split(";")[0];return obj;
}
const ev=s=>evaluate(chrome,s),wait=(s,label)=>until(chrome,s,label);
const panel="#enterprise-visit-body";
const text=()=>ev("document.querySelector('#enterprise-visit-body').textContent");
async function selFor(expr){
 const path=await ev("(()=>{const e=("+expr+");if(!e)return null;let n=e,p=[];while(n&&n!==document.body){if(n.id){p.unshift('#'+CSS.escape(n.id));break;}let k=1;for(let a=n.previousElementSibling;a;a=a.previousElementSibling)k++;p.unshift(n.localName+':nth-child('+k+')');n=n.parentElement;}return p.join(' > ');})()");
 assert.ok(path,"DOM target missing: "+expr);return path;
}
async function clickText(label,within=panel){
 const expr="[...document.querySelectorAll("+JSON.stringify(within+" button")+")].find(e=>e.textContent==="+JSON.stringify(label)+")";
 await click(chrome,await selFor(expr));
}
async function type(selector,value){
 await click(chrome,selector);
 await chrome.send("Input.dispatchKeyEvent",{type:"rawKeyDown",key:"a",code:"KeyA",modifiers:2,windowsVirtualKeyCode:65});
 await chrome.send("Input.dispatchKeyEvent",{type:"keyUp",key:"a",code:"KeyA",modifiers:2,windowsVirtualKeyCode:65});
 await chrome.send("Input.insertText",{text:value});
 assert.equal(await ev("document.querySelector("+JSON.stringify(selector)+").value"),value);
}
async function closeResult(){
 if(await ev("document.querySelector('#result-dialog')?.open===true"))await click(chrome,"#result-dialog-close");
 await wait("document.querySelector('#result-dialog')?.open===false","通知已關閉");
}
async function login(who){
 if(await ev("document.querySelector('#game')?.hidden===false")){await closeResult();await click(chrome,"#logout");await wait("document.querySelector('#result-dialog')?.open===true&&document.querySelector('#result-dialog-message')?.textContent.includes('已登出多人模式帳號')","正式登出通知");await closeResult();}
 await wait("document.querySelector('#auth')?.hidden===false&&!!document.querySelector('#login-form [name=username]')","登入表單");
 await type("#login-form [name=username]",who);await type("#login-form [name=password]",password);
 await click(chrome,"#login-form button[type=submit]");
 await wait("document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==="+JSON.stringify(who),"登入 "+who);
 await closeResult();
}
async function openBoard(){
 await click(chrome,'#town-map button[aria-label^="A2："]');
 await wait("document.querySelector('#enterprise-visit-panel')?.hidden===false&&document.querySelector('#enterprise-visit-title')?.textContent==='股份有限公司'&&document.querySelector('#enterprise-visit-body')?.textContent.includes('公司留言板與役員')","地圖進入公司");
 await closeResult();
}
const view=()=>ev("(async()=>{const r=await fetch('/api/enterprise/overview?houseId="+houseId+"');if(!r.ok)throw Error('overview '+r.status);return r.json()})()");
let houseId;
async function ready(){
 await wait("[...document.querySelectorAll('#enterprise-visit-body button')].some(b=>b.textContent==='送出留言'&&!b.disabled)","留言板可操作");
}
async function post(index,body,status){
 await ready();
 const selector=await selFor("document.querySelectorAll('#enterprise-visit-body textarea')["+index+"]");
 await type(selector,body);
 if(status){
  const ss=await selFor("[...document.querySelectorAll('#enterprise-visit-body select')].filter(e=>[...e.options].some(o=>o.value==="+JSON.stringify(status)+"))[0]");
  await click(chrome,ss);
  await chrome.send("Input.dispatchKeyEvent",{type:"rawKeyDown",key:"End",code:"End",windowsVirtualKeyCode:35});
  await chrome.send("Input.dispatchKeyEvent",{type:"keyUp",key:"End",code:"End",windowsVirtualKeyCode:35});
  await chrome.send("Input.dispatchKeyEvent",{type:"rawKeyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
  await chrome.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
  assert.equal(await ev("document.querySelector("+JSON.stringify(ss)+").value"),status);
 }
 const send=await selFor("[...document.querySelectorAll('#enterprise-visit-body button')].filter(e=>e.textContent==='送出留言')["+index+"]");
 await click(chrome,send);
 await wait("document.querySelector('#result-dialog')?.open===true","留言回應");
 assert.match(await ev("document.querySelector('#result-dialog-message').textContent"),/企業操作完成/);
 await closeResult();await ready();
}
async function act(label){
 await clickText(label);
 await wait("document.querySelector('#result-dialog')?.open===true","管理回應 "+label);
 assert.match(await ev("document.querySelector('#result-dialog-message').textContent"),/企業操作完成/);
 await closeResult();await ready();
}
const payload="<img src=x onerror=\"window.__v21Injected=1\"><svg onload=\"window.__v21Injected=2\"></svg> V21";
async function safe(){
 const actual=await ev("(()=>{const p=[...document.querySelectorAll('#enterprise-visit-body p')].find(e=>e.textContent==="+JSON.stringify(payload)+");return {exact:!!p,children:p?.children.length,unsafe:document.querySelectorAll('#enterprise-visit-body img[src=x],#enterprise-visit-body svg[onload]').length,injected:window.__v21Injected??null}})()");
 assert.deepEqual(actual,{exact:true,children:0,unsafe:0,injected:null});
}
try{
 web=await startWeb(dir,"multi");
 for(const who of ["v21alice","v21bob","v21carol"]){await fixture("register",{username:who,password},who);await fixture("character",{name:who,gender:"other",stats},who);}
 const db=new DatabaseSync(join(dir,"multi.sqlite"));try{
 db.exec("PRAGMA busy_timeout=5000");
 storeTownMap(db,3,{tiles:Array(192).fill("空地")},"web-edited");
 db.prepare("UPDATE characters SET town_id=3,money=200000000,bank=0,stats_json=?").run(JSON.stringify(Object.fromEntries(Object.keys(stats).map(k=>[k,10000]))));
 }finally{db.close();}
 await fixture("house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},"v21alice");
 houseId=(await fixture("enterprise/build",{kind:"corporation",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"v21_fixture_build"},"v21alice")).enterpriseResult.houseId;
 chrome=await openChrome(join(dir,"chrome"));await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);await chrome.send("Page.navigate",{url:web.url});
 await login("v21bob");await openBoard();assert.equal((await view()).board.member,null);assert.doesNotMatch(await text(),/會員留言板|核准入會|指定退會/);
 await post(0,"V21 bob join","join");
 await login("v21alice");await openBoard();assert.match(await text(),/V21 bob join/);await act("核准入會");assert.equal((await view()).board.officers.length,2);
 await login("v21bob");await openBoard();assert.match(await text(),/會員留言板/);assert.equal((await view()).canTrain,true);
 await post(1,payload,"");await safe();
 await login("v21carol");await openBoard();assert.equal((await view()).board.member,null);assert.doesNotMatch(await text(),/window\.__v21Injected|會員留言板|指定退會/);
 await post(0,"V21 carol join","join");
 await login("v21alice");await openBoard();await safe();
 // Owner rejects the pending application via its actual delete control (original management semantics).
 const reject=await selFor("[...document.querySelectorAll('#enterprise-visit-body p')].find(e=>e.textContent==='V21 carol join')?.parentElement.querySelector('button:nth-of-type(2)')");
 await ev("window.confirm=()=>true");await click(chrome,reject);await wait("document.querySelector('#result-dialog')?.open===true","刪除申請回應");assert.match(await ev("document.querySelector('#result-dialog-message').textContent"),/企業操作完成/);await closeResult();await ready();
 assert.equal((await view()).board.officers.length,2);assert.doesNotMatch(await text(),/V21 carol join/);
 await viewport(chrome,768,1024);await safe();
 await login("v21bob");await openBoard();await post(1,"V21 bob leave","leave");
 await login("v21alice");await openBoard();await act("核准退會");assert.equal((await view()).board.officers.length,1);
 await login("v21bob");await openBoard();assert.equal((await view()).board.member,null);assert.doesNotMatch(await text(),/會員留言板/);await post(0,"V21 bob rejoin","join");
 await login("v21alice");await openBoard();await act("核准入會");
 await ev("window.confirm=()=>true");const dismissal=await selFor("[...document.querySelectorAll('#enterprise-visit-body textarea')].at(-1)");await type(dismissal,"V21 dismissal");await act("指定退會");assert.equal((await view()).board.officers.length,1);
 await viewport(chrome,375,812);await safe();
 const db2=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:true});try{assert.equal(db2.prepare("SELECT count(*) n FROM enterprise_board_posts WHERE body=?").get(payload).n,1);assert.deepEqual(db2.prepare("PRAGMA foreign_key_check").all(),[]);}finally{db2.close();}
 await web.stop();web=await startWeb(dir,"multi");await chrome.send("Page.navigate",{url:web.url});
 await wait("document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==='v21alice'","真伺服器重啟後登入狀態");
 await openBoard();await safe();assert.equal((await view()).board.officers.length,1);
 console.log("V21_BOARD_CHROME "+JSON.stringify({join:true,rejectDelete:true,leave:true,dismiss:true,memberPrivacy:true,domSafe:true,sqlite:true,restart:true,widths:[1440,768,375],controlled:true,human:false}));
}finally{await chrome?.stop();await web?.stop();rmSync(dir,{recursive:true,force:true,maxRetries:50,retryDelay:200});}
