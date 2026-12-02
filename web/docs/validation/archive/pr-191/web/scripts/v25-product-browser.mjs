// 實際 Chrome CDP 瀏覽器操作；不使用 jsdom／假 DOM，亦不宣稱真人手動驗收。
// 此測試只讀原版 CGI 商品來源，資料寫在作業系統暫存 DATA_DIR。
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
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
async function startWeb(dir,mode="solo",fixedPort=null){
  const port=fixedPort??await freePort();
  // Controlled server-only clock: actual UI/HTTP transactions, no item timestamp edit.
  const clockFile=join(dir,"v25-clock.txt");
  const preload="import {readFileSync} from 'node:fs';Date.now=()=>Number(readFileSync("+JSON.stringify(clockFile)+",'utf8'));";
  const child=spawn(process.execPath,["--import","data:text/javascript,"+encodeURIComponent(preload),"src/server.mjs"],{
    cwd:WEB_ROOT,env:{...process.env,GAME_MODE:mode,
      HOST:"127.0.0.1",PORT:String(port),DATA_DIR:dir,GAME_TIMEZONE:"UTC"}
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
const dir=mkdtempSync(join(tmpdir(),"v25-product-"));let web,chrome;
const stats=Object.fromEntries("kokugo suugaku rika syakai eigo ongaku bijutu looks tairyoku kenkou speed power wanryoku kyakuryoku love unique etti".split(" ").map(k=>[k,20]));
const password="V25-controlled-password";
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

const state=()=>ev("(async()=>{const r=await fetch('/api/state');if(!r.ok)throw Error('state '+r.status);return r.json()})()");
async function map(col,title){
 await click(chrome,'#town-map button[aria-label^="A'+col+'："]');
 await wait("document.querySelector('#enterprise-visit-panel')?.hidden===false&&document.querySelector('#enterprise-visit-title')?.textContent==="+JSON.stringify(title),"真地圖進入 "+title);
 await closeResult();
}
const dbRead=fn=>{const d=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:true});try{return fn(d);}finally{d.close();}};
const stored=()=>dbRead(d=>Object.fromEntries(["enterprise_manufacturing_days","player_manufactured_stock","enterprise_resale_items","enterprise_receipts","player_shop_sales","legacy_inventory_items","bank_ledger"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
const balance=id=>dbRead(d=>d.prepare("SELECT money,bank FROM characters WHERE user_id=?").get(id));
async function fillLabel(prefix,value){
 const expr="[...document.querySelectorAll('#enterprise-visit-body label')].find(e=>e.textContent.startsWith("+JSON.stringify(prefix)+")&&e.querySelector('input'))?.querySelector('input')";
 await type(await selFor(expr),value);
}
async function lost(path,action,drop){
 await ev("(()=>{const real=window.fetch.bind(window);window.v25Trace={requests:[],lost:false};window.fetch=async(input,init)=>{const match=String(input)==="+JSON.stringify("/api/"+path)+"&&init?.method==='POST'&&JSON.parse(init.body).action==="+JSON.stringify(action)+";if(match)window.v25Trace.requests.push(JSON.parse(init.body));const response=await real(input,init);if(match&&response.ok&&"+JSON.stringify(drop)+"&&!window.v25Trace.lost){window.v25Trace.lost=true;throw Error('V25 controlled response loss after commit');}return response;};return true;})()");
}
async function pendingAfterLoss(){
 await wait("window.v25Trace?.lost===true&&document.querySelector('#enterprise-retry-pending')?.disabled===false","回應遺失且正式重送入口可用");
 const trace=await ev("window.v25Trace");assert.equal(trace.requests.length,1);assert.ok(trace.requests[0].requestId);
 await closeResult();return trace.requests[0];
}
async function replay(path,action,request){
 await click(chrome,"#facility-tab-house");
 await wait("document.querySelector('#enterprise-retry-pending')?.disabled===false","重新載入後仍有本人重送");
 await lost(path,action,false);
 await click(chrome,"#enterprise-retry-pending");
 await wait("document.querySelector('#result-dialog')?.open===true","正式重送回應");
 assert.match(await ev("document.querySelector('#result-dialog-message').textContent"),/未重複執行/);
 assert.deepEqual((await ev("window.v25Trace")).requests,[request]);
 await closeResult();
 await wait("!document.querySelector('#enterprise-retry-pending')","已確認後清除重送入口");
}
let company,home,resale,product;
try{
 const fixtureNow=1795953600000;
 writeFileSync(join(dir,"v25-clock.txt"),String(fixtureNow));
 web=await startWeb(dir,"multi");
 for(const who of ["v25alice","v25bob"]){await fixture("register",{username:who,password},who);await fixture("character",{name:who,gender:"other",stats},who);}
 const db=new DatabaseSync(join(dir,"multi.sqlite"));try{
 db.exec("PRAGMA busy_timeout=5000");storeTownMap(db,3,{tiles:Array(192).fill("空地")},"web-edited");
 db.prepare("UPDATE characters SET town_id=3,money=200000000,bank=0,stats_json=?").run(JSON.stringify(Object.fromEntries(Object.keys(stats).map(k=>[k,10000]))));
 }finally{db.close();}
 home=(await fixture("house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},"v25alice")).houseResult.houseId;
 await fixture("house/room/config",{houseId:home,slots:[{type:"1",title:"V25商品商店",url:""}]},"v25alice");
 await fixture("shop/config",{houseId:home,category:"書籍",title:"V25原創商品"},"v25alice");
 company=(await fixture("enterprise/build",{kind:"corporation",image:"house/kamakura.gif",row:0,column:1,payment:"cash",requestId:"v25_company_build"},"v25alice")).enterpriseResult.houseId;
 await fixture("house/build",{row:0,column:2,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},"v25bob");
 resale=(await fixture("enterprise/build",{kind:"resale",image:"house/kamakura.gif",row:0,column:3,payment:"cash",requestId:"v25_resale_build"},"v25bob")).enterpriseResult.houseId;
 const seed=new DatabaseSync(join(dir,"multi.sqlite"));try{
 const e=JSON.parse(seed.prepare("SELECT data_json FROM enterprise_employees WHERE owner_user_id=1 AND kind='corporation' AND slot=0").get().data_json);e.stats.kokugo=20000;e.foodTenths=1000;
 seed.prepare("UPDATE enterprise_employees SET data_json=? WHERE owner_user_id=1 AND kind='corporation' AND slot=0").run(JSON.stringify(e));
 }finally{seed.close();}
 chrome=await openChrome(join(dir,"chrome"));await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);await chrome.send("Page.navigate",{url:web.url});
 await login("v25alice");await map(2,"股份有限公司");await clickText("查閱製造材料");
 await wait("[...document.querySelectorAll('#enterprise-visit-body button')].some(b=>b.textContent==='查詢製造報價並生產'&&!b.disabled)","製造表單");
 await fillLabel("品名","V25製造書");await fillLabel("國語（材料","10");await fillLabel("熱量（kcal）","0.5");await fillLabel("庫存","150");await fillLabel("耐久","1");await fillLabel("原價（問屋價）","10");
 await ev("window.confirm=(s)=>{window.v25Quote=s;return false;}");
 const beforeCancel=stored();await clickText("查詢製造報價並生產");
 await wait("typeof window.v25Quote==='string'&&[...document.querySelectorAll('#enterprise-visit-body button')].some(b=>b.textContent==='查詢製造報價並生產'&&!b.disabled)","取消後表單可用");
 assert.match(await ev("window.v25Quote"),/庫存 150；耐久 1；原價 10 元/);assert.deepEqual(stored(),beforeCancel);
 // Reenter fields because the real render rebuilds the form after cancellation.
 await fillLabel("品名","V25製造書");await fillLabel("國語（材料","10");await fillLabel("熱量（kcal）","0.5");await fillLabel("庫存","150");await fillLabel("耐久","1");await fillLabel("原價（問屋價）","10");
 await ev("window.confirm=(s)=>{window.v25Quote=s;return true;}");
 await lost("enterprise/manufacture","produce",true);await clickText("查詢製造報價並生產");
 const manufacture=await pendingAfterLoss();let committed=stored();assert.equal(committed.enterprise_manufacturing_days.length,1);assert.equal(committed.player_manufactured_stock.length,1);assert.equal(committed.player_manufactured_stock[0].quantity,150);assert.equal(committed.player_manufactured_stock[0].unit_price,10);product=committed.player_manufactured_stock[0].name;
 await chrome.send("Page.reload");await wait("document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==='v25alice'","製造回應遺失後重新載入");
 await login("v25bob");await click(chrome,"#facility-tab-house");assert.equal(await ev("!!document.querySelector('#enterprise-retry-pending')"),false);
 await login("v25alice");await replay("enterprise/manufacture","produce",manufacture);assert.deepEqual(stored(),committed);
 await map(2,"股份有限公司");await clickText("查閱製造材料");await wait("document.querySelector('#enterprise-visit-body')?.textContent.includes('本日已完成生產')","每日一次限制");
 await login("v25bob");await map(2,"股份有限公司");assert.doesNotMatch(await text(),/查閱製造材料/);
 await click(chrome,'#town-map button[aria-label^="A1："]');await wait("document.querySelector('#room-panel')?.hidden===false&&document.querySelector('#room-body .training-tile')","住宅商店真商品");
 const buyer=balance(2);await ev("window.confirm=()=>true");await click(chrome,"#room-body .training-tile button");await wait("document.querySelector('#result-dialog')?.open===true","住宅商店購買回應");assert.match(await ev("document.querySelector('#result-dialog-message').textContent"),/已購入/);await closeResult();
 // Frozen command.pl::buy_syouhin L2023–2024,2232–2234: same-town residence gives floor(price/10) cashback.
 assert.equal(balance(2).money,buyer.money-20+Math.floor(20/10));let purchased=stored();assert.equal(purchased.player_shop_sales.at(-1).paid,20);assert.equal(purchased.player_shop_sales.at(-1).cashback,2);assert.equal(purchased.player_manufactured_stock[0].quantity,149);assert.equal(purchased.legacy_inventory_items.filter(x=>x.user_id===2&&x.original_name===product).length,1);
 // Frozen basic.cgi L5 = 60; mothimonohanbai.cgi L349 rejects before purchase + wait.
 const originalBasic=decodeLegacyText(readFileSync(join(WEB_ROOT,"..","basic.cgi")));
 assert.match(originalBasic,/\$uritobasi_kisei\s*=\s*60\s*;/);
 const acquiredRow=purchased.legacy_inventory_items.find(x=>x.user_id===2&&x.original_name===product);
 assert.equal(acquiredRow.purchased_at,Math.floor(fixtureNow/1000));
 assert.equal(acquiredRow.durability_unit,"回");
 const resaleView=()=>ev("(async()=>{const r=await fetch('/api/enterprise/resale?houseId="+resale+"');if(!r.ok)throw Error('resale '+r.status);return r.json()})()");
 const beforeWait=stored();
 await map(4,"持有物販賣店");
 assert.match(await text(),/目前沒有符合條件的持有物/);
 assert.equal((await resaleView()).sources.some(x=>x.itemId===acquiredRow.id),false);
 writeFileSync(join(dir,"v25-clock.txt"),String(fixtureNow+59000));
 await clickText("重新訪問");
 await wait("document.querySelector('#enterprise-visit-body')?.textContent.includes('目前沒有符合條件的持有物')","購入後59秒不得上架");
 assert.equal((await resaleView()).sources.some(x=>x.itemId===acquiredRow.id),false);
 assert.deepEqual(stored(),beforeWait);
 writeFileSync(join(dir,"v25-clock.txt"),String(fixtureNow+60000));
 await clickText("重新訪問");
 await wait("[...document.querySelectorAll('#enterprise-visit-body button')].some(b=>b.textContent==='上架販賣'&&!b.disabled)","購入後60秒持有物販賣店上架入口");
 assert.ok((await resaleView()).sources.some(x=>x.itemId===acquiredRow.id));
 assert.deepEqual(stored(),beforeWait);
 console.log("V25_RESALE_COOLDOWN "+JSON.stringify({before:59,eligible:60,sourceLine:acquiredRow.source_line,controlled:true}));
 assert.match(await text(),/V25製造書/);await fillLabel("販賣價","25");await ev("window.confirm=()=>true");await clickText("上架販賣");
 await wait("document.querySelector('#result-dialog')?.open===true","上架回應");assert.match(await ev("document.querySelector('#result-dialog-message').textContent"),/企業操作完成/);await closeResult();
 const listed=stored();assert.equal(listed.enterprise_resale_items.length,1);assert.equal(listed.enterprise_resale_items[0].status,"active");assert.equal(listed.legacy_inventory_items.filter(x=>x.user_id===2&&x.original_name===product).length,0);
 await login("v25alice");await map(4,"持有物販賣店");assert.doesNotMatch(await text(),/上架販賣|領回（免費）/);
 const beforeBuy=balance(1),seller=balance(2);
 await ev("window.confirm=()=>true");await lost("enterprise/resale","buy",true);await clickText("購買");const buy=await pendingAfterLoss();
 committed=stored();assert.equal(balance(1).money,beforeBuy.money-25);assert.equal(balance(2).bank,seller.bank+25);assert.equal(committed.enterprise_resale_items[0].status,"transferred");assert.equal(committed.legacy_inventory_items.filter(x=>x.user_id===1&&x.original_name===product&&x.original_id==="__web_resale__").length,1);
 const restartPort=Number(new URL(web.url).port);await web.stop();web=await startWeb(dir,"multi",restartPort);await chrome.send("Page.navigate",{url:web.url});
 await wait("document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==='v25alice'","販賣回應遺失後真伺服器重啟");
 // Same origin is required for the browser sessionStorage receipt; real server restart uses the same port.
 await replay("enterprise/resale","buy",buy);assert.deepEqual(stored(),committed);
 await map(4,"持有物販賣店");assert.doesNotMatch(await text(),/V25製造書/);
 await viewport(chrome,375,812);assert.deepEqual(dbRead(d=>d.prepare("PRAGMA foreign_key_check").all()),[]);
 console.log("V25_PRODUCT_BROWSER "+JSON.stringify({manufacture:true,quoteCancel:true,onePerDay:true,ownerScope:true,lostManufactureReplay:true,shopPurchase:true,resale:true,lostResaleReplay:true,sqlite:true,controlled:true,human:false}));
}finally{await chrome?.stop();await web?.stop();rmSync(dir,{recursive:true,force:true,maxRetries:50,retryDelay:200});}
