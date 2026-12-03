// 實際 Chrome CDP 瀏覽器操作；不使用 jsdom／假 DOM，亦不宣稱真人手動驗收。
// 此測試只讀原版 CGI 商品來源，資料寫在作業系統暫存 DATA_DIR。
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

let WEB_ROOT;
const t0=Date.parse("2026-11-29T12:00:00Z");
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
  const preload="import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module';import {existsSync,readFileSync,unlinkSync} from 'node:fs';Date.now=()=>"+t0+";Math.random=()=>0.5;const file="+JSON.stringify(join(dir,"v04-browser-die"))+";crypto.randomInt=(a,b)=>{const lo=b===undefined?0:a,hi=b===undefined?a:b;if(lo===0&&hi===36&&existsSync(file)){const v=Number(readFileSync(file,'utf8'));unlinkSync(file);return v;}return lo;};syncBuiltinESMExports();";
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


const root=resolve(process.argv[2]);WEB_ROOT=join(root,"web");
const git=(...args)=>{const r=spawnSync("git",args,{cwd:root,encoding:"utf8"});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
assert.equal(git("rev-parse","74dfc93a067f8f2cdc11f6799ffcca6fe7a32164^{tree}"),"fb727c01b128e716b3852bab808b7c8f48179986");
assert.deepEqual(git("diff","--name-only","74dfc93a067f8f2cdc11f6799ffcca6fe7a32164","HEAD").split("\n").filter(Boolean).sort(),[".github/workflows/v17-enterprise-regression-board.yml","web/docs/validation/V17-ENTERPRISE-REGRESSION-BOARD.md","web/scripts/v14-enterprise-chrome.mjs","web/tests/v15-enterprise-http-tax.test.mjs","web/tests/v16-enterprise-actor-daily-http.test.mjs","web/tests/v17-enterprise-board-http.test.mjs"]);
const workspace=mkdtempSync(join(tmpdir(),"town-v14-enterprise-")),dir=join(workspace,"sqlite");
let web,chrome;
const state=()=>fetch(web.url+"/api/state").then(r=>r.json());
const get=async route=>{const r=await fetch(web.url+"/api/"+route);assert.equal(r.status,200);return r.json();};
const select=async(selector,value)=>{const v=await evaluate(chrome,"(()=>{const e=document.querySelector("+JSON.stringify(selector)+");e.value="+JSON.stringify(value)+";e.dispatchEvent(new Event('change',{bubbles:true}));return e.value;})()");assert.equal(v,value);};
const result=msg=>until(chrome,"document.querySelector('#result-dialog')?.open&&document.querySelector('#result-dialog-message')?.textContent.includes("+JSON.stringify(msg)+")",msg);
async function clickMap(col){await click(chrome,'#town-map button[aria-label^="A'+col+'："]');}
function stored(){const d=new DatabaseSync(join(dir,"solo.sqlite"),{readOnly:true});try{return Object.fromEntries(["characters","houses","enterprise_buildings","enterprise_employees","enterprise_receipts","house_remodel_events","bank_tax_state","bank_ledger","town_maps"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));}finally{d.close();}}
try{
 web=await startWeb(dir);chrome=await openChrome(join(workspace,"chrome"));
 await chrome.send("Page.enable");await chrome.send("Runtime.enable");await chrome.send("Emulation.setTimezoneOverride",{timezoneId:"UTC"});
 await viewport(chrome,1440,900);await chrome.send("Page.navigate",{url:web.url});
 await until(chrome,"!document.querySelector('#create')?.hidden","建角");await fill(chrome,'#create-form [name="name"]',"V14企業驗證");await click(chrome,"#create-submit");await until(chrome,"!document.querySelector('#game')?.hidden","建角完成");
 // Controlled wealth and map fixture; all subsequent transactions through the real UI.
 const {storeTownMap}=await import("../src/town-storage.mjs");const db=new DatabaseSync(join(dir,"solo.sqlite"));try{db.exec("PRAGMA busy_timeout=5000; UPDATE characters SET town_id=3,money=200000000,bank=0");storeTownMap(db,3,{tiles:Array(192).fill("空地")},"web-edited");}finally{db.close();}
 await click(chrome,"#refresh");await until(chrome,"document.querySelector('#money').textContent.includes('200,000,000')&&document.querySelector('#town-map button[aria-label^=\"A1：住宅用空地\"]')","受控資金與空地");
 await evaluate(chrome,"window.confirm=()=>true");
 await clickMap(1);await select("#house-design","house/kamakura.gif");await select("#house-interior","3");await select("#house-payment","cash");
 assert.equal(await evaluate(chrome,"document.querySelector('#house-submit').disabled"),false);
 await click(chrome,"#house-submit");await until(chrome,"document.querySelectorAll('#owned-houses .owned-house').length===1&&!document.querySelector('#enterprise-build-panel').hidden","一般住宅完成");
 const home=await state();assert.equal(home.houses.length,1);
 await clickMap(2);await select('#enterprise-build-panel select[name="kind"]',"operation");await select('#enterprise-build-panel select[name="image"]',"house/kamakura.gif");await select('#enterprise-build-panel select[name="payment"]',"cash");
 await evaluate(chrome,"window.confirm=()=>false");const before=stored();await click(chrome,"#enterprise-build-panel button");await until(chrome,"!document.querySelector('#enterprise-build-panel button').disabled","取消建造");
 assert.deepEqual(stored(),before);
 await evaluate(chrome,"window.confirm=()=>true");await click(chrome,"#enterprise-build-panel button");await result("追加建物已建造");
 const built=await state();const company=built.houses.find(h=>h.kind==="operation");assert.ok(company);assert.equal(built.character.money,home.character.money-7000000);
 assert.equal(stored().enterprise_buildings.length,1);
 await viewport(chrome,768,900);
 await clickMap(2);await until(chrome,"!document.querySelector('#enterprise-visit-panel').hidden&&document.querySelector('#enterprise-visit-title').textContent==='運營公司'","真地圖進入企業");
 assert.match(await evaluate(chrome,"document.querySelector('#enterprise-visit-body').textContent"),/員工 1 \/ 5/);
 const clickText=async(container,label)=>{const index=await evaluate(chrome,"[...document.querySelectorAll("+JSON.stringify(container+" button")+")].findIndex(b=>b.textContent==="+JSON.stringify(label)+")");assert.ok(index>=0,label);await evaluate(chrome,"[...document.querySelectorAll("+JSON.stringify(container+" button")+")]["+index+"].setAttribute('data-v14-click','yes')");await click(chrome,container+" button[data-v14-click='yes']");};
 await clickText("#enterprise-visit-body","新增員工");await result("企業操作完成");
 let view=await get("enterprise/overview?houseId="+company.id);assert.equal(view.employees.length,2);
 await dismiss(chrome);await select("#enterprise-visit-body label:nth-of-type(1) select","0");await select("#enterprise-visit-body label:nth-of-type(2) select","kokugo");await select("#enterprise-visit-body label:nth-of-type(3) select","10");
 await clickText("#enterprise-visit-body","確認教育");await result("教育完成");
 view=await get("enterprise/overview?houseId="+company.id);assert.equal(view.employees[0].stats.kokugo,1);assert.equal(view.employees[1].stats.kokugo,0);
 const trained=await state();assert.equal(trained.character.money,built.character.money-20000);assert.equal(trained.character.stats.kokugo,built.character.stats.kokugo-10);
 await dismiss(chrome);await viewport(chrome,375,812);await click(chrome,"#enterprise-visit-close");
 const form="#owned-houses .owned-house:nth-child(2) .house-remodel-form";
 await select(form+" select","house/kamakura.gif");await click(chrome,form+" button");await result("追加建物改裝完成");
 const remodeled=await state();assert.equal(remodeled.character.money,trained.character.money-1000000);assert.equal(remodeled.houses.find(h=>h.id===company.id).interiorRank,company.interiorRank);
 const saved=stored();assert.equal(saved.house_remodel_events.length,1);assert.equal(saved.enterprise_buildings.length,1);
 await web.stop();web=await startWeb(dir);await chrome.send("Page.navigate",{url:web.url});
 await until(chrome,"!document.querySelector('#game')?.hidden||!document.querySelector('#solo-lobby')?.hidden","重啟");
 if(await evaluate(chrome,"!document.querySelector('#solo-lobby')?.hidden"))await click(chrome,"#solo-continue");
 await until(chrome,"!document.querySelector('#game')?.hidden","繼續遊戲");
 const restored=await state();assert.equal(restored.character.money,remodeled.character.money);assert.equal(restored.houses.length,2);await clickMap(2);
 await until(chrome,"!document.querySelector('#enterprise-visit-panel').hidden&&document.querySelector('#enterprise-visit-body').textContent.includes('員工 2 / 5')","重啟後企業進入");
 view=await get("enterprise/overview?houseId="+company.id);assert.equal(view.employees[0].stats.kokugo,1);assert.equal(view.employees.length,2);
 console.log("V14_ENTERPRISE_CHROME "+JSON.stringify({candidate:"74dfc93a067f8f2cdc11f6799ffcca6fe7a32164",widths:[1440,768,375],home:true,buildCost:7000000,cancel:true,trainCost:20000,employeeGain:1,remodelCost:1000000,hire:true,restart:true,controlled:true,human:false}));
}finally{await chrome?.stop();await web?.stop();rmSync(workspace,{recursive:true,force:true,maxRetries:50,retryDelay:200});}
