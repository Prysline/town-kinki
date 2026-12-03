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

import {writeFileSync,renameSync} from "node:fs";
import {pathToFileURL} from "node:url";

// Actual server, HTTP, Chrome and SQLite. Only the server process's wall-clock
// origin is controlled; elapsed time remains real. Browser uses its own real clock.
const taipei=(h,m=0,s=0)=>Date.UTC(2026,10,21,h-8,m,s);
function setClock(file,target){
  writeFileSync(file+".tmp",String(target-Date.now()));
  renameSync(file+".tmp",file);
}
async function clockWeb(workspace,mode){
  const offset=join(workspace,"offset.txt"),preload=join(workspace,"clock-preload.mjs");
  setClock(offset,taipei(6,40));
  writeFileSync(preload,'import {readFileSync} from "node:fs"; const actual=Date.now.bind(Date); Date.now=()=>actual()+Number(readFileSync(process.env.V69_OFFSET_FILE,"utf8"));');
  const old={NODE_OPTIONS:process.env.NODE_OPTIONS,V69_OFFSET_FILE:process.env.V69_OFFSET_FILE,GAME_TIMEZONE:process.env.GAME_TIMEZONE};
  process.env.NODE_OPTIONS=[old.NODE_OPTIONS,"--import="+pathToFileURL(preload).href].filter(Boolean).join(" ");
  process.env.V69_OFFSET_FILE=offset;process.env.GAME_TIMEZONE="Asia/Taipei";
  try{return {web:await startWeb(join(workspace,"sqlite"),mode),offset};}
  finally{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
}
const getState=cdp=>evaluate(cdp,"(async()=>await(await fetch('/api/state')).json())()");
const phase=cdp=>evaluate(cdp,"({phase:document.documentElement.dataset.townTime,color:getComputedStyle(document.querySelector('#town-map')).backgroundColor,zone:Intl.DateTimeFormat().resolvedOptions().timeZone})");
const expected={night:"rgb(51, 51, 102)",morning:"rgb(255, 204, 102)"};
async function assertPhase(cdp,want){
  assert.deepEqual(await phase(cdp),{phase:want,color:expected[want],zone:"UTC"});
}
async function setupChrome(workspace,web){
  const c=await openChrome(join(workspace,"chrome"));
  try{await c.send("Page.enable");await c.send("Runtime.enable");await c.send("Emulation.setTimezoneOverride",{timezoneId:"UTC"});await viewport(c,1440,900);
    const n=await c.send("Page.navigate",{url:web.url});assert.ok(!n.errorText);
    return c;
  }catch(e){await c.stop();throw e;}
}
const gameVisible="document.querySelector('#game')?.hidden===false";
test("V69 solo player fast-forward changes actual theme using server zone", {timeout:90000},async()=>{
  const ws=mkdtempSync(join(tmpdir(),"town-v69-solo-"));let web,chrome;
  try{
    ({web}=await clockWeb(ws,"solo"));chrome=await setupChrome(ws,web);
    await until(chrome,"document.querySelector('#create')?.hidden===false&&document.querySelector('#create-submit')?.getBoundingClientRect().height>0","建角實際可見");
    await evaluate(chrome,"window.confirm=()=>true");await fill(chrome,'#create-form [name="name"]',"時鐘色系居民");await click(chrome,"#create-submit");
    await until(chrome,gameVisible,"主畫面");await click(chrome,"#profile-tab-status");
    let before=await getState(chrome);
    assert.equal(before.gameTimeZone,"Asia/Taipei");assert.equal(before.mode,"solo");assert.ok(before.character);
    if(before.cockroachChallenge?.status==="active"&&before.cockroachChallenge.expiresAt>before.gameTimeMs){
      const remaining=before.cockroachChallenge.expiresAt-before.gameTimeMs;
      console.log("V69_LEGAL_EVENT_WAIT "+remaining);
      assert.ok(remaining<=30000);await pause(remaining+1200);
      await click(chrome,"#refresh");before=await getState(chrome);
    }
    assert.equal(before.gameTimeOffsetMs,0);
    assert.ok(before.gameTimeMs>=taipei(6,40)&&before.gameTimeMs<taipei(7));
    await assertPhase(chrome,"night");
    await until(chrome,"document.querySelector('#solo-time-panel button[data-advance=\"30m\"]')?.disabled===false","合法快轉按鈕");
    await click(chrome,'#solo-time-panel button[data-advance="30m"]');
    await until(chrome,"document.documentElement.dataset.townTime==='morning'","單機快轉即時色系");
    const after=await getState(chrome);
    assert.equal(after.gameTimeOffsetMs-before.gameTimeOffsetMs,1800000);
    assert.ok(after.gameTimeMs>=taipei(7)&&after.gameTimeMs<taipei(10));
    await assertPhase(chrome,"morning");
    await chrome.send("Page.reload");
    await until(chrome,"document.querySelector('#game')?.hidden===false||document.querySelector('#solo-lobby')?.hidden===false","重載");
    if(await evaluate(chrome,"document.querySelector('#solo-lobby')?.hidden===false"))await click(chrome,"#solo-continue");
    await until(chrome,gameVisible,"重載主畫面");await assertPhase(chrome,"morning");
    assert.equal((await getState(chrome)).gameTimeOffsetMs,after.gameTimeOffsetMs);
    console.log("V69_SOLO "+JSON.stringify({actualHTTP:true,realChrome:true,controlledServerClock:true,productionFastForward:true,offset:after.gameTimeOffsetMs,nightToMorning:true,reload:true,browserZone:"UTC",human:false}));
  }finally{await chrome?.stop();await web?.stop();rmSync(ws,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});
test("V69 multi server sync then elapsed-hour theme without another state fetch", {timeout:90000},async()=>{
  const ws=mkdtempSync(join(tmpdir(),"town-v69-multi-"));let web,chrome;
  try{
    const setup=await clockWeb(ws,"multi");web=setup.web;chrome=await setupChrome(ws,web);
    await until(chrome,"document.querySelector('#auth')?.hidden===false","實際登入頁");
    const seeded=await evaluate(chrome,`(async()=>{
      const post=(path,data)=>fetch("/api/"+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
      const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(k=>[k,20]));
      return [(await post("register",{username:"v69_clock_user",password:"v69-clock-password"})).status,(await post("character",{name:"多人時鐘居民",gender:"male",stats})).status];
    })()`);
    assert.deepEqual(seeded,[200,200]);
    await chrome.send("Page.reload");await until(chrome,gameVisible,"多人主畫面");
    const before=await getState(chrome);assert.equal(before.mode,"multi");assert.equal(before.gameTimeZone,"Asia/Taipei");assert.equal(before.gameTimeOffsetMs,0);
    await assertPhase(chrome,"night");
    assert.equal(await evaluate(chrome,"document.querySelector('#solo-time-panel').hidden"),true);
    const forbidden=await evaluate(chrome,`(async()=> (await fetch('/api/solo/time/advance',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({preset:'30m'})})).status)()`);
    assert.equal(forbidden,403);
    // Observe the refresh's actual server response; then no further state fetch
    // may be used to satisfy the crossing assertion.
    await evaluate(chrome,`(()=>{const f=window.fetch.bind(window);window.v69StateCalls=[];
      window.fetch=async(input,init)=>{const r=await f(input,init);if(new URL(String(input),location.href).pathname==='/api/state'){
        const s=await r.clone().json();window.v69StateCalls.push({time:s.gameTimeMs,zone:s.gameTimeZone});
      }return r;};return true;})()`);
    setClock(setup.offset,taipei(6,59,52));
    await click(chrome,"#refresh");
    await until(chrome,"window.v69StateCalls.length===1","多人真HTTP時鐘重新同步");
    const calls=await evaluate(chrome,"window.v69StateCalls");assert.equal(calls[0].zone,"Asia/Taipei");
    assert.ok(calls[0].time>=taipei(6,59,52)&&calls[0].time<taipei(7));
    await assertPhase(chrome,"night");
    const started=Date.now();
    await until(chrome,"document.documentElement.dataset.townTime==='morning'","不重新取得狀態跨越07時");
    const elapsed=Date.now()-started;
    assert.ok(elapsed>=1000,"必須經過真正的壁鐘時間");
    assert.equal(await evaluate(chrome,"window.v69StateCalls.length"),1);
    await assertPhase(chrome,"morning");
    const after=await getState(chrome);assert.ok(after.gameTimeMs>=taipei(7));assert.equal(after.gameTimeOffsetMs,0);
    console.log("V69_MULTI "+JSON.stringify({actualHTTP:true,realChrome:true,controlledServerOrigin:true,realElapsedMs:elapsed,stateFetchesBeforeCross:1,nightToMorning:true,forbiddenFastForward:403,browserZone:"UTC",human:false}));
  }finally{await chrome?.stop();await web?.stop();rmSync(ws,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});
