import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync,readFileSync,mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { LEGACY_CHARACTER_FIELDS } from "../src/legacy-character.mjs";
import { initLegacyInventoryTables } from "../src/legacy-inventory.mjs";
import { settleDailyIllnessEvent } from "../src/events.mjs";
import { playStreetFight } from "../src/street-fight.mjs";
import { decodeLegacyText } from "../src/engine.mjs";
import { parseLegacyRetailCatalog, ensureRetailDay, buyRetailItem } from "../src/retail.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const delay = ms => new Promise(done => setTimeout(done, ms));
async function start(mode, seed, existingDirectory = null, extraEnv = {}) {
  const directory = existingDirectory ?? mkdtempSync(join(tmpdir(), "town-web-"));
  if (seed) seed(directory);
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module';import {readFileSync} from 'node:fs';import {join} from 'node:path';Date.now=()=>1796107200000;Math.random=()=>0.5;crypto.randomInt=(...args)=>{const cb=typeof args.at(-1)==='function'?args.pop():null;const [min,max]=args.length===1?[0,args[0]]:args;if(!Number.isSafeInteger(min)||!Number.isSafeInteger(max)||max<=min)throw RangeError('bounds');let miss=false;try{miss=readFileSync(join(process.env.DATA_DIR,'v37-roll'),'utf8')==='miss';}catch{}const v=miss&&max-min===7?min+1:min;if(cb){queueMicrotask(()=>cb(null,v));return;}return v;};syncBuiltinESMExports();"),"src/server.mjs"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", GAME_MODE: mode, DATA_DIR: directory, GAME_TIMEZONE:"UTC", ...extraEnv, PORT: "0" }
  });
  let log = "", stdout = "";
  child.stdout.on("data", data => { stdout += data; log += data; });
  child.stderr.on("data", data => { log += data; });
  let url;
  let ready = false;
  for (let i = 0; i < 90; i++) {
    if (child.exitCode !== null) break;
    // 等子程序真正完成 OS bind 才連線，不把釋放後的空埠當成保留埠。
    url = stdout.match(/^TOWN Web \[(?:solo|multi)\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];
    if (!url) { await delay(100); continue; }
    try {
      const response = await fetch(url + "/api/state", { signal: AbortSignal.timeout(400) });
      if (response.ok) { ready = true; break; }
    } catch {}
    await delay(100);
  }
  if (!ready) {
    child.kill();
    throw new Error("無法啟動測試伺服器：" + log);
  }
  return {
    url, directory,
    async stop({preserveData=false}={}) {
      if (child.exitCode === null) {
        const exited = new Promise(done => child.once("exit", done));
        child.kill();
        await Promise.race([exited, delay(1500)]);
      }
      if(!preserveData) rmSync(directory, { force: true, recursive: true });
    }
  };
}
async function api(base, route, body, cookie) {
  const response = await fetch(base + "/api/" + route, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return {
    status: response.status, result: await response.json(),
    cookie: response.headers.get("set-cookie")?.split(";")[0]
  };
}

const defaultStats = () => Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(key => [key,20]));


test("V37 true HTTP buy, miss and catch, cooldown, actor isolation, sale and restart",async()=>{
 let srv=await start("multi");const dir=srv.directory;
 try{
  const actors=[];
  for(const i of [1,2]){
   const r=await api(srv.url,"register",{username:"v37_fish_"+i,password:"v37-fishing-test-"+i});assert.equal(r.status,200);
   const made=await api(srv.url,"character",{name:"釣魚驗證"+i,gender:"other",stats:defaultStats()},r.cookie);assert.equal(made.status,200);
   actors.push({cookie:r.cookie,now:made.result.gameTimeMs});
  }
  const [a,b]=actors;
  const db=new DatabaseSync(join(dir,"multi.sqlite"));
  try{
   const {storeTownMap}=await import("../src/town-storage.mjs");
   const tiles=Array(192).fill("");tiles[0]="販売1";tiles[1]="釣り";storeTownMap(db,0,{tiles},"web-edited");
   db.prepare("UPDATE characters SET town_id=0").run();
  }finally{db.close();}
  const get=async cookie=>(await api(srv.url,"state",undefined,cookie)).result;
  const post=(route,data,cookie=a.cookie)=>api(srv.url,route,data,cookie);
  const rows=()=>{const d=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:true});try{assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(),[]);return {assets:d.prepare("SELECT user_id,money,bank FROM characters ORDER BY user_id").all(),...Object.fromEntries(["fishing_stock_day","fishing_bait_stock","fishing_cooldown","fishing_transactions","legacy_inventory_items","legacy_item_usage"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))};}finally{d.close();}};
  const initial=await get(a.cookie);const shrimp=initial.fishing.baitGoods.find(x=>x.name==="小エビ");assert.equal(shrimp.price,100);assert.equal(shrimp.stock,50);
  const buy={sku:shrimp.sku,requestId:"v37_bait_first"};const initialRows=rows();
  assert.equal((await api(srv.url,"fishing/bait/buy",buy)).status,401);
  const aBuy=await post("fishing/bait/buy",buy);assert.equal(aBuy.status,200);assert.equal(aBuy.result.character.money,initial.character.money-100);
  const line=aBuy.result.fishingResult.sourceLine;assert.equal((await post("fishing/bait/buy",buy)).result.fishingResult.replayed,true);
  const before=rows();
  assert.equal((await post("fishing/cast",{sourceLine:line,requestId:"v37_cross_actor"},b.cookie)).status,400);assert.deepEqual(rows(),before);
  const bBuy=await post("fishing/bait/buy",{...buy,requestId:"v37_bait_other"},b.cookie);assert.equal(bBuy.status,200);
  assert.equal(bBuy.result.fishing.baitGoods.find(x=>x.sku===shrimp.sku).stock,48);
  writeFileSync(join(dir,"v37-roll"),"miss");
  const miss=await post("fishing/cast",{sourceLine:bBuy.result.fishingResult.sourceLine,requestId:"v37_cast_miss"},b.cookie);assert.equal(miss.status,200);assert.equal(miss.result.fishingResult.caught,false);assert.equal(miss.result.fishing.baitOptions.length,0);
  writeFileSync(join(dir,"v37-roll"),"win");
  const cast={sourceLine:line,requestId:"v37_cast_win"};
  const beforeFault=rows(),fault=new DatabaseSync(join(dir,"multi.sqlite"));try{
   fault.exec("CREATE TRIGGER v37_fish_fault BEFORE INSERT ON legacy_inventory_items WHEN NEW.category='魚' BEGIN SELECT RAISE(ABORT,'v37 fault');END;");
   const failed=await post("fishing/cast",cast);assert.equal(failed.status,400);assert.match(failed.result.error,/v37 fault/);assert.deepEqual(rows(),beforeFault);
  }finally{fault.exec("DROP TRIGGER IF EXISTS v37_fish_fault");fault.close();}
  const won=await post("fishing/cast",cast);assert.equal(won.status,200);assert.equal(won.result.fishingResult.caught,true);assert.equal(won.result.fishingResult.catchName,"小魚");assert.equal(won.result.fishingResult.readyAt,a.now+100000);
  const fish=won.result.fishingResult.catchSourceLine;assert.ok(fish);
  const caught=rows();assert.equal((await post("fishing/cast",{sourceLine:fish,requestId:"v37_cooldown"})).status,400);assert.deepEqual(rows(),caught);
  assert.equal((await post("fishing/sell",{sourceLine:fish,requestId:"v37_other_fish"},b.cookie)).status,400);assert.deepEqual(rows(),caught);
  const sell={sourceLine:fish,requestId:"v37_sell_fish",price:999999};
  const sale=await post("fishing/sell",sell);assert.equal(sale.status,200);assert.equal(sale.result.fishingResult.paid,51);assert.equal(sale.result.character.money,initial.character.money-100+51);
  const sold=rows();assert.equal(sold.fishing_transactions.length,5);
  await srv.stop({preserveData:true});srv=await start("multi",null,dir);
  for(const [route,payload] of [["fishing/bait/buy",buy],["fishing/cast",cast],["fishing/sell",sell]]){const replay=await post(route,payload);assert.equal(replay.status,200);assert.equal(replay.result.fishingResult.replayed,true);}
  assert.deepEqual(rows(),sold);
  const other=await get(b.cookie);assert.equal(other.fishing.sellOptions.length,0);assert.equal(other.fishing.history.length,2);
  assert.equal(sold.assets[1].money,initialRows.assets[1].money-100);
  console.log("V37_DIFF "+Buffer.from(JSON.stringify({rows:sold,a:(await get(a.cookie)).fishing,b:other.fishing}),"utf8").toString("base64"));
 }finally{await srv.stop();}
});

const pause=delay;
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


async function loginChrome(chrome,srv,cookie,tab){
  await chrome.send("Page.enable");await chrome.send("Runtime.enable");await chrome.send("Network.enable");
  const sep=cookie.indexOf("=");assert.ok(sep>0);
  const set=await chrome.send("Network.setCookie",{name:cookie.slice(0,sep),value:cookie.slice(sep+1),url:srv.url});assert.equal(set.success,true);
  await viewport(chrome,1440,900);
  await chrome.send("Page.navigate",{url:srv.url});
  await until(chrome,"document.querySelector('#game')?.hidden===false&&Boolean(document.querySelector('#character-name')?.textContent)","authenticated game");
  await evaluate(chrome,"window.confirm=()=>true");
  await click(chrome,tab);
}
async function capture(chrome,dir,label,selectors,tables,marker){
  const dom=await evaluate(chrome,"(()=>"+JSON.stringify(selectors)+".map(s=>{const e=document.querySelector(s);if(!e)throw Error(s);return {selector:s,html:e.innerHTML,controls:[e,...e.querySelectorAll('input,button,select')].filter(x=>['INPUT','BUTTON','SELECT'].includes(x.tagName)).map(x=>({tag:x.tagName,value:x.value,disabled:x.disabled,text:x.textContent}))}}))()");
  const db=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:true});let sql;
  try{
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    sql={schema:db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").all(),assets:db.prepare("SELECT user_id,money,bank FROM characters ORDER BY user_id").all(),rows:Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all().map(({request_id,...row})=>row)]))};
  }finally{db.close();}
  console.log(marker+" "+Buffer.from(JSON.stringify({label,dom,sql}),"utf8").toString("base64"));
}

