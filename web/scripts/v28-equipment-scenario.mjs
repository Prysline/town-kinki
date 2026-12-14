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
test("Chrome M1：裝備屋原價購入、鍛造、出售與換裝真實 UI",{
  timeout:90000
},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-equipment-view-"));
  let web=null,chrome=null;
  try{
    web=await startWeb(join(workspace,"sqlite"));
    chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,"document.querySelector('#create')?.hidden===false&&!!document.querySelector('#create-form [name=name]')&&document.readyState!=='loading'","裝備屋測試建角");
    await evaluate(chrome,"window.confirm=()=>true");
    await fill(chrome,'#create-form [name="name"]',"裝備模組驗收");await click(chrome,"#create-submit");
    await until(chrome,"!document.querySelector('#game')?.hidden&&Boolean(document.querySelector('#character-name')?.textContent)","建角完成");
    const get=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    const tile=symbol=>evaluate(chrome,"(async()=>{const r=await fetch('/api/map/tile',{method:'POST',headers:{'Content-Type':'application/json'},body:"+JSON.stringify(JSON.stringify({row:0,column:0,symbol}))+"});return {status:r.status,body:await r.json()}})()");
    const capture=async label=>{
      const selectors=["#equipment-status","#equipment-goods","#equipment-inventory","#equipment-history"];
      const dom=await evaluate(chrome,"(()=>"+JSON.stringify(selectors)+".map(s=>{const r=document.querySelector(s);if(!r)return null;return {selector:s,html:r.innerHTML,controls:[...r.querySelectorAll('input,button,select')].map(e=>({tag:e.tagName,text:e.textContent,value:e.value??null,checked:e.checked??null,disabled:e.disabled,options:[...(e.options??[])].map(o=>({value:o.value,disabled:o.disabled,text:o.textContent}))}))}}))()");
      const d=new DatabaseSync(join(workspace,"sqlite","solo.sqlite"),{readOnly:true});let sql;
      try{
        const tables=["equipment_items","equipment_transactions"];
        sql={schema:d.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").all(),characters:d.prepare("SELECT name,money,bank FROM characters ORDER BY name").all(),rows:Object.fromEntries(tables.map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all().map(row=>Object.fromEntries(Object.entries(row).filter(([k])=>k!=="request_id")))]))};
        assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(),[]);
      }finally{d.close();}
      console.log("V28_NODE "+Buffer.from(JSON.stringify({label,dom,sql}),"utf8").toString("base64"));
    };
    const initial=await get();assert.equal(initial.equipmentAvailable,false);
    await capture("absent");
    const placed=await tile("装備屋");assert.equal(placed.status,200);
    const index=placed.body.equipmentGoods.findIndex(x=>x.name==="HBの鉛筆");
    assert.ok(index>=0);const pencil=placed.body.equipmentGoods[index];assert.equal(pencil.price,50);
    await chrome.send("Page.reload");
    await until(chrome,"!document.querySelector('#game')?.hidden&&Boolean(document.querySelector('.map-cell[aria-label^=\"A1：\"]'))","裝備屋地圖");
    await click(chrome,'.map-cell[aria-label^="A1："]');
    await until(chrome,"document.querySelector('#facility-pane-shops')?.hidden===false&&document.querySelectorAll('#equipment-goods .training-tile').length===27","裝備屋實際貨架");
    const goodsButton="#equipment-goods .training-tile:nth-child("+(index+1)+") button";
    const start=await get();
    await capture("shelf");
    await evaluate(chrome,"window.confirm=()=>true");await click(chrome,goodsButton);
    await until(chrome,"document.querySelectorAll('#equipment-inventory .training-tile').length===1","原價購入裝備");
    let state=await get();assert.equal(state.character.money,start.character.money-50);
    let owned=state.equipmentItems[0];assert.equal(owned.status,"stored");
    assert.equal(await evaluate(chrome,"document.querySelector("+JSON.stringify(goodsButton)+").disabled"),true);
    await capture("purchased");
    const holder="#equipment-inventory .training-tile";
    await evaluate(chrome,"(()=>{const e=document.querySelector('#equipment-inventory select[aria-label$=\"鍛造使用次數\"]');e.value='1';e.dispatchEvent(new Event('change',{bubbles:true}));})()");
    assert.match(await evaluate(chrome,"document.querySelector('#equipment-inventory').textContent"),/鍛造費 1,000 元/);
    await click(chrome,holder+" .filters:last-child button");
    await until(chrome,"document.querySelector('#equipment-history li')?.textContent.includes('鍛造')","真鍛造");
    let forged=await get();assert.equal(forged.character.money,state.character.money-1000);
    assert.equal(forged.equipmentItems[0].uses,owned.uses+1);
    assert.equal(forged.equipmentItems[0].power,owned.power);
    await capture("forged");
    await click(chrome,holder+" button.secondary");
    await until(chrome,"document.querySelector('#equipment-history li')?.textContent.includes('出售')","真出售");
    let sold=await get();assert.equal(sold.equipmentItems.length,0);
    assert.equal(sold.character.money,forged.character.money+Math.floor(pencil.price*owned.level/10));
    await capture("sold");
    await click(chrome,goodsButton);
    await until(chrome,"document.querySelectorAll('#equipment-inventory .training-tile').length===1","合法再次購入");
    await click(chrome,holder+" button");
    await until(chrome,"document.querySelector('#equipment-history li')?.textContent.includes('換裝')","真換裝");
    const worn=await get();assert.equal(worn.equipmentItems[0].status,"equipped");
    assert.equal(await evaluate(chrome,"document.querySelector('#equipment-inventory button.secondary')===null"),true);
    const receipts=await evaluate(chrome,"Array.from(document.querySelectorAll('#equipment-history li'),x=>x.textContent)");
    assert.equal(receipts.length,5);
    await capture("equipped");
    for(const width of [768,375]){
      await viewport(chrome,width,width===375?812:1024);
      assert.deepEqual(await evaluate(chrome,"Array.from(document.querySelectorAll('#equipment-history li'),x=>x.textContent)"),receipts);
      await capture("receipt "+width);
    }
    const removed=await tile("空地");assert.equal(removed.status,200);
    await chrome.send("Page.reload");
    await until(chrome,"!document.querySelector('#game')?.hidden&&document.querySelector('#equipment-status')?.textContent.includes('沒有裝備商店')","移除建築仍保留本人裝備");
    assert.match(await evaluate(chrome,"document.querySelector('#equipment-inventory').textContent"),/已裝備/);
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#equipment-inventory button').length"),0);
    assert.deepEqual(await evaluate(chrome,"Array.from(document.querySelectorAll('#equipment-history li'),x=>x.textContent)"),receipts);
    await capture("removed");
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});