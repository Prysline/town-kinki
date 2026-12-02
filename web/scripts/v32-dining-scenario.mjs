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
  const child=spawn(process.execPath,["--import","data:text/javascript,"+encodeURIComponent("import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module';Date.now=()=>1795953600000;Math.random=()=>0.5;let seed=123456789;crypto.randomInt=(...args)=>{let cb=typeof args.at(-1)==='function'?args.pop():null;const [min,max]=args.length===1?[0,args[0]]:args;if(!Number.isSafeInteger(min)||!Number.isSafeInteger(max)||max<=min)throw RangeError('test randomInt bounds');seed=(Math.imul(seed,1664525)+1013904223)>>>0;const v=min+Math.floor(seed/4294967296*(max-min));if(cb){queueMicrotask(()=>cb(null,v));return;}return v;};syncBuiltinESMExports();"),"src/server.mjs"],{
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

test("Chrome M1：食堂雙菜單、實際用餐扣款庫存及冷卻",{timeout:90000},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-dining-"));
  let web=null,chrome=null;
  try{
    web=await startWeb(join(workspace,"sqlite"));chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});await until(chrome,"document.querySelector('#create')?.hidden===false&&!!document.querySelector('#create-form [name=name]')&&document.readyState!=='loading'","建角");
    await evaluate(chrome,"window.confirm=()=>true");await fill(chrome,'#create-form [name="name"]',"食堂模組居民");await click(chrome,"#create-submit");
    await until(chrome,"document.querySelector('#game')?.hidden===false&&Boolean(document.querySelector('#character-name')?.textContent)","主畫面");
    await click(chrome,"#solo-starter-create");await until(chrome,"document.querySelector('#solo-starter-town')?.hidden===true","試玩街區完成");
    await click(chrome,"#facility-tab-dining");await until(chrome,"!document.querySelector('#facility-pane-dining').hidden","食堂分頁");
    const get=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    const selectMenu=async menu=>{
      await evaluate(chrome,"(()=>{const e=document.querySelector('#meal-menu');e.value="+JSON.stringify(menu)+";e.dispatchEvent(new Event('change',{bubbles:true}));})()");
    };
    const rows=()=>evaluate(chrome,"Array.from(document.querySelectorAll('#meal-list .training-tile'),e=>({name:e.querySelector('strong').textContent,text:e.textContent,disabled:e.querySelector('button').disabled}))");
    const capture=async label=>{
      const selectors=["#meal-status","#meal-menu-day","#meal-menu","#meal-list"];
      const dom=await evaluate(chrome,"(()=>"+JSON.stringify(selectors)+".map(s=>{const r=document.querySelector(s);if(!r)return null;return {selector:s,html:r.innerHTML,controls:[...r.querySelectorAll('input,button,select')].map(e=>({tag:e.tagName,text:e.textContent,value:e.value??null,checked:e.checked??null,disabled:e.disabled,options:[...(e.options??[])].map(o=>({value:o.value,disabled:o.disabled,text:o.textContent}))}))}}))()");
      const d=new DatabaseSync(join(workspace,"sqlite","solo.sqlite"),{readOnly:true});let sql;
      try{
        const tables=["dining_rotation","dining_stock"];
        sql={schema:d.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").all(),characters:d.prepare("SELECT name,money,bank,body_energy,brain_energy,weight,bmi,last_meal_at,stats_json FROM characters ORDER BY name").all(),rows:Object.fromEntries(tables.map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all().map(row=>Object.fromEntries(Object.entries(row).filter(([k])=>k!=="request_id")))]))};
        assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(),[]);
      }finally{d.close();}
      console.log("V32_NODE "+Buffer.from(JSON.stringify({label,dom,sql}),"utf8").toString("base64"));
    };
    const before=await get();assert.equal(before.mealCooldownMs,0);
    for(const menu of ["main","second"]){
      await selectMenu(menu);const actual=await rows(),expected=before.meals.filter(m=>m.menu===menu);
      assert.ok(expected.length>0&&expected.length<=30);assert.deepEqual(actual.map(x=>x.name),expected.map(x=>x.name));
      assert.deepEqual(actual.map(x=>x.disabled),expected.map(x=>Boolean(x.reason)));
      for(let i=0;i<expected.length;i++)assert.ok(actual[i].text.includes("剩餘 "+expected[i].stock+" 份"));
      await capture("menu "+menu);
    }
    const menu="main";await selectMenu(menu);const options=before.meals.filter(m=>m.menu===menu);
    const index=options.findIndex(m=>!m.reason&&m.stock>2);assert.ok(index>=0,"合法可用餐點");const meal=options[index];
    // Real HTTP failure in temporary SQLite, then original browser action.
    const database=join(workspace,"sqlite","solo.sqlite");
    const readRows=()=>{const d=new DatabaseSync(database,{readOnly:true});try{return {character:d.prepare("SELECT money,weight,last_meal_at,body_energy,brain_energy,stats_json FROM characters").all(),stock:d.prepare("SELECT * FROM dining_stock ORDER BY menu,position").all()};}finally{d.close();}};
    const beforeFault=readRows();
    const trigger=new DatabaseSync(database);
    try{
      trigger.exec("CREATE TRIGGER v32_fail_meal BEFORE UPDATE ON characters WHEN NEW.last_meal_at<>OLD.last_meal_at BEGIN SELECT RAISE(ABORT,'v32 fault'); END;");
      const rejected=await evaluate(chrome,"(async()=>{const r=await fetch('/api/meal/eat',{method:'POST',headers:{'Content-Type':'application/json'},body:"+JSON.stringify(JSON.stringify({key:meal.key}))+"});return r.status})()");
      assert.ok([409,500].includes(rejected),"fault must not report success");
      assert.deepEqual(readRows(),beforeFault);
    }finally{trigger.exec("DROP TRIGGER IF EXISTS v32_fail_meal");trigger.close();}
    await capture("rollback");
    await click(chrome,"#meal-list .training-tile:nth-child("+(index+1)+") button");
    await until(chrome,"document.querySelector('#result-dialog-message').textContent.includes('已享用')&&document.querySelector('#meal-status').textContent.includes('距離下次用餐')","用餐收據及冷卻");
    const after=await get();assert.equal(after.character.money,before.character.money-meal.price);
    assert.equal(after.character.weight,Math.round((before.character.weight+meal.calories/1000)*100)/100);
    assert.equal(after.meals.find(x=>x.key===meal.key).stock,meal.stock-1);assert.ok(after.mealCooldownMs>0&&after.mealCooldownMs<=3600000);
    for(const m of ["main","second"]){await selectMenu(m);assert.ok((await rows()).every(x=>x.disabled));await capture("cooldown "+m);}
    const receipt=await evaluate(chrome,"document.querySelector('#result-dialog-message').textContent");assert.ok(receipt.includes(meal.name));
    await dismiss(chrome);await selectMenu("main");const stable=await rows();
    for(const width of [768,375]){await viewport(chrome,width,width===375?812:1024);assert.deepEqual(await rows(),stable);await capture("receipt "+width);}
    await chrome.send("Page.reload");await until(chrome,"document.readyState!=='loading'&&(document.querySelector('#game')?.hidden===false||document.querySelector('#solo-lobby')?.hidden===false)","重載");
    if(await evaluate(chrome,"document.querySelector('#solo-lobby')?.hidden===false"))await click(chrome,"#solo-continue");
    await until(chrome,"document.querySelector('#game')?.hidden===false&&Boolean(document.querySelector('#character-name')?.textContent)","重載主畫面");await click(chrome,"#facility-tab-dining");await selectMenu("main");
    const restored=await get();assert.equal(restored.character.money,after.character.money);assert.equal(restored.character.weight,after.character.weight);assert.equal(restored.meals.find(x=>x.key===meal.key).stock,meal.stock-1);assert.ok(restored.mealCooldownMs>0);assert.ok((await rows()).every(x=>x.disabled));
    await capture("reload");
    // Same persisted database, new real server process.
    await web.stop();web=await startWeb(join(workspace,"sqlite"));
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,"document.readyState!=='loading'&&(document.querySelector('#game')?.hidden===false||document.querySelector('#solo-lobby')?.hidden===false)","重啟");
    if(await evaluate(chrome,"document.querySelector('#solo-lobby')?.hidden===false"))await click(chrome,"#solo-continue");
    await until(chrome,"document.querySelector('#game')?.hidden===false&&Boolean(document.querySelector('#character-name')?.textContent)","重啟主畫面");
    await click(chrome,"#facility-tab-dining");await selectMenu("main");
    const restarted=await get();assert.equal(restarted.character.money,after.character.money);assert.equal(restarted.character.weight,after.character.weight);assert.equal(restarted.meals.find(x=>x.key===meal.key).stock,meal.stock-1);assert.ok(restarted.mealCooldownMs>0);assert.ok((await rows()).every(x=>x.disabled));
    const rejected=await evaluate(chrome,"(async()=>{const r=await fetch('/api/meal/eat',{method:'POST',headers:{'Content-Type':'application/json'},body:"+JSON.stringify(JSON.stringify({key:meal.key}))+"});return r.status})()");
    assert.equal(rejected,400);assert.equal((await get()).meals.find(x=>x.key===meal.key).stock,meal.stock-1);
    await capture("restart-rejected");
    console.log("UI_DINING "+JSON.stringify({menus:2,widths:[1440,768,375],stock:true,cooldown:true,reload:true,human:false}));
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});