test("V40 three-way real Chrome fishing purchase, controlled catch, cooldown, sale, restart",{timeout:180000},async()=>{
 let srv=await start("multi");const dir=srv.directory;let chrome=null;
 try{
  const actors=[];
  for(const i of [1,2]){
   const r=await api(srv.url,"register",{username:"v37_fish_"+i,password:"v37-fishing-test-"+i});assert.equal(r.status,200);
   const made=await api(srv.url,"character",{name:"釣魚驗證"+i,gender:"other",stats:defaultStats()},r.cookie);assert.equal(made.status,200);
   actors.push({cookie:r.cookie,now:made.result.gameTimeMs});
  }
  const [a,b]=actors;
  const db=new DatabaseSync(join(dir,"multi.sqlite"));
  try{
   const {storeTownMap}=await import("../src/town-storage.mjs");
   const tiles=Array(192).fill("");tiles[0]="販売1";tiles[1]="釣り";storeTownMap(db,0,{tiles},"web-edited");
   db.prepare("UPDATE characters SET town_id=0").run();
  }finally{db.close();}

  chrome=await openChrome(join(dir,"chrome"));
  await loginChrome(chrome,srv,a.cookie,"#facility-tab-shops");
  const get=async()=>(await api(srv.url,"state",undefined,a.cookie)).result;
  const initial=await get(),idx=initial.fishing.baitGoods.findIndex(x=>x.name==="小エビ");assert.ok(idx>=0);
  assert.equal(initial.fishing.baitGoods[idx].price,100);assert.equal(initial.fishing.baitGoods[idx].stock,50);
  const button="#fishing-bait-goods .training-tile:nth-child("+(idx+1)+") button";
  const snap=label=>capture(chrome,dir,label,["#fishing-status","#fishing-shop-status","#fishing-bait-goods","#fishing-bait-select","#fishing-sell-select","#fishing-cooldown","#fishing-cast","#fishing-sell","#fishing-history"],["fishing_stock_day","fishing_bait_stock","fishing_cooldown","fishing_transactions","legacy_inventory_items","legacy_item_usage"],"V40_NODE");
  await until(chrome,"document.querySelectorAll('#fishing-bait-goods .training-tile').length===4","four bait goods");await snap("initial");
  await click(chrome,button);
  await until(chrome,"document.querySelectorAll('#fishing-history li').length===1 && document.querySelector('#fishing-bait-select').options.length===1","bought");
  const bought=await get();assert.equal(bought.character.money,initial.character.money-100);assert.equal(bought.fishing.baitGoods[idx].stock,49);
  assert.equal(bought.fishing.baitOptions[0].remaining,1);await snap("bought");
  writeFileSync(join(dir,"v37-roll"),"win");
  await click(chrome,"#fishing-cast");
  await until(chrome,"document.querySelectorAll('#fishing-history li').length===2 && document.querySelector('#fishing-cast').disabled && document.querySelector('#fishing-sell-select').options.length===1","caught");
  const caught=await get();assert.equal(caught.fishing.history[0].caught,true);assert.equal(caught.fishing.history[0].catchName,"小魚");assert.equal(caught.fishing.readyAt,a.now+100000);
  assert.ok(!caught.fishing.baitOptions.some(x=>x.sourceLine===bought.fishing.baitOptions[0].sourceLine));await snap("caught");
  await click(chrome,"#fishing-sell");
  await until(chrome,"document.querySelectorAll('#fishing-history li').length===3 && document.querySelector('#fishing-sell').disabled","sold");
  const sold=await get();assert.equal(sold.character.money,initial.character.money-100+51);assert.equal(sold.fishing.history[0].paid,51);await snap("sold");
  for(const width of [768,375]){await viewport(chrome,width,900);assert.equal(await evaluate(chrome,"document.querySelector('#fishing-cast').disabled"),true);await snap("width-"+width);}
  await srv.stop({preserveData:true});srv=await start("multi",null,dir);
  await loginChrome(chrome,srv,a.cookie,"#facility-tab-shops");
  await until(chrome,"document.querySelectorAll('#fishing-history li').length===3","restart history");
  const restored=await get();assert.deepEqual(restored.fishing.history,sold.fishing.history);assert.equal(restored.character.money,sold.character.money);assert.equal(restored.fishing.readyAt,sold.fishing.readyAt);await snap("restart");
 }finally{await chrome?.stop();await srv.stop();}
});
