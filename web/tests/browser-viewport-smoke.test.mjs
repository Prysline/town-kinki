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
import { CREATE_FORM_READY_EXPRESSION } from "./helpers/browser-readiness.mjs";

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
async function assertResidentEnergyBars(chrome){
  const readings=await evaluate(chrome,`["body","brain"].map(kind=>{
    const number=document.querySelector("#"+kind+"-energy");
    const bar=document.querySelector("#"+kind+"-energy-bar");
    const compact=document.querySelector("#compact-"+kind+"-bar");
    const [current,max]=number.textContent.split("/").map(Number);
    const rect=bar.getBoundingClientRect(),row=number.closest("div").getBoundingClientRect();
    return {kind,current,max,value:bar.value,compact:compact.value,width:rect.width,height:rect.height,compactHeight:parseFloat(getComputedStyle(compact).height),
      fits:rect.left>=row.left-1&&rect.right<=row.right+1};
  })`);
  for(const r of readings){
    assert.ok(Number.isFinite(r.current)&&r.max>0,r.kind+" 能量數字與上限");
    assert.equal(r.value,Math.max(0,Math.min(100,r.current/r.max*100)));
    assert.equal(r.value,r.compact,r.kind+" 居民與固定能量條同步");
    assert.ok(r.width>0&&r.height>0&&r.fits,r.kind+" 能量條可見且不超出居民列");
    assert.equal(r.height,4,r.kind+" 居民能量條高度");
    assert.equal(r.compactHeight,8,r.kind+" 固定摘要高度");
  }
}
test("Chrome：桌面→768px平板→375px手機，操作真實建角／工作／銀行／百貨／背包",{
  timeout:180000
},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-viewport-"));
  let web=null,chrome=null;
  try{
    web=await startWeb(join(workspace,"sqlite"));
    chrome=await openChrome(join(workspace,"chrome-profile"));
    await chrome.send("Page.enable");
    await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);
    const navigation=await chrome.send("Page.navigate",{url:web.url});
    assert.ok(!navigation.errorText,"實際 Chrome 無法開啟 Web 頁面："+navigation.errorText);
    await until(chrome,CREATE_FORM_READY_EXPRESSION+"&&document.querySelector('#create-submit')?.getBoundingClientRect().height>0","顯示建角表單");
    await evaluate(chrome,"window.confirm=()=>true");
    await fill(chrome,'#create-form [name="name"]',"Chrome測試居民");
    await click(chrome,"#create-submit");
    await until(chrome,"document.querySelector('#game')?.hidden===false","建角後遊戲主畫面");
    // 原版單機 Web 建角後通常自動任職「日薪打工」，不能把「無其他可應徵職缺」當成沒工作。
    const alreadyWorking=await evaluate(chrome,"Boolean(document.querySelector('#jobs .job.active'))&&"+
      "!document.querySelector('#work').disabled");
    if(!alreadyWorking){
      await until(chrome,"document.querySelector('#jobs .job button:not(:disabled)')!==null","可應徵工作");
      await click(chrome,"#jobs .job button:not(:disabled)");
    }
    await until(chrome,"!document.querySelector('#work').disabled&&"+
      "document.querySelector('#current-job')?.textContent?.length>0","工作已可操作");
    await click(chrome,"#work");
    await until(chrome,"parseInt(document.querySelector('#work-count')?.textContent||'0',10)>=1","實際工作完成");
    await assertResidentEnergyBars(chrome);
    const jobStatus=await evaluate(chrome,`(async()=>{const s=await(await fetch('/api/state')).json(),e=id=>document.getElementById(id);
      return {xp:e('job-level-bar').value,expected:s.character.jobExperience%100,
        progress:!e('job-level-progress').hidden,workDisabled:e('work').disabled,
        cooldownVisible:e('cooldown').checkVisibility(),salaryVisible:e('work-payday-status').checkVisibility(),
        cooldown:e('cooldown').textContent,salary:e('work-payday-status').textContent,cooldownMs:s.workCooldownMs};})()`);
    assert.equal(jobStatus.xp,jobStatus.expected);
    assert.ok(jobStatus.progress&&jobStatus.workDisabled&&jobStatus.cooldownVisible&&jobStatus.salaryVisible&&jobStatus.cooldownMs>0,JSON.stringify(jobStatus));
    assert.match(jobStatus.cooldown,/距離下次工作/);assert.ok(jobStatus.salary.length>0);
    await click(chrome,"#solo-starter-create");
    await until(chrome,"document.querySelector('#solo-starter-town')?.hidden===true","試玩街區完成");
    await until(chrome,"document.querySelector('#solo-play-guide')?.hidden===false",
      "試玩街區開始提供新手可操作入口");
    // 真正 Chrome 滑鼠點擊新手推薦，不能只以靜態連結或直接 HTTP 當作地圖可達性。
    await click(chrome,'#solo-play-guide button[data-facility="fishing-panel"]');
    assert.equal(await evaluate(chrome,"document.activeElement?.id"),"fishing-panel");
    assert.equal(await evaluate(chrome,"document.querySelector('#facility-pane-shops')?.hidden"),false);
    // Keep the original single real-click assertion. Record delivered input and state
    // to distinguish a missed mouse target from a handler/render regression on CI.
    await evaluate(chrome,`(()=>{
      window.starterInventoryClickTrace=[];
      const capture=e=>{
        if(window.starterInventoryClickTrace.length>=20)return;
        window.starterInventoryClickTrace.push({type:e.type,tag:e.target?.tagName,
          id:e.target?.id,facility:e.target?.closest?.('button[data-facility]')?.dataset.facility,
          x:e.clientX,y:e.clientY,scrollY,hidden:document.querySelector('#inventory-panel')?.hidden,
          selected:document.querySelector('#profile-tab-inventory')?.getAttribute('aria-selected')});
      };
      for(const type of ['pointerdown','pointerup','click'])document.addEventListener(type,capture,true);
      return true;
    })()`);
    await click(chrome,'#solo-play-guide button[data-facility="inventory-panel"]');
    const inventoryEntry=await evaluate(chrome,`({hidden:document.querySelector('#inventory-panel')?.hidden,
      selected:document.querySelector('#profile-tab-inventory')?.getAttribute('aria-selected'),
      active:document.activeElement?.id,scrollY,events:window.starterInventoryClickTrace})`);
    console.log("A_STARTER_INVENTORY_CLICK",JSON.stringify(inventoryEntry));
    assert.equal(inventoryEntry.hidden,false);
    // 切到背包會正確隱藏狀態頁的「更新狀態」；返回狀態頁後才能測原本按鈕。
    await click(chrome,"#profile-tab-status");
    assert.equal(await evaluate(chrome,"document.querySelector('#player-summary')?.hidden"),false);
    // 21 格實體試玩街區：真實點 D5 優惠券、D7 釣場、D8 合成、D9 遊樂中心。
    for(const [cell,panel,pane] of [
      ["D5","event-panel","events"],["D7","fishing-panel","shops"],
      ["D8","crafting-panel","shops"],["D9","arcade-dice-panel","games"]
    ]){
      const selector='#town-map button[aria-label^='+JSON.stringify(cell+"：")+']';
      // 狀態輪詢可能在取到地圖格座標與送出真實滑鼠事件之間重建 192 格 DOM。
      // 遇到瞬時失焦，最多重新用實際 Chrome 滑鼠點兩次；不可用 DOM.click() 假造驗收。
      let result=null;
      for(let attempt=0;attempt<3;attempt++){
        await click(chrome,selector);
        result=await evaluate(chrome,"({focus:document.activeElement?.id||'',"+
          "paneOpen:document.querySelector('#facility-pane-"+pane+"')?.hidden===false})");
        if(result.focus===panel&&result.paneOpen)break;
      }
      assert.equal(result?.focus,panel,
        cell+" 真正地圖點擊應聚焦可操作的設施");
      assert.equal(result?.paneOpen,true,
        cell+" 的所屬設施分頁應開啟");
      if(cell==="D8"){
        await until(chrome,"document.querySelector('#crafting-recipes')?.children.length===12","合成屋十二原始配方");
        const actual=await evaluate(chrome,"(async()=>{const j=await(await fetch('/api/state')).json();const recipes=j.crafting.recipes;return {available:j.crafting.available,keys:[...document.querySelector('#crafting-select').options].map(o=>o.value),expected:recipes.map(r=>r.key),disabled:[...document.querySelector('#crafting-select').options].map(o=>o.disabled),expectedDisabled:recipes.map(r=>r.maxBatches===0),submitDisabled:document.querySelector('#crafting-submit').disabled,expectedSubmitDisabled:!recipes.some(r=>r.maxBatches>0),history:document.querySelector('#crafting-history').textContent}})()");
        assert.equal(actual.available,true);
        assert.deepEqual(actual.keys,actual.expected);
        assert.deepEqual(actual.disabled,actual.expectedDisabled);
        assert.equal(actual.submitDisabled,actual.expectedSubmitDisabled);
        assert.match(actual.history,/尚無合成紀錄/);
      }
    }
    await click(chrome,"#facility-tab-bank");
    await fill(chrome,'#bank-form [name="amount"]',"100");
    const before=await evaluate(chrome,"(async()=>{const j=await(await fetch('/api/state')).json();return {money:j.character.money,bank:j.character.bank}})()");
    await click(chrome,'#bank-form button[value="deposit"]');
    await until(chrome,"document.querySelector('#result-dialog')?.open&&document.querySelector('#result-dialog-message')?.textContent.includes('存款完成')","銀行與城鎮返回完整完成");
    await dismiss(chrome); // Existing click helper already uses this result-confirmation path.
    await until(chrome,"!document.querySelector('#result-dialog')?.open","銀行結果確認關閉");
    const after=await evaluate(chrome,"(async()=>{const j=await(await fetch('/api/state')).json();return {money:j.character.money,bank:j.character.bank}})()");
    assert.equal(after.money,before.money-100,"Chrome 存款應真實扣現金");
    assert.equal(after.bank,before.bank+100,"Chrome 存款應真實增加銀行資產");
    // 僅在隔離 Chrome 測試存檔加入兩週稅務紀錄，驗證 UI 不隱藏較早欠稅。
    const historyDb=new DatabaseSync(join(workspace,"sqlite","solo.sqlite"));
    try{
      historyDb.exec("PRAGMA busy_timeout=5000");
      const add=historyDb.prepare(
        "INSERT INTO bank_tax_assessments(user_id,tax_day,assessment_base,kpoint,rate_percent,gross,discount,due,paid,unpaid,created_at) VALUES(1,?,?,0,1,?,0,?,?,?,?)"
      );
      add.run("2026-01-05",5000000,50000,50000,0,50000,1000);
      add.run("2026-01-12",6000000,60000,60000,60000,0,2000);
    }finally{historyDb.close();}
    await click(chrome,"#refresh");
    await until(chrome,"document.querySelector('#bank-tax-status')?.textContent?.includes('歷史累計未繳')","銀行顯示跨週欠稅");
    const taxText=await evaluate(chrome,"document.querySelector('#bank-tax-status')?.textContent");
    assert.match(taxText,/最近結算：2026-01-12/);
    assert.match(taxText,/歷史累計未繳 50,000 元/);
    assert.match(taxText,/1 期/);
    await click(chrome,"#facility-tab-shops");
    await until(chrome,"document.querySelectorAll('#retail-items .shop-product-row').length>0","百貨貨架 UI");
    const sku=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();"+
      "const goods=(s.retailGoods||[]).filter(g=>g.shop==='depart1'&&g.stock>0&&"+
      "g.price>0&&g.price<=Math.min(10000,s.character.money)&&g.details?.usage!=='gift');"+
      "return goods.find(g=>g.details?.usage==='supported')?.sku||goods[0]?.sku||null;})()");
    assert.ok(sku,"瀏覽器測試需至少一件可負擔的真實百貨商品");
    // M1：同一真實貨架透過拆出的百貨 renderer 搜尋，原 SKU 與結帳接線不變。
    const skuSelector='#retail-items input[type="radio"][value='+JSON.stringify(sku)+']';
    const productLabel=await evaluate(chrome,"document.querySelector("+JSON.stringify(skuSelector)+")?.closest('label')?.textContent?.trim()");
    assert.ok(productLabel,"真實貨架提供繁中商品顯示名稱");
    await fill(chrome,"#retail-search",productLabel);
    assert.equal(await evaluate(chrome,"Boolean(document.querySelector("+JSON.stringify(skuSelector)+"))"),true);
    await fill(chrome,"#retail-search","__M1_RETAIL_NO_MATCH_20261129__");
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#retail-items .shop-product-row').length"),0);
    assert.match(await evaluate(chrome,"document.querySelector('#retail-items').textContent"),/目前沒有符合條件的上架商品/);
    await fill(chrome,"#retail-search","");
    assert.equal(await evaluate(chrome,"Boolean(document.querySelector("+JSON.stringify(skuSelector)+"))"),true);
    await click(chrome,'#retail-items input[type="radio"][value='+JSON.stringify(sku)+']');
    await until(chrome,"!document.querySelector('#retail-items .shop-checkout button')?.disabled","可購買商品");
    await click(chrome,"#retail-items .shop-checkout button");
    await until(chrome,"document.querySelector('#retail-purchases li')!==null","百貨真實入帳收據");
    const retailReceipt=await evaluate(chrome,"document.querySelector('#retail-purchases li').textContent");
    assert.match(retailReceipt,/百貨一/);
    assert.ok(retailReceipt.includes(productLabel),"真實交易收據應顯示所購商品");
    await fill(chrome,"#retail-search","__M1_RETAIL_NO_MATCH_20261129__");
    assert.equal(await evaluate(chrome,"document.querySelector('#retail-purchases li').textContent"),retailReceipt);
    await fill(chrome,"#retail-search","");
    await click(chrome,"#profile-tab-inventory");
    assert.equal(await evaluate(chrome,"document.querySelector('#inventory-panel')?.hidden"),false);
    assert.ok((await evaluate(chrome,"document.querySelectorAll('#legacy-inventory-list .inventory-item').length"))>0,
      "百貨物品應顯示在本人背包");
    for(const width of [768,375]){
      await viewport(chrome,width,width===375?812:1024);
      await click(chrome,"#profile-tab-status");
      assert.equal(await evaluate(chrome,"document.querySelector('#player-summary')?.hidden"),false);
      await assertResidentEnergyBars(chrome);
      await click(chrome,"#profile-tab-inventory");
      assert.equal(await evaluate(chrome,"document.querySelector('#inventory-panel')?.hidden"),false);
      await click(chrome,"#facility-tab-bank");
      assert.equal(await evaluate(chrome,"document.querySelector('#facility-pane-bank')?.hidden"),false);
      assert.ok((await evaluate(chrome,"document.querySelector('#bank-available-balance')?.textContent?.length"))>0);
      assert.match(await evaluate(chrome,"document.querySelector('#bank-tax-status')?.textContent"),/歷史累計未繳 50,000 元/,
        width+"px 銀行應持續呈現歷史欠稅");
      await click(chrome,"#facility-tab-shops");
      assert.equal(await evaluate(chrome,"document.querySelector('#retail-purchases li').textContent"),retailReceipt);
      await fill(chrome,"#retail-search","__M1_RETAIL_NO_MATCH_20261129__");
      assert.equal(await evaluate(chrome,"document.querySelectorAll('#retail-items .shop-product-row').length"),0);
      assert.equal(await evaluate(chrome,"document.querySelector('#retail-purchases li').textContent"),retailReceipt);
      await fill(chrome,"#retail-search","");
    }
    await viewport(chrome,1440,900);
    await click(chrome,"#logout");
    await until(chrome,"Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)","返回單機首頁");
    await click(chrome,"#solo-continue");
    await until(chrome,"document.querySelector('#game')?.hidden===false","重新繼續遊戲");
    const continued=await evaluate(chrome,"(async()=>{const j=await(await fetch('/api/state')).json();"+
      "return {name:j.character.name,bank:j.character.bank,purchases:j.retailPurchases.length}})()");
    assert.equal(continued.name,"Chrome測試居民");
    assert.ok(continued.bank>=after.bank);
    assert.ok(continued.purchases>=1);
    // Station view uses the real DOM and click-to-HTTP path, not a direct move POST.
    const stationBefore=await evaluate(chrome,`(async()=>{const s=await(await fetch('/api/state')).json();
      return {townId:s.character.townId,money:s.character.money,towns:s.towns,routes:s.trainDestinations};})()`);
    const destination=stationBefore.towns.find(t=>t.id!==stationBefore.townId&&stationBefore.routes.some(r=>r.townId===t.id&&r.fare>0&&r.fare<=stationBefore.money));
    assert.ok(destination,"車站需有合法可負擔的電車目的地");
    const fare=stationBefore.routes.find(r=>r.townId===destination.id).fare;
    const selector='#towns button:nth-child('+(stationBefore.towns.indexOf(destination)+1)+')';
    const fareText=new Intl.NumberFormat("zh-TW").format(fare)+" 元";
    for(const width of [1440,768,375]){
      await viewport(chrome,width,width===375?812:900);
      assert.equal(await evaluate(chrome,"document.querySelectorAll('#towns button').length"),stationBefore.towns.length);
      assert.equal(await evaluate(chrome,"document.querySelector('#towns button.active').disabled"),true);
      assert.equal(await evaluate(chrome,"document.querySelector("+JSON.stringify(selector)+").disabled"),false);
      assert.match(await evaluate(chrome,"document.querySelector("+JSON.stringify(selector)+"+' small').textContent"),new RegExp(fareText));
    }
    assert.equal(await evaluate(chrome,"document.querySelector('#town-rail-options').open"),false);
    await click(chrome,"#town-rail-options>summary");
    assert.equal(await evaluate(chrome,"document.querySelector('#town-rail-options').open"),true);
    await click(chrome,selector);
    await until(chrome,"document.querySelector('#towns button.active span')?.textContent==="+JSON.stringify(destination.name),"真正電車到站及更新當前城鎮");
    const stationAfter=await evaluate(chrome,`(async()=>{const s=await(await fetch('/api/state')).json();return {townId:s.character.townId,money:s.character.money};})()`);
    assert.deepEqual(stationAfter,{townId:destination.id,money:stationBefore.money-fare});
    console.log("M1_STATION_CHROME "+JSON.stringify({widths:[1440,768,375],from:stationBefore.townId,to:destination.id,fare,realClick:true}));

  }finally{
    await chrome?.stop();
    await web?.stop();
    rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});
  }
});





test("M1/M2 Chrome 骰子：真實地圖、取消／下注、遺失回應重試、三視埠、快轉及重啟",{timeout:150000},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-dice-module-"));
  const dataDir=join(workspace,"sqlite");
  let web=null,chrome=null;
  const state=()=>fetch(web.url+"/api/state").then(r=>r.json());
  const post=(path,data,headers={})=>fetch(web.url+"/api/"+path,{
    method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(data)
  });
  const saved=()=>{
    const db=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{return {
      character:db.prepare("SELECT money,bank,kpoint FROM characters").get(),
      rows:db.prepare("SELECT request_id,guess,stake,die_one,die_two,won,delta,played_at FROM arcade_dice_rounds ORDER BY id").all()
    };}finally{db.close();}
  };
  const enter=async()=>{
    for(let attempt=0;attempt<3;attempt++){
      await click(chrome,'#town-map button[aria-label^="D9："]');
      if(await evaluate(chrome,"document.activeElement?.id==='arcade-dice-panel'&&!document.querySelector('#facility-pane-games').hidden"))return;
    }
    assert.fail("真實地圖點擊未聚焦骰子設施");
  };
  try{
    web=await startWeb(dataDir);
    // 受控時鐘：角色建立前固定在台北中午，避免測試跨日另觸發事件。
    const db0=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{
      const parts=new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Taipei",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date());
      const get=type=>Number(parts.find(x=>x.type===type)?.value??0);
      const offset=(12*3600000-((get("hour")*60+get("minute"))*60+get("second"))*1000+86400000)%86400000;
      db0.prepare("UPDATE solo_clock SET offset_ms=? WHERE id=1").run(offset);
    }finally{db0.close();}
    chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,CREATE_FORM_READY_EXPRESSION,"骰子建角入口");
    await evaluate(chrome,"window.confirm=()=>true");
    await fill(chrome,'#create-form [name="name"]',"骰子模組驗證");
    await click(chrome,"#create-submit");
    await until(chrome,"!document.querySelector('#game')?.hidden","骰子建角完成");
    const seed=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{seed.prepare("UPDATE characters SET money=200000").run();}finally{seed.close();}
    await click(chrome,"#solo-starter-create");
    await until(chrome,"document.querySelector('#solo-starter-town')?.hidden===true","骰子試玩街區");
    await enter();
    assert.deepEqual(await evaluate(chrome,"[...document.querySelector('#arcade-dice-stake').options].map(x=>Number(x.value))"),[10000,50000,100000,500000,1000000]);
    assert.equal(await evaluate(chrome,"document.querySelector('#arcade-dice-submit').disabled"),false);
    const initial=saved();
    assert.equal(initial.rows.length,0);
    assert.equal(initial.character.money,200000);
    const blocked=await post("arcade/dice/play",{guess:"even",stake:10000,requestId:"m1_dice_bad_origin"},{Origin:"https://example.invalid"});
    assert.equal(blocked.status,403);
    assert.equal((await fetch(web.url+"/api/arcade/dice/play")).status,404);
    assert.deepEqual(saved(),initial);
    // 沿用既有真實提交後遺失回應工具；只截取此 URL，非替換伺服器亂數或交易。
    await loseBattleResponse(chrome,"arcade/dice/play");
    await evaluate(chrome,"window.confirm=()=>false");
    await click(chrome,"#arcade-dice-submit");
    assert.equal(await evaluate(chrome,"window.hRetry.requests.length"),0);
    assert.deepEqual(saved(),initial);
    await evaluate(chrome,"window.confirm=()=>true");
    await click(chrome,"#arcade-dice-submit");
    await until(chrome,"window.hRetry.lost&&!document.querySelector('#arcade-dice-submit').disabled","骰子已提交但回應遺失可重試");
    const first=saved();
    assert.equal(first.rows.length,1);
    const row=first.rows[0];
    assert.equal(row.stake,10000);assert.equal(row.guess,"even");
    assert.equal(Boolean(row.won),(row.die_one+row.die_two)%2===0);
    assert.equal(row.delta,row.won?10000:-10000);
    assert.equal(first.character.money,initial.character.money+row.delta);
    assert.equal(first.character.bank,initial.character.bank);
    assert.equal(first.character.kpoint,initial.character.kpoint);
    await click(chrome,"#arcade-dice-submit");
    await until(chrome,"document.querySelector('#result-dialog').open&&document.querySelector('#result-dialog-message').textContent.includes('已結算')","同請求重試結果");
    await verifyBattleRetry(chrome);
    assert.deepEqual(saved(),first);
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#arcade-dice-history li').length"),1);
    assert.equal(await evaluate(chrome,"document.querySelector('#arcade-dice-submit').disabled"),true);
    assert.match(await evaluate(chrome,"document.querySelector('#arcade-dice-status').textContent"),/冷卻中/);
    const premature=await post("arcade/dice/play",{guess:"odd",stake:10000,requestId:"m1_dice_too_early"});
    assert.equal(premature.status,400);assert.deepEqual(saved(),first);
    await viewport(chrome,768,900);
    await click(chrome,"#profile-tab-status");
    // 若建角自然抽到20秒限時事件，只等原有事件結束，不更改機率或解除 guard。
    if(await evaluate(chrome,"document.querySelector('#solo-time-panel button[data-advance=\"5m\"]').disabled"))await pause(21000);
    await until(chrome,"!document.querySelector('#solo-time-panel button[data-advance=\"5m\"]').disabled","既有事件已結束可快轉");
    await click(chrome,'#solo-time-panel button[data-advance="5m"]');
    await until(chrome,"!document.querySelector('#arcade-dice-submit').disabled","骰子快轉後可下注");
    await enter();
    await viewport(chrome,375,812);
    await evaluate(chrome,"(()=>{const e=document.querySelector('#arcade-dice-guess');e.value='odd';e.dispatchEvent(new Event('change',{bubbles:true}));return e.value;})()");
    await click(chrome,"#arcade-dice-submit");
    await until(chrome,"document.querySelectorAll('#arcade-dice-history li').length===2","手機第二局");
    const second=saved();
    assert.equal(second.rows.length,2);
    assert.equal(second.rows[1].guess,"odd");assert.equal(second.rows[1].stake,10000);
    assert.ok(second.rows[1].played_at-row.played_at>=300000);
    assert.equal(second.character.money,first.character.money+second.rows[1].delta);
    assert.equal(second.character.bank,first.character.bank);
    assert.equal(second.character.kpoint,first.character.kpoint);
    await dismiss(chrome);
    // 真實伺服器重啟及同一 SQLite，不用新建測試角色。
    await web.stop();web=await startWeb(dataDir);
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,"!document.querySelector('#game')?.hidden||!document.querySelector('#solo-lobby')?.hidden","重啟載入");
    if(await evaluate(chrome,"!document.querySelector('#solo-lobby')?.hidden"))await click(chrome,"#solo-continue");
    await until(chrome,"!document.querySelector('#game')?.hidden","重啟續玩");
    await enter();
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#arcade-dice-history li').length"),2);
    assert.deepEqual(saved(),second);
    const restored=await state();
    assert.equal(restored.arcadeDice.history.length,2);
    assert.equal(restored.character.money,second.character.money);
    // POST 入浴 guard 保留在新 handler 之前，即使是可重送的既有骰子請求。
    const bath=await post("onsen/enter",{bathKey:"futuu",requestId:"m1_dice_onsen_guard"});
    assert.equal(bath.status,200);
    const beforeGuard=saved();
    const guard=await post("arcade/dice/play",{guess:row.guess,stake:row.stake,requestId:row.request_id});
    assert.equal(guard.status,409);assert.deepEqual(saved(),beforeGuard);
    console.log("UI_DICE_MODULE "+JSON.stringify({widths:[1440,768,375],cancelled:true,lostResponse:true,replayed:true,cooldown:true,restart:true,originGuard:true,onsenGuard:true,rounds:2}));
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("Chrome：原版優惠券獎車實際兌換→手機背包可辨識→公路選車出發",{
  timeout:180000
},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-coupon-road-"));
  const dataDir=join(workspace,"sqlite");
  let web=null,chrome=null;
  try{
    web=await startWeb(dataDir);
    chrome=await openChrome(join(workspace,"chrome-profile"));
    await chrome.send("Page.enable");
    await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,CREATE_FORM_READY_EXPRESSION+"&&document.querySelector('#create-submit')?.getBoundingClientRect().height>0","新角色建立畫面");
    await evaluate(chrome,"window.confirm=()=>true");
    await fill(chrome,'#create-form [name="name"]',"Chrome券獎交通居民");
    await click(chrome,"#create-submit");
    await until(chrome,"document.querySelector('#game')?.hidden===false","角色已建立");
    await click(chrome,"#solo-starter-create");
    await until(chrome,"document.querySelector('#solo-starter-town')?.hidden===true",
      "原版優惠券兌換所所在的 Web 試玩街區已建立");
    const db=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{
      const id=db.prepare("SELECT user_id FROM characters WHERE name=?")
        .get("Chrome券獎交通居民").user_id;
      // 臨時 SQLite 給 26 點測試用事件券：1點普通獎＋25點車，不改正式取得方式。
      db.prepare([
        "INSERT INTO character_coupons(user_id,quantity) VALUES(?,26)",
        "ON CONFLICT(user_id) DO UPDATE SET quantity=excluded.quantity"
      ].join(" ")).run(id);
    }finally{db.close();}
    await click(chrome,"#refresh");
    await click(chrome,"#facility-tab-events");
    await until(chrome,"document.querySelectorAll('#coupon-rewards .training-tile').length===30",
      "真正 30 款原版優惠券兌換選項");
    // 原始鍵仍經 API 驗證，僅 UI 比對改為已確認的繁中顯示。
    const prizes=[
      ["福引券","抽獎券",1],["ポルシェ","保時捷",9]
    ];
    for(const [name,displayName,nth] of prizes){
      const selector="#coupon-rewards .training-tile:nth-child("+nth+")";
      assert.match(await evaluate(chrome,
        "document.querySelector("+JSON.stringify(selector)+")?.textContent"),new RegExp(displayName));
      await click(chrome,selector+" button");
      await until(chrome,"document.querySelector('#result-dialog')?.open && "+
        "document.querySelector('#result-dialog-message')?.textContent?.includes('已扣除')",
        "真正點擊 UI 完成兌換 "+name);
    }
    const before=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();"+
      "return {money:s.character.money,bank:s.character.bank,coupons:s.couponBalance,"+
      "vehicle:s.roadTravel.choices.find(x=>x.name==='ポルシェ'),"+
      "other:s.legacyInventory.find(x=>x.name==='福引券')}})()");
    assert.equal(before.coupons,0);
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#coupon-redemptions li').length"),2);
    assert.match(await evaluate(chrome,"document.querySelector('#coupon-redemptions').textContent"),/保時捷/);
    assert.match(await evaluate(chrome,"document.querySelector('#coupon-redemptions').textContent"),/抽獎券/);
    assert.equal(before.vehicle.origin,"coupon");
    assert.equal(before.vehicle.seconds,3);
    assert.ok(before.other);
    const line=before.vehicle.sourceLine;
    // Actual redemption above left the original zero coupon ledger row.
    // Reads and rendering may not remove it; an explicit inventory gesture does.
    const couponRow=()=>{const db=new DatabaseSync(join(dataDir,"solo.sqlite"),{readOnly:true});try{
      return db.prepare("SELECT q.quantity FROM character_coupons q JOIN characters c ON c.user_id=q.user_id WHERE c.name=?").get("Chrome券獎交通居民")?.quantity;
    }finally{db.close();}};
    const seedZero=()=>{const db=new DatabaseSync(join(dataDir,"solo.sqlite"));try{
      db.exec("PRAGMA busy_timeout=5000");
      db.prepare("INSERT INTO character_coupons(user_id,quantity) SELECT user_id,0 FROM characters WHERE name=? ON CONFLICT(user_id) DO UPDATE SET quantity=excluded.quantity").run("Chrome券獎交通居民");
    }finally{db.close();}};
    const waitRemoved=async label=>{for(let i=0;i<80;i++){if(couponRow()===undefined)return;await pause(150);}assert.fail(label);};
    assert.equal(couponRow(),0,"redemption and state reads preserve zero ledger");
    await viewport(chrome,375,812);
    await click(chrome,"#profile-tab-inventory");
    await waitRemoved("explicit inventory tab did not remove zero coupon row");
    // Refresh belongs to the status panel, not the inventory panel.
    // Delay one real GET response, switch using a real inventory click, then
    // seed a controlled zero row after that explicit cleanup. Completing the
    // real refresh while inventory is selected must not do another cleanup.
    seedZero();
    await viewport(chrome,1440,900);
    await click(chrome,"#profile-tab-status");
    await evaluate(chrome,`(()=>{const real=window.fetch.bind(window);
      window.couponRefresh={waiting:false};
      window.fetch=async(input,init)=>{
        const response=await real(input,init);
        if(String(input)==="/api/state"&&!window.couponRefresh.waiting){
          window.couponRefresh.waiting=true;
          await new Promise(resolve=>{window.couponRefresh.release=resolve;});
          window.fetch=real;
        }
        return response;
      };
      return true;
    })()`);
    await click(chrome,"#refresh");
    await until(chrome,"window.couponRefresh?.waiting===true","actual refresh response delayed");
    assert.equal(couponRow(),0,"GET alone preserves zero ledger");
    await click(chrome,"#profile-tab-inventory");
    await waitRemoved("explicit click during refresh did not clean zero row");
    seedZero();
    await evaluate(chrome,"window.couponRefresh.release();true");
    await until(chrome,"!document.querySelector('#inventory-panel').hidden&&Array.from(document.querySelectorAll('.operation-feedback,#result-dialog-message')).some(x=>x.textContent.includes('遊戲資料已更新'))","actual refresh rendered selected inventory");
    assert.equal(couponRow(),0,"refresh/render while inventory is selected must remain passive");
    await click(chrome,"#profile-tab-status");
    await click(chrome,'#facility-shortcuts [data-facility="inventory-panel"]');
    await waitRemoved("map shortcut did not remove zero coupon row");
    seedZero();
    await click(chrome,"#profile-tab-status");
    await chrome.send("Input.dispatchKeyEvent",{type:"keyDown",key:"ArrowRight",code:"ArrowRight",windowsVirtualKeyCode:39});
    await chrome.send("Input.dispatchKeyEvent",{type:"keyUp",key:"ArrowRight",code:"ArrowRight",windowsVirtualKeyCode:39});
    await until(chrome,"document.querySelector('#profile-tab-inventory').getAttribute('aria-selected')==='true'","keyboard inventory tab");
    await waitRemoved("keyboard inventory selection did not remove zero coupon row");
    console.log("A1396_COUPON_LEDGER_CHROME "+JSON.stringify({redeemedZero:true,passivePreserved:true,click:true,shortcut:true,keyboard:true,controlled:true,human:false}));
    await viewport(chrome,375,812);
    const vehicleSelector='#legacy-inventory-list .inventory-item[data-source-line="'+line+'"]';
    await until(chrome,"document.querySelector("+JSON.stringify(vehicleSelector)+")!==null",
      "375px 真實背包顯示本人的券獎保時捷");
    const vehicleText=await evaluate(chrome,
      "document.querySelector("+JSON.stringify(vehicleSelector)+")?.textContent");
    assert.match(vehicleText,/保時捷/);
    assert.match(vehicleText,/可用於公路旅行/);
    const otherSelector='#legacy-inventory-list .inventory-item[data-source-line="'+before.other.sourceLine+'"]';
    assert.match(await evaluate(chrome,
      "document.querySelector("+JSON.stringify(otherSelector)+")?.textContent"),/抽獎券/);
    assert.equal(await evaluate(chrome,
      "document.querySelector("+JSON.stringify(otherSelector+" .inventory-road-link")+")===null"),
      true,"非載具福引券不可誤顯示公路捷徑");
    assert.equal(await evaluate(chrome,"document.querySelector('#town-road-options').open"),false);
    await click(chrome,vehicleSelector+" .inventory-road-link");
    assert.equal(await evaluate(chrome,"document.querySelector('#town-road-options').open"),true,"背包捷徑展開既有公路選車");
    assert.equal(await evaluate(chrome,"document.activeElement?.id"),"road-travel-panel");
    assert.equal(await evaluate(chrome,"document.querySelector('#road-travel-vehicle')?.value"),String(line));
    assert.equal(await evaluate(chrome,"document.querySelector('#road-travel-start')?.disabled"),false);
    const preview=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();"+
      "return {money:s.character.money,bank:s.character.bank,coupons:s.couponBalance,"+
      "remaining:s.roadTravel.choices.find(x=>x.sourceLine==="+line+")?.remaining,"+
      "pending:s.roadTravel.pending}})()");
    assert.deepEqual(preview,{money:before.money,bank:before.bank,coupons:0,
      remaining:before.vehicle.remaining,pending:null},
      "背包選車只帶路，不再扣券、現金或車輛耐久");
    await click(chrome,"#road-travel-start");
    await until(chrome,"document.querySelector('#road-travel-status')?.textContent?.includes('公路旅程進行中')",
      "原版優惠券獎車經真正公路出發按鈕開始旅程");
    const trip=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();"+
      "return {pending:s.roadTravel.pending,money:s.character.money,coupons:s.couponBalance}})()");
    assert.equal(trip.pending.vehicleSourceLine,line);
    assert.equal(trip.money,before.money);
    assert.equal(trip.coupons,0);
    assert.equal(await evaluate(chrome,"document.querySelector('#road-travel-to').disabled"),true);
    assert.equal(await evaluate(chrome,"document.querySelector('#road-travel-vehicle').disabled"),true);
    assert.equal(await evaluate(chrome,"document.querySelector('#road-travel-start').disabled"),true);
    // The planning controls can be collapsed during a real pending journey.
    await click(chrome,"#town-road-options>summary");
    assert.equal(await evaluate(chrome,"document.querySelector('#town-road-options').open"),false);
    assert.ok(await evaluate(chrome,"document.querySelector('#road-travel-status').checkVisibility()&&document.querySelector('#road-travel-arrive').checkVisibility()"));
    // V48: after real arrival the same rendered controls must accept a new route,
    // without reload, refresh, or a synthetic DOM reset.
    await until(chrome,"document.querySelector('#road-travel-arrive')?.disabled===false","真公路倒數完成");
    await click(chrome,"#road-travel-arrive");
    await until(chrome,"document.querySelector('#road-travel-status')?.textContent?.includes('目前尚未出發')","真公路抵達");
    await until(chrome,"document.querySelector('#result-dialog')?.open && "+
      "document.querySelector('#result-dialog-message')?.textContent?.includes('已抵達')",
      "真正完成抵達，未重新載入畫面");
    const controls=await evaluate(chrome,"({destination:document.querySelector('#road-travel-to').disabled,vehicle:document.querySelector('#road-travel-vehicle').disabled,start:document.querySelector('#road-travel-start').disabled,arrive:document.querySelector('#road-travel-arrive').disabled})");
    assert.deepEqual(controls,{destination:false,vehicle:false,start:false,arrive:true});
    const arrived=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();"+
      "return {pending:s.roadTravel.pending,history:s.roadTravel.history,money:s.character.money,"+
      "town:s.character.townId,coupons:s.couponBalance}})()");
    assert.equal(arrived.pending,null);assert.equal(arrived.history.length,1);
    assert.equal(arrived.history.filter(x=>x.id===trip.pending.id).length,1);
    const finished=arrived.history.find(x=>x.id===trip.pending.id);
    assert.equal(finished.pending,false);
    assert.equal(arrived.town,finished.toTownId);
    assert.equal(arrived.money,before.money);
    assert.equal(arrived.coupons,0);
    assert.equal(await evaluate(chrome,"document.querySelector('#town-road-options').open"),false);
    await click(chrome,"#town-road-options>summary");
    assert.equal(await evaluate(chrome,"document.querySelector('#town-road-options').open"),true);
    assert.ok(await evaluate(chrome,"document.querySelector('#road-travel-to').checkVisibility()&&document.querySelector('#road-travel-vehicle').checkVisibility()&&document.querySelector('#road-travel-start').checkVisibility()"));
    const nextTown=(arrived.town+1)%4;
    await evaluate(chrome,`(()=>{const d=document.querySelector('#road-travel-to'),v=document.querySelector('#road-travel-vehicle');d.value="${nextTown}";v.value="walk";d.dispatchEvent(new Event('change',{bubbles:true}));v.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
    await click(chrome,"#road-travel-start");
    await until(chrome,"document.querySelector('#road-travel-status')?.textContent?.includes('公路旅程進行中')","抵達後無刷新再次選城選車出發");
    const next=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return s.roadTravel.pending})()");
    assert.equal(next.requestedToTownId,nextTown);assert.equal(next.vehicleSourceLine,null);
    console.log("A_V48_ROAD_ARRIVAL_CHROME "+JSON.stringify({arrival:true,selectors:true,secondJourney:true,refresh:false}));
  }finally{
    await chrome?.stop();
    await web?.stop();
    rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});
  }
});

test("Chrome：單機百貨ギフト類ベスパ→背包辨識公路用途→選車出發",{
  timeout:180000
},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-gift-road-"));
  const dataDir=join(workspace,"sqlite");
  let web=null,chrome=null;
  try{
    web=await startWeb(dataDir);
    chrome=await openChrome(join(workspace,"chrome-profile"));
    await chrome.send("Page.enable");
    await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,CREATE_FORM_READY_EXPRESSION+"&&document.querySelector('#create-submit')?.getBoundingClientRect().height>0","開始單機建角");
    await evaluate(chrome,"window.confirm=()=>true");
    await fill(chrome,'#create-form [name="name"]',"Chrome禮品載具居民");
    await click(chrome,"#create-submit");
    await until(chrome,"document.querySelector('#game')?.hidden===false","單機角色建立完成");
    await click(chrome,"#solo-starter-create");
    await until(chrome,"document.querySelector('#solo-starter-town')?.hidden===true","Web 試玩街區已建立");
    const catalog=parseLegacyRetailCatalog(decodeLegacyText(
      readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url))));
    const vespa=catalog.find(x=>x.originalLine===396);
    assert.ok(vespa);
    assert.equal(vespa.name,"ベスパ");
    assert.equal(vespa.category,"ギフト");
    assert.equal(vespa.effect,"無");
    const db=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{
      // 僅在 Chrome 臨時資料庫固定合法來源商品上架，不改正式隨機貨架。
      const listed=db.prepare("SELECT sku,position FROM retail_stock WHERE shop='depart1' ORDER BY position").all();
      assert.equal(listed.length,110);
      if(!listed.some(x=>x.sku===vespa.sku)){
        const slot=listed.find(x=>x.sku!==vespa.sku);assert.ok(slot);
        db.prepare("UPDATE retail_stock SET sku=?,remaining=5 WHERE shop='depart1' AND position=?")
          .run(vespa.sku,slot.position);
      }else db.prepare("UPDATE retail_stock SET remaining=5 WHERE shop='depart1' AND sku=?")
        .run(vespa.sku);
      db.prepare("UPDATE characters SET money=5000000 WHERE name='Chrome禮品載具居民'").run();
    }finally{db.close();}
    await click(chrome,"#refresh");
    await click(chrome,"#facility-tab-shops");
    await until(chrome,"document.querySelector('#retail-items input[value="+JSON.stringify(vespa.sku)+"]')!==null",
      "真正百貨上架原版禮品類ベスパ");
    await click(chrome,'#retail-items input[type="radio"][value='+JSON.stringify(vespa.sku)+']');
    await click(chrome,"#retail-items .shop-checkout button");
    await until(chrome,"document.querySelector('#result-dialog')?.open && document.querySelector('#result-dialog-message')?.textContent?.includes('已購入')",
      "玩家使用百貨畫面購入ベスパ");
    const before=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();"+
      "return {money:s.character.money,bank:s.character.bank,lines:s.roadTravel.choices.filter(x=>x.name==='ベスパ'),pending:s.roadTravel.pending}})()");
    assert.equal(before.lines.length,1);
    assert.equal(before.lines[0].origin,"retail");
    assert.equal(before.lines[0].category,"ギフト");
    assert.equal(before.pending,null);
    const line=before.lines[0].sourceLine;
    await viewport(chrome,375,812);
    await click(chrome,"#profile-tab-inventory");
    await until(chrome,"document.querySelector('#legacy-inventory-list details.inventory-secondary')!==null",
      "可展開的禮品與公路載具分類");
    await click(chrome,"#legacy-inventory-list details.inventory-secondary > summary");
    const selector='#legacy-inventory-list .inventory-gift-row[data-source-line="'+line+'"]';
    assert.match(await evaluate(chrome,
      "document.querySelector("+JSON.stringify(selector)+")?.textContent"),/可用於公路旅行/);
    const goto=selector+" button";
    assert.equal(await evaluate(chrome,"document.querySelector('#town-road-options').open"),false);
    await click(chrome,goto);
    assert.equal(await evaluate(chrome,"document.querySelector('#town-road-options').open"),true,"背包捷徑展開既有公路選車");
    assert.equal(await evaluate(chrome,"document.activeElement?.id"),"road-travel-panel");
    assert.equal(await evaluate(chrome,"document.querySelector('#road-travel-vehicle')?.value"),String(line));
    assert.equal(await evaluate(chrome,"document.querySelector('#road-travel-start')?.disabled"),false);
    const still=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();"+
      "return {money:s.character.money,bank:s.character.bank,remaining:s.roadTravel.choices.find(x=>x.sourceLine==="+line+")?.remaining,pending:s.roadTravel.pending}})()");
    assert.deepEqual(still,{money:before.money,bank:before.bank,
      remaining:before.lines[0].remaining,pending:null},
      "背包跳轉與選車不可以直接扣現金或載具耐久");
    await click(chrome,"#road-travel-start");
    await until(chrome,"document.querySelector('#road-travel-status')?.textContent?.includes('公路旅程進行中')",
      "玩家從背包選擇的禮品類載具已成功出發");
    const after=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();"+
      "return {pending:s.roadTravel.pending,money:s.character.money}})()");
    assert.equal(after.pending.vehicleSourceLine,line);
    assert.equal(after.money,before.money,"使用自己持有的原版載具不額外扣現金");
  }finally{
    await chrome?.stop();
    await web?.stop();
    rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});
  }
});

test("Chrome：健身房減重→真實百貨寵物／信用卡→背包使用／分類收合→信用付款→跨重啟與手機視埠",{
  timeout:240000
},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-recent-"));
  const dataDir=join(workspace,"sqlite");
  let web=null,chrome=null;
  try{
    web=await startWeb(dataDir);
    chrome=await openChrome(join(workspace,"chrome-profile"));
    await chrome.send("Page.enable");
    await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,CREATE_FORM_READY_EXPRESSION+"&&document.querySelector('#create-submit')?.getBoundingClientRect().height>0","顯示新角色建立頁");
    await evaluate(chrome,"window.confirm=()=>true");
    await fill(chrome,'#create-form [name="name"]',"Chrome近期驗收");
    await click(chrome,"#create-submit");
    await until(chrome,"document.querySelector('#game')?.hidden===false","建立單機角色");
    await click(chrome,"#solo-starter-create");
    await until(chrome,"document.querySelector('#solo-starter-town')?.hidden===true","單機試玩街區已建立");

    // 先用真正的 Chrome 點擊健身房課程：不是直接 POST /api/train。
    const initial=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return {character:s.character,lesson:s.trainingLessons.find(x=>x.key==='gym-3')}})()");
    assert.equal(initial.character.weight,60);
    assert.equal(initial.lesson.weightLoss,0.08);
    await click(chrome,"#facility-tab-training");
    await until(chrome,"document.querySelector('#gym-lessons .training-tile:nth-child(2) .small')?.textContent?.includes('Web 補完規則預計減重 0.08')","游泳以外的健走卡片提示 Web 減重");
    await click(chrome,"#gym-lessons .training-tile:nth-child(2) button");
    await until(chrome,"document.querySelector('#result-dialog')?.open && document.querySelector('#result-dialog-message')?.textContent?.includes('體重減少 0.08')","健走完成減重結果");
    const afterGym=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return {character:s.character,gymCooldownMs:s.gymCooldownMs}})()");
    assert.equal(afterGym.character.weight,59.92);
    assert.equal(afterGym.character.stats.kenkou,initial.character.stats.kenkou+3);
    assert.equal(afterGym.character.money,initial.character.money-800);
    assert.equal(afterGym.character.bodyEnergy,initial.character.bodyEnergy-8);
    assert.equal(afterGym.character.bmi,Math.round(59.92/((afterGym.character.height/100)**2)*10)/10);
    assert.ok(afterGym.gymCooldownMs>0);
    await click(chrome,"#profile-tab-status");
    assert.match(await evaluate(chrome,"document.querySelector('#measurements')?.textContent"),/59\.92/);
    assert.equal(await evaluate(chrome,"document.querySelector('#gym-lessons .training-tile:nth-child(2) button')?.disabled"),true);

    // 只改獨立測試的 SQLite 貨架；正式遊戲仍由原版貨架每日隨機抽選。
    const catalog=parseLegacyRetailCatalog(decodeLegacyText(
      readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url))));
    const selected=["ガチャピン","スペシャルクレジットカード"].map(name=>{
      const item=catalog.find(x=>x.name===name);
      assert.ok(item,"原版商品必須存在："+name);
      return item;
    });
    const db=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{
      const listed=db.prepare("SELECT sku,position FROM retail_stock WHERE shop='depart1'").all();
      assert.equal(listed.length,110);
      const targets=new Set(selected.map(item=>item.sku));
      const available=new Set(listed.map(item=>item.sku));
      const slots=listed.filter(item=>!targets.has(item.sku));
      for(const item of selected){
        if(!available.has(item.sku)){
          const slot=slots.shift();assert.ok(slot);
          db.prepare("UPDATE retail_stock SET sku=?,remaining=5 WHERE shop='depart1' AND position=?").run(item.sku,slot.position);
        }else db.prepare("UPDATE retail_stock SET remaining=5 WHERE shop='depart1' AND sku=?").run(item.sku);
      }
      db.prepare("UPDATE characters SET money=5000000,bank=3000000 WHERE name=?").run("Chrome近期驗收");
    }finally{db.close();}
    // 使用 UI 的「更新狀態」讓後端重新載入新的測試貨架。
    await click(chrome,"#refresh");
    const petSku=selected[0].sku,cardSku=selected[1].sku;
    await until(chrome,"document.querySelector('#retail-items input[value="+JSON.stringify(petSku)+"]')!==null && document.querySelector('#retail-items input[value="+JSON.stringify(cardSku)+"]')!==null","測試貨架已呈現寵物與信用卡");
    await click(chrome,"#facility-tab-shops");
    await click(chrome,'#retail-items input[type="radio"][value='+JSON.stringify(petSku)+']');
    await click(chrome,"#retail-items .shop-checkout button");
    await until(chrome,"document.querySelector('#result-dialog')?.open && document.querySelector('#result-dialog-message')?.textContent?.includes('已購入')","玩家點擊購買寵物完成");

    await click(chrome,"#profile-tab-inventory");
    await until(chrome,"document.querySelector('#inventory-general-usage')?.textContent?.trim()==='1 / 25 格'","背包的一般物品顯示 1／25 格");
    const petLine=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return s.legacyInventory.find(x=>x.name==='ガチャピン')?.sourceLine})()");
    assert.ok(Number.isSafeInteger(petLine));
    const petSelector='#legacy-inventory-list .inventory-item[data-source-line="'+petLine+'"]';
    await until(chrome,"document.querySelector("+JSON.stringify(petSelector+" .inventory-item-controls button")+")?.disabled===false","加查賓背包使用按鈕可點");
    await click(chrome,petSelector+" .inventory-item-controls button");
    await until(chrome,"document.querySelector('#result-dialog')?.open && document.querySelector('#result-dialog-message')?.textContent?.includes('已使用')","玩家點擊使用寵物完成");
    const afterPet=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return {stats:s.character.stats,item:s.legacyItemActions.find(x=>x.sourceLine==="+petLine+")}})()");
    assert.equal(afterPet.stats.love,initial.character.stats.love+15);
    assert.equal(afterPet.stats.unique,initial.character.stats.unique+15);
    assert.equal(afterPet.stats.etti,initial.character.stats.etti+15);
    assert.equal(afterPet.item.remaining,3,"原版日制寵物使用後不扣有效天數");
    assert.equal(afterPet.item.canUse,false,"原版 120 分鐘冷卻仍存在");
    assert.equal(await evaluate(chrome,"document.querySelector("+JSON.stringify(petSelector+" .inventory-item-controls button")+")?.disabled"),true);

    await click(chrome,"#facility-tab-shops");
    await click(chrome,'#retail-items input[type="radio"][value='+JSON.stringify(cardSku)+']');
    await click(chrome,"#retail-items .shop-checkout button");
    await until(chrome,"document.querySelector('#result-dialog')?.open && document.querySelector('#result-dialog-message')?.textContent?.includes('已購入')","玩家點擊購買信用卡完成");
    await click(chrome,"#profile-tab-inventory");
    await until(chrome,"document.querySelector('#inventory-general-usage')?.textContent?.trim()==='2 / 25 格'","背包容量 2／25 格");
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#legacy-inventory-list .inventory-category').length"),2,
      "寵物與日用品應分為兩個背包分類");
    const categories="#legacy-inventory-list details.inventory-category";
    await click(chrome,categories+" > summary");
    await until(chrome,"document.querySelector("+JSON.stringify(categories)+")?.open===false","分類可由滑鼠收合");
    await click(chrome,"#profile-tab-status");
    await click(chrome,"#refresh");
    await click(chrome,"#profile-tab-inventory");
    assert.equal(await evaluate(chrome,"document.querySelector("+JSON.stringify(categories)+")?.open"),false,
      "收合選擇應跨畫面同步保留");
    await click(chrome,categories+" > summary");
    await until(chrome,"document.querySelector("+JSON.stringify(categories)+")?.open===true","分類可再次展開");

    const cardLine=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return s.legacyInventory.find(x=>x.name==='スペシャルクレジットカード')?.sourceLine})()");
    assert.ok(Number.isSafeInteger(cardLine));
    const cardSelector='#legacy-inventory-list .inventory-item[data-source-line="'+cardLine+'"]';
    await click(chrome,cardSelector+" .inventory-item-controls button");
    await until(chrome,"document.querySelector('#result-dialog')?.open && document.querySelector('#result-dialog-message')?.textContent?.includes('已使用')","使用特殊信用卡後能力生效");
    const afterCard=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return {stats:s.character.stats,bank:s.character.bank,money:s.character.money,card:s.classroomCreditCards.find(x=>x.sourceLine==="+cardLine+")}})()");
    assert.equal(afterCard.stats.kokugo,initial.character.stats.kokugo+1);
    assert.equal(afterCard.stats.love,initial.character.stats.love+16);
    assert.ok(afterCard.card,"背包使用不應讓信用卡支付資格失效");

    // 使用真實百貨 UI 的「信用卡」付款選單，核對只扣普通存款。
    const affordable=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return s.retailGoods.find(x=>x.shop==='depart1'&&x.stock>0&&x.price>0&&x.price<=10000&&x.sku!=="+JSON.stringify(petSku)+"&&x.sku!=="+JSON.stringify(cardSku)+")?.sku||null})()");
    assert.ok(affordable,"原版百貨貨架應有可用信用卡購買的平價商品");
    await click(chrome,"#facility-tab-shops");
    await click(chrome,'#retail-items input[type="radio"][value='+JSON.stringify(affordable)+']');
    const select="#retail-items .shop-checkout select[aria-label$='付款方式']";
    const chosen=await evaluate(chrome,"(function(){const el=document.querySelector("+JSON.stringify(select)+");if(!el)return false;el.value='card:"+cardLine+"';el.dispatchEvent(new Event('change',{bubbles:true}));return el.value==='card:"+cardLine+"';})()");
    assert.equal(chosen,true,"信用卡仍列於真實百貨付款方式");
    await click(chrome,"#retail-items .shop-checkout button");
    await until(chrome,"document.querySelector('#result-dialog')?.open && document.querySelector('#result-dialog-message')?.textContent?.includes('普通存款支付')","信用卡付款成功提示");
    const afterPayment=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return {bank:s.character.bank,money:s.character.money,stats:s.character.stats,purchases:s.retailPurchases.length,weight:s.character.weight,bmi:s.character.bmi}})()");
    assert.ok(afterPayment.bank<afterCard.bank);
    assert.equal(afterPayment.money,afterCard.money);
    assert.equal(afterPayment.stats.kokugo,afterCard.stats.kokugo,"信用卡結帳本身不增加能力");
    assert.equal(afterPayment.weight,59.92);

    // 375／768px 用同一份持久角色資料，檢查背包容量、分類與可點擊狀態。
    for(const width of [768,375]){
      await viewport(chrome,width,width===375?812:1024);
      await click(chrome,"#profile-tab-inventory");
      assert.match(await evaluate(chrome,"document.querySelector('#inventory-general-usage')?.textContent"),/\/ 25 格/);
      assert.ok(await evaluate(chrome,"document.querySelectorAll('#legacy-inventory-list .inventory-category').length>=2"));
      await click(chrome,"#legacy-inventory-list .inventory-category > summary");
      await click(chrome,"#legacy-inventory-list .inventory-category > summary");
      await click(chrome,"#profile-tab-status");
      assert.match(await evaluate(chrome,"document.querySelector('#measurements')?.textContent"),/59\.92/);
    }

    // Node 伺服器重啟：真正用瀏覽器重新導航，核對 UI 與後端持久資料。
    await web.stop();
    web=await startWeb(dataDir);
    await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,"Boolean(document.querySelector('#game')&&!document.querySelector('#game').hidden)||Boolean(document.querySelector('#solo-lobby')&&!document.querySelector('#solo-lobby').hidden)","重啟後已找到原角色");
    const lobby=await evaluate(chrome,"Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)");
    if(lobby)await click(chrome,"#solo-continue");
    await until(chrome,"document.querySelector('#game')?.hidden===false","重啟後繼續既有單機角色");
    await click(chrome,"#profile-tab-status");
    assert.match(await evaluate(chrome,"document.querySelector('#measurements')?.textContent"),/59\.92/);
    const resumed=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return {bank:s.character.bank,money:s.character.money,stats:s.character.stats,weight:s.character.weight,bmi:s.character.bmi,purchases:s.retailPurchases.length,pet:s.legacyItemActions.find(x=>x.sourceLine==="+petLine+"),card:s.classroomCreditCards.find(x=>x.sourceLine==="+cardLine+")}})()");
    assert.equal(resumed.weight,afterPayment.weight);
    assert.equal(resumed.bmi,afterPayment.bmi);
    assert.equal(resumed.bank,afterPayment.bank);
    assert.equal(resumed.money,afterPayment.money);
    assert.equal(resumed.stats.love,afterPayment.stats.love);
    assert.equal(resumed.stats.kokugo,afterPayment.stats.kokugo);
    assert.equal(resumed.purchases,afterPayment.purchases);
    assert.ok(resumed.pet&&resumed.card,"重啟後仍持有原寵物及信用卡");
  }finally{
    await chrome?.stop();
    await web?.stop();
    rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});
  }
});


test("M1 Chrome 職業介紹所：150職業、搜尋篩選、條件展開保留、實際應徵與薪資偏好",{timeout:120000},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-jobs-module-"));
  const dataDir=join(workspace,"sqlite");
  let web=null,chrome=null;
  const state=()=>fetch(web.url+"/api/state").then(r=>r.json());
  const select=async(id,value)=>{
    const selected=await evaluate(chrome,`(()=>{const e=document.getElementById(${JSON.stringify(id)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event("change",{bubbles:true}));return e.value;})()`);
    assert.equal(selected,value);
  };
  try{
    web=await startWeb(dataDir);
    const db0=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{
      const parts=new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Taipei",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date());
      const get=type=>Number(parts.find(x=>x.type===type)?.value??0);
      const offset=(12*3600000-((get("hour")*60+get("minute"))*60+get("second"))*1000+86400000)%86400000;
      db0.prepare("UPDATE solo_clock SET offset_ms=? WHERE id=1").run(offset);
    }finally{db0.close();}
    chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,CREATE_FORM_READY_EXPRESSION,"職業建角");
    await evaluate(chrome,"window.confirm=()=>true");
    await fill(chrome,'#create-form [name="name"]',"職業模組驗證");
    await click(chrome,"#create-submit");
    await until(chrome,"!document.querySelector('#game')?.hidden","職業主畫面");
    await click(chrome,"#facility-tab-jobs");
    const initial=await state();
    assert.equal(initial.jobs.length,150);
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#jobs .job').length"),150);
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#jobs .job.active').length"),1);
    assert.match(await evaluate(chrome,"document.querySelector('#jobs .job.active .job-main span').textContent"),/日薪打工/);
    const police=initial.jobs.find(j=>j.originalName==="警官");
    assert.ok(police);assert.ok(police.reason);
    await fill(chrome,"#job-search",police.name);
    const detailSelector='#jobs details[data-job-key='+JSON.stringify(police.key)+']';
    const rowExpr=`document.querySelector(${JSON.stringify(detailSelector)})?.closest(".job")`;
    await until(chrome,`Boolean(${rowExpr})`,"警官搜尋");
    assert.equal(await evaluate(chrome,`${rowExpr}.querySelector("button").disabled`),true);
    assert.match(await evaluate(chrome,`${rowExpr}.querySelector(".job-eligibility").textContent`),/目前未達就職條件/);
    await click(chrome,detailSelector+" summary");
    assert.equal(await evaluate(chrome,`document.querySelector(${JSON.stringify(detailSelector)}).open`),true);
    assert.match(await evaluate(chrome,`document.querySelector(${JSON.stringify(detailSelector)}).textContent`),/身高.*要求/);
    assert.ok(await evaluate(chrome,`document.querySelector(${JSON.stringify(detailSelector)}).querySelectorAll(".job-stats-grid .job-condition").length`) > 0);
    await click(chrome,"#profile-tab-status");await click(chrome,"#refresh");
    await until(chrome,`document.querySelector(${JSON.stringify(detailSelector)})?.open===true`,"重繪保留條件展開");
    await click(chrome,"#facility-tab-jobs");
    await select("job-filter","available");
    assert.equal(await evaluate(chrome,`Boolean(${rowExpr})`),false);
    await select("job-filter","all");
    await fill(chrome,"#job-search","__不存在的職業__");
    assert.match(await evaluate(chrome,"document.querySelector('#jobs').textContent"),/沒有符合條件的職業/);
    // 隔離 SQLite 受控資格：沿用正式第48階段警官測試的身高、體重及能力。
    const seed=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{
      const stats=Object.fromEntries(Object.keys(initial.character.stats).map(k=>[k,Math.max(200,police.requirements[k]??0)]));
      seed.prepare("UPDATE characters SET height=180,weight=65,bmi=20.1,stats_json=?,body_energy=200,brain_energy=200").run(JSON.stringify(stats));
    }finally{seed.close();}
    const eligible=await state();
    assert.equal(eligible.jobs.find(j=>j.key===police.key).reason,null);
    await click(chrome,"#profile-tab-status");await click(chrome,"#refresh");
    await click(chrome,"#facility-tab-jobs");await fill(chrome,"#job-search",police.name);await select("job-filter","available");
    await until(chrome,`Boolean(${rowExpr})&&!${rowExpr}.querySelector("button").disabled`,"警官可應徵");
    await viewport(chrome,768,900);
    // CDP 真實點擊該列的應徵按鈕，不以直接 POST 代替玩家入口。
    const index=await evaluate(chrome,`[...document.querySelectorAll("#jobs .job")].indexOf(${rowExpr})+1`);
    assert.ok(index>0);
    await click(chrome,`#jobs .job:nth-child(${index}) button`);
    await until(chrome,`Boolean(${rowExpr}?.classList.contains("active"))`,"應徵後任職");
    const hired=await state();assert.equal(hired.character.jobId,police.key);
    assert.equal(hired.character.jobExperience,0);assert.equal(hired.character.jobWorkCount,0);
    assert.equal(hired.character.workCount,initial.character.workCount);
    await dismiss(chrome);
    await viewport(chrome,375,812);
    await select("salary-payment","bank");
    await until(chrome,"!document.querySelector('#salary-payment').disabled&&document.querySelector('#salary-payment').value==='bank'","薪資偏好保存");
    const saved=await state();assert.equal(saved.character.salaryPayment,"bank");
    assert.equal(saved.character.jobId,police.key);assert.equal(saved.character.money,hired.character.money);assert.equal(saved.character.bank,hired.character.bank);
    console.log("UI_JOBS_MODULE "+JSON.stringify({widths:[1440,768,375],jobs:150,locked:true,search:true,filter:true,expanded:true,hired:police.key,payment:"bank"}));
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("Chrome 多人街頭格鬥：真實按鈕送出戰鬥、展開戰報、手機視窗",{
  timeout:90000
},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-street-"));
  let web=null,chrome=null;
  try{
    web=await startWeb(join(workspace,"sqlite"),"multi");
    chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,"Boolean(document.querySelector('#auth'))","登入頁");
    const seeded=await evaluate(chrome,`(async()=>{
      const post=(path,data)=>fetch("/api/"+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
      const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(k=>[k,20]));
      const results=[];
      for(const [username,name] of [["chrome_street_a","格鬥居民甲"],["chrome_street_b","格鬥居民乙"]]){
        results.push((await post("register",{username,password:"chrome-street-pass"})).status);
        results.push((await post("character",{name,gender:"male",stats})).status);
      }
      return results;
    })()`);
    assert.deepEqual(seeded,[200,200,200,200]);
    const setCash=amount=>{
      const db=new DatabaseSync(join(workspace,"sqlite","multi.sqlite"));
      try{db.exec("PRAGMA busy_timeout=5000");assert.equal(db.prepare("UPDATE characters SET money=?,bank=1000000 WHERE name=?").run(amount,"格鬥居民乙").changes,1);}
      finally{db.close();}
    };
    setCash(14999);
    await chrome.send("Page.reload");
    await until(chrome,"document.querySelector('#game')?.hidden===false && document.querySelector('#street-fight-status')?.textContent?.includes('參戰現金不足')","低於門檻顯示原因");
    await click(chrome,"#home-street-fight");
    assert.equal(await evaluate(chrome,"document.querySelector('#facility-pane-battle').hidden"),false);
    assert.equal(await evaluate(chrome,"document.querySelector('#map-editor').hidden"),true);
    assert.equal(await evaluate(chrome,"document.querySelector('#street-fight-play').disabled"),true);
    assert.match(await evaluate(chrome,"document.querySelector('#street-fight-status').textContent"),/15,000/);
    assert.match(await evaluate(chrome,"document.querySelector('#street-fight-panel').textContent"),/不是固定入場費/);
    setCash(15000);
    await chrome.send("Page.reload");
    await until(chrome,"document.querySelector('#game')?.hidden===false && document.querySelector('#street-fight-play')?.disabled===false","恰好 15,000 元格鬥入口可使用");
    await click(chrome,"#home-street-fight");
    await evaluate(chrome,"window.confirm=()=>true");
    await loseBattleResponse(chrome,"street-fight/play");
    await click(chrome,"#street-fight-play");
    await until(chrome,"window.hRetry.lost && !document.querySelector('#street-fight-play').disabled","街頭已提交，失去回應後可重試");
    const streetCommitted=await browserBattleState(chrome,"streetFight");
    assert.equal(streetCommitted.history.length,1);
    await click(chrome,"#street-fight-play");
    await until(chrome,"document.querySelector('#street-fight-history summary')?.textContent?.includes('平手')","顯示實際格鬥結果");
    await verifyBattleRetry(chrome);
    assert.deepEqual(await browserBattleState(chrome,"streetFight"),streetCommitted);
    await click(chrome,"#street-fight-history summary");
    await until(chrome,"document.querySelector('#street-fight-history details')?.open===true","戰報可展開");
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#street-fight-history details ol li').length"),50);
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#street-fight-history details dl dt').length"),17);
    for(const width of [1440,768,375]){
      await viewport(chrome,width,width===375?812:width===768?1024:900);
      assert.ok(await evaluate(chrome,"document.querySelector('#street-fight-status')?.textContent?.length>0"));
      if(await evaluate(chrome,"document.querySelector('#street-fight-history details')?.open"))await click(chrome,"#street-fight-history summary");
      await click(chrome,"#street-fight-history summary");
      await until(chrome,"document.querySelector('#street-fight-history details')?.open===true","街頭 "+width+"px 戰報");
      assert.equal(await evaluate(chrome,"document.querySelectorAll('#street-fight-history details ol li').length"),50);
      assert.equal(await evaluate(chrome,"document.querySelectorAll('#street-fight-history details dl dt').length"),17);
    }
    const saved=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return s.streetFight.history.length})()");
    assert.equal(saved,1);
    await web.stop();web=await startWeb(join(workspace,"sqlite"),"multi");
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==='格鬥居民乙'","多人重啟保留登入與本人資料");
    assert.deepEqual(await browserBattleState(chrome,"streetFight"),streetCommitted);
    await click(chrome,"#logout");
    await until(chrome,"!document.querySelector('#auth')?.hidden","真正登出");
    await fill(chrome,'#login-form [name="username"]',"chrome_street_a");
    await fill(chrome,'#login-form [name="password"]',"chrome-street-pass");
    await click(chrome,"#login-form button[type=submit]");
    await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==='格鬥居民甲'","另一帳號實際登入");
    const other=await browserBattleState(chrome,"streetFight");
    assert.equal(other.history.length,0);
    assert.equal(other.money,100000);
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#street-fight-history details').length"),0);
    console.log("H_STREET "+JSON.stringify({retry:true,restart:true,otherHistory:other.history.length,widths:[1440,768,375]}));
  }finally{
    await chrome?.stop();await web?.stop();
    rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});
  }
});

test("Chrome C 聯賽：實際培育、模仿者比賽、戰報與手機視窗",{timeout:90000},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-c-league-"));let web=null,chrome=null;
  try{
    web=await startWeb(join(workspace,"sqlite"));chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});await until(chrome,CREATE_FORM_READY_EXPRESSION+"&&document.querySelector('#create-submit')?.getBoundingClientRect().height>0","建角入口");
    await evaluate(chrome,"window.confirm=()=>true");await fill(chrome,'#create-form [name="name"]',"聯賽測試居民");await click(chrome,"#create-submit");
    await until(chrome,"document.querySelector('#game')?.hidden===false","主畫面");
    await click(chrome,"#home-c-league");
    assert.equal(await evaluate(chrome,"document.querySelector('#facility-pane-battle').hidden"),false);
    await click(chrome,"#c-league-open");await until(chrome,"document.querySelector('#c-league-result')?.textContent?.includes('已進入第 1 季')","明確進入聯賽");
    await click(chrome,"#c-league-training summary");
    // The actual form submits an empty name; verify server rejection leaves no fighter or cash change.
    const beforeInvalid=await browserBattleState(chrome,"cLeague");
    await fill(chrome,"#c-league-name","");
    await evaluate(chrome,`(()=>{const real=window.fetch.bind(window);window.hInvalid=null;
      window.fetch=async(input,init)=>{const response=await real(input,init);
        if(String(input)==="/api/c-league/train")window.hInvalid={status:response.status,body:await response.clone().json()};
        return response;
      };return true;})()`);
    await click(chrome,"#c-league-train");
    await until(chrome,"window.hInvalid?.status===400&&!document.querySelector('#c-league-train').disabled","無效名稱由正式後端拒絕");
    assert.match(await evaluate(chrome,"window.hInvalid.body.error"),/名稱/);
    assert.deepEqual(await browserBattleState(chrome,"cLeague"),beforeInvalid);
    assert.equal(await evaluate(chrome,"(async()=>Boolean((await(await fetch('/api/state')).json()).cLeague.character))()"),false);
    await fill(chrome,"#c-league-name","模仿測試");await fill(chrome,'#c-league-fields input[data-stat="kenkou"]',1);
    await click(chrome,"#c-league-train");await until(chrome,"document.querySelector('#c-league-result')?.textContent?.includes('培育已儲存')","實際培育完成");
    await until(chrome,"document.querySelector('#c-league-play')?.disabled===false","比賽可用");
    await loseBattleResponse(chrome,"c-league/play");
    await click(chrome,"#c-league-play");
    await until(chrome,"window.hRetry.lost&&!document.querySelector('#c-league-play').disabled","C聯賽已提交但回應遺失");
    const cCommitted=await browserBattleState(chrome,"cLeague");assert.equal(cCommitted.history.length,1);
    await click(chrome,"#c-league-play");
    await until(chrome,"document.querySelector('#c-league-history summary')?.textContent?.includes('模仿者')","模仿者戰報");
    await verifyBattleRetry(chrome);
    assert.deepEqual(await browserBattleState(chrome,"cLeague"),cCommitted);
    assert.equal(await evaluate(chrome,"document.querySelector('#c-league-play').disabled"),true);
    const saved=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return {n:s.cLeague.history.length,kenkou:s.cLeague.character.stats.kenkou,mimic:s.cLeague.history[0].mimic}})()");
    assert.deepEqual(saved,{n:1,kenkou:1,mimic:true});
    assert.match(await evaluate(chrome,"document.querySelector('#c-league-result').textContent"),/勝利.*100/);
    assert.match(await evaluate(chrome,"document.querySelector('#c-league-panel').textContent"),/零能量可參賽/);
    assert.match(await evaluate(chrome,"document.querySelector('#c-league-training').textContent"),/餘額不足拒絕/);
    for(const width of [1440,768,375]){
      await viewport(chrome,width,width===375?812:width===768?1024:900);
      assert.ok(await evaluate(chrome,"document.querySelector('#c-league-status').textContent.includes('1 / 100')"));
      if(!await evaluate(chrome,"document.querySelector('#c-league-history').parentElement.open"))await click(chrome,"#c-league-panel details:has(> #c-league-history) > summary");
      if(await evaluate(chrome,"document.querySelector('#c-league-history details')?.open"))await click(chrome,"#c-league-history summary");
      await click(chrome,"#c-league-history summary");
      await until(chrome,"document.querySelector('#c-league-history details')?.open===true","C聯賽 "+width+"px 戰報");
      assert.ok(await evaluate(chrome,"document.querySelectorAll('#c-league-history ol li').length>0"));
    }
    // Page.navigate may return before the new document is rendered. Missing nodes
    // must not satisfy !node?.hidden, nor may a still-visible old page pass.
    const oldDocument=await evaluate(chrome,"performance.timeOrigin");
    await web.stop();web=await startWeb(join(workspace,"sqlite"));
    const nav=await chrome.send("Page.navigate",{url:web.url});assert.ok(!nav.errorText,nav.errorText);
    const newDocument="location.origin==="+JSON.stringify(new URL(web.url).origin)+"&&performance.timeOrigin!=="+JSON.stringify(oldDocument)+"&&document.readyState==='complete'";
    const visible=selector=>`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.closest('[hidden]'))return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&e.checkVisibility({contentVisibilityAuto:true,visibilityProperty:true});})()`;
    const gameReady=visible("#game"),lobbyReady=visible("#solo-lobby")+"&&"+visible("#solo-continue")+"&&!document.querySelector('#solo-continue').disabled";
    await until(chrome,newDocument+"&&("+gameReady+"||("+lobbyReady+"))","C重啟保留居民（新文件及可見入口）");
    if(await evaluate(chrome,lobbyReady))await click(chrome,"#solo-continue");
    await until(chrome,newDocument+"&&"+gameReady,"C重啟主畫面");
    assert.deepEqual(await browserBattleState(chrome,"cLeague"),cCommitted);
    await click(chrome,"#home-c-league");
    assert.match(await evaluate(chrome,"document.querySelector('#c-league-history summary').textContent"),/模仿者/);
    console.log("H_C_LEAGUE "+JSON.stringify({retry:true,restart:true,invalidRejected:true,widths:[1440,768,375]}));
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("Chrome 戰鬥事件 #38：真實事件結算後的彈窗與375px背包",{timeout:90000},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-event38-"));let web=null,chrome=null;
  try{
    const dataDir=join(workspace,"sqlite");web=await startWeb(dataDir);chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});await until(chrome,CREATE_FORM_READY_EXPRESSION+"&&document.querySelector('#create-submit')?.getBoundingClientRect().height>0","建角入口");
    await evaluate(chrome,"window.confirm=()=>true");await fill(chrome,'#create-form [name="name"]',"戰鬥事件居民");await click(chrome,"#create-submit");
    await until(chrome,"document.querySelector('#game')?.hidden===false","主畫面");
    const state=await evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    const db=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{
      const actor=db.prepare("SELECT user_id,stats_json,last_event_day FROM characters").get();
      db.prepare("UPDATE characters SET stats_json=?,last_event_day='2000-01-01' WHERE user_id=?").run(JSON.stringify({...JSON.parse(actor.stats_json),power:1000}),actor.user_id);
      const rolls=[0,(38-.5)/44,0,.55];settleDailyIllnessEvent(db,actor.user_id,actor.last_event_day,state.gameTimeMs,()=>rolls.shift());
    }finally{db.close();}
    await chrome.send("Page.reload");await until(chrome,"document.querySelector('#game')?.hidden===false||Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)","重載角色");
    if(await evaluate(chrome,"Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)"))await click(chrome,"#solo-continue");
    await until(chrome,"!document.querySelector('#event-popup')?.hidden&&document.querySelector('#event-popup-body').textContent.includes('聖誕老人戰鬥')","原版戰鬥事件彈窗");
    const eventText=await evaluate(chrome,"document.querySelector('#event-popup-body').textContent");
    assert.equal(eventText,"聖誕老人戰鬥：擊敗聖誕老人，獲得真人大小聖誕老人玩偶，耐久增加 10 次。");
    assert.doesNotMatch(eventText,/[\u3040-\u30ff]/);
    await click(chrome,"#event-popup-close");
    for(const width of [1440,768,375]){
      await viewport(chrome,width,width===375?812:width===768?1024:900);
      await click(chrome,"#profile-tab-inventory");
      const inventoryText=await evaluate(chrome,"document.querySelector('#legacy-inventory-list').textContent");
      assert.match(inventoryText,/Web 聖誕老人戰鬥獎勵/);
      assert.match(inventoryText,/真人大小聖誕老人玩偶/);
    }
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("階段H Chrome B聯賽與大阪：1440/768/375真實地圖點擊、回應遺失重試、獎品耐久及重啟",{timeout:180000},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-b-osaka-"));
  const dataDir=join(workspace,"sqlite");
  let web=null,chrome=null;
  const state=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
  const savedReceipt=(table)=>{
    assert.ok(["b_league_battles","osaka_battles"].includes(table));
    const db=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{return db.prepare("SELECT request_id,result_json FROM "+table+" ORDER BY id").all().map(r=>({requestId:r.request_id,result:JSON.parse(r.result_json)}));}
    finally{db.close();}
  };
  const enter=async(cell,panel,pane)=>{
    const selector='#town-map button[aria-label^='+JSON.stringify(cell+"：")+']';
    for(let attempt=0;attempt<3;attempt++){
      await click(chrome,selector);
      const current=await evaluate(chrome,"({focus:document.activeElement?.id,pane:document.querySelector('#facility-pane-"+pane+"')?.hidden===false})");
      if(current.focus===panel&&current.pane)return;
    }
    assert.fail("真實地圖點擊未開啟 "+cell+" "+panel);
  };
  try{
    web=await startWeb(dataDir);
    // Test-only persisted clock, anchored before any character exists.
    const db0=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{
      const parts=new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Taipei",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date());
      const get=type=>Number(parts.find(x=>x.type===type)?.value??0);
      const offset=(12*3600000-((get("hour")*60+get("minute"))*60+get("second"))*1000+86400000)%86400000;
      db0.prepare("UPDATE solo_clock SET offset_ms=? WHERE id=1").run(offset);
    }finally{db0.close();}
    chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,CREATE_FORM_READY_EXPRESSION+"&&document.querySelector('#create-submit')?.getBoundingClientRect().height>0","建角入口");
    await evaluate(chrome,"window.confirm=()=>true");
    await fill(chrome,'#create-form [name="name"]',"Chrome聯合戰鬥");
    await click(chrome,"#create-submit");
    await until(chrome,"document.querySelector('#game')?.hidden===false","建角完成");
    await click(chrome,"#facility-tab-shops");
    assert.equal(await evaluate(chrome,"Array.from(document.querySelectorAll('#b-league-ranks button')).every(b=>b.disabled)"),true);
    await click(chrome,"#facility-tab-games");
    assert.equal(await evaluate(chrome,"Array.from(document.querySelectorAll('#osaka-modes button')).every(b=>b.disabled)"),true);
    // Only fixture preparation uses HTTP/SQLite. All battle actions below use CDP mouse clicks.
    const placed=await evaluate(chrome,`(async()=>{
      const result=[];
      for(const [column,symbol] of [[0,"Ｂリーグ"],[1,"おばちゃん"],[2,"おばちゃん強"]]){
        result.push((await fetch("/api/map/tile",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({row:0,column,symbol})})).status);
      }
      return result;
    })()`);
    assert.deepEqual(placed,[200,200,200]);
    const before=await state();
    assert.equal(before.osaka.catalogReady,true);
    assert.equal(before.osaka.npcSource,"reconstructed");
    const db=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{
      const actor=db.prepare("SELECT user_id,stats_json FROM characters").get();
      const stats=Object.fromEntries(Object.keys(JSON.parse(actor.stats_json)).map(k=>[k,5000]));
      db.prepare("UPDATE characters SET stats_json=?,body_energy=1000,brain_energy=1000,recovered_at=?,money=1000000 WHERE user_id=?").run(JSON.stringify(stats),before.gameTimeMs,actor.user_id);
      const insert=db.prepare("INSERT INTO equipment_items(user_id,sku,type,name,power,accuracy,uses,status,created_at) VALUES(?,?,?,?,1000,101,10,'equipped',?)");
      insert.run(actor.user_id,"chrome-arena-weapon","武器","Chrome武器",before.gameTimeMs);
      insert.run(actor.user_id,"chrome-arena-magic","魔法","Chrome魔法",before.gameTimeMs);
    }finally{db.close();}
    await chrome.send("Page.reload");
    await until(chrome,"document.querySelector('#game')?.hidden===false||Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)","重載測試居民");
    if(await evaluate(chrome,"Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)"))await click(chrome,"#solo-continue");
    await until(chrome,"document.querySelector('#game')?.hidden===false","主畫面");
    await evaluate(chrome,"window.confirm=()=>true");
    await enter("A1","b-league-panel","shops");
    await until(chrome,"document.querySelectorAll('#b-league-ranks button:not(:disabled)').length===5","B五級可操作");
    // Inject only a lost response AFTER the real server commits; keep the same UI request ID for retry.
    await evaluate(chrome,`(()=>{const real=window.fetch.bind(window);window.phaseHLost=false;window.fetch=async(input,init)=>{
      const res=await real(input,init);
      if(String(input)==="/api/b-league/play"&&!window.phaseHLost&&res.ok){window.phaseHLost=true;throw Error("H測試：已提交但回應遺失");}
      return res;
    };return true;})()`);
    await click(chrome,"#b-league-ranks button:last-child");
    await until(chrome,"window.phaseHLost===true && document.querySelector('#b-league-ranks button:last-child')?.disabled===false","真實交易已提交但回應遺失，原按鈕可重試");
    const first=savedReceipt("b_league_battles");assert.equal(first.length,1);
    assert.equal(first[0].result.outcome,"win");
    assert.equal(first[0].result.rounds.length,1);
    const afterCommit=await state();
    await click(chrome,"#b-league-ranks button:last-child");
    await until(chrome,"document.querySelector('#b-league-result h4')?.textContent?.includes('勝利')","同請求重試顯示勝利");
    assert.deepEqual(savedReceipt("b_league_battles"),first);
    const afterRetry=await state();
    assert.equal(afterRetry.character.money,afterCommit.character.money);
    assert.equal(afterRetry.character.kpoint,afterCommit.character.kpoint);
    assert.equal(afterRetry.equipmentItems.reduce((s,x)=>s+x.uses,0),19);
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#b-league-result ol li').length"),1);
    // Actual weak Osaka click on tablet, actual strong click on mobile after the shared cooldown.
    await viewport(chrome,768,1024);
    await enter("A2","osaka-panel","games");
    assert.match(await evaluate(chrome,"document.querySelector('#osaka-status').textContent"),/Web 重建版 NPC（非原版/);
    await loseBattleResponse(chrome,"osaka/play");
    await click(chrome,'#osaka-modes button[data-osaka-mode="week"]');
    await until(chrome,"window.hRetry.lost&&!document.querySelector('#osaka-modes button[data-osaka-mode=week]').disabled","弱大阪已提交但回應遺失");
    const weakCommitted=await browserBattleState(chrome,"osaka");
    assert.equal(weakCommitted.history.length,1);
    await click(chrome,'#osaka-modes button[data-osaka-mode="week"]');
    await until(chrome,"document.querySelector('#osaka-result h4')?.textContent?.includes('弱｜')","弱大阪戰報");
    await verifyBattleRetry(chrome);
    assert.deepEqual(await browserBattleState(chrome,"osaka"),weakCommitted);
    const weak=savedReceipt("osaka_battles");assert.equal(weak.length,1);
    assert.equal(weak[0].result.outcome,"win");
    assert.equal(weak[0].result.reward.granted,true);
    assert.equal(weak[0].result.npcSource,"reconstructed");
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#osaka-result ol li').length"),weak[0].result.rounds.length);
    await viewport(chrome,375,812);
    await enter("A3","osaka-panel","games");
    await until(chrome,"document.querySelector('#osaka-modes button[data-osaka-mode=strong]')?.disabled===false","共用5秒冷卻自然結束");
    await click(chrome,'#osaka-modes button[data-osaka-mode="strong"]');
    await until(chrome,"document.querySelector('#osaka-result h4')?.textContent?.includes('強｜')","手機強大阪戰報");
    const battles=savedReceipt("osaka_battles");assert.equal(battles.length,2);
    assert.equal(battles[1].result.outcome,"win");assert.equal(battles[1].result.reward.granted,true);
    // Same resident, same actual save: from B to Osaka to C and the existing #38 event.
    await click(chrome,"#home-c-league");
    await click(chrome,"#c-league-open");
    await until(chrome,"document.querySelector('#c-league-result')?.textContent?.includes('已進入第 1 季')","跨玩法進入C聯賽");
    if(!await evaluate(chrome,"document.querySelector('#c-league-training').open"))await click(chrome,"#c-league-training summary");
    await fill(chrome,"#c-league-name","聯合測試培育");
    await click(chrome,"#c-league-train");
    await until(chrome,"document.querySelector('#c-league-result')?.textContent?.includes('培育已儲存')","跨玩法培育");
    await click(chrome,"#c-league-play");
    await until(chrome,"document.querySelector('#c-league-history summary')?.textContent?.includes('模仿者')","跨玩法C戰報");
    const crossC=await browserBattleState(chrome,"cLeague");assert.equal(crossC.history.length,1);
    assert.deepEqual(savedReceipt("b_league_battles"),first);
    assert.deepEqual(savedReceipt("osaka_battles"),battles);
    const eventBefore=await state();
    const eventDb=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{
      const actor=eventDb.prepare("SELECT user_id,last_event_day FROM characters").get();
      const previousDay=actor.last_event_day;
      eventDb.prepare("UPDATE characters SET last_event_day='2000-01-01' WHERE user_id=?").run(actor.user_id);
      const rolls=[0,(38-.5)/44,0,.55];
      const event=settleDailyIllnessEvent(eventDb,actor.user_id,previousDay,eventBefore.gameTimeMs,()=>rolls.shift());
      assert.equal(event.originalId,38);
      const again=settleDailyIllnessEvent(eventDb,actor.user_id,previousDay,eventBefore.gameTimeMs,()=>{throw Error("同日不應重抽")});
      assert.equal(again.checked,false);
    }finally{eventDb.close();}
    await chrome.send("Page.reload");
    await until(chrome,"document.querySelector('#game')?.hidden===false||Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)","事件重載");
    if(await evaluate(chrome,"Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)"))await click(chrome,"#solo-continue");
    await until(chrome,"!document.querySelector('#event-popup').hidden&&document.querySelector('#event-popup-body').textContent.includes('聖誕老人戰鬥')","同角色戰鬥後事件通知");
    await click(chrome,"#event-popup-close");
    await click(chrome,"#profile-tab-inventory");
    assert.match(await evaluate(chrome,"document.querySelector('#legacy-inventory-list').textContent"),/Web 聖誕老人戰鬥獎勵/);
    const beforeRestart=await state();
    const eventHistory=beforeRestart.healthEvents.filter(x=>x.originalId===38);
    assert.equal(eventHistory.length,1);
    assert.deepEqual(beforeRestart.cLeague.history,crossC.history);
    const award=battles[1].result.reward;
    assert.ok(beforeRestart.legacyItemActions.some(x=>x.sourceLine===award.sourceLine&&x.remaining>0));
    await click(chrome,"#profile-tab-inventory");
    assert.ok(await evaluate(chrome,"Boolean(document.querySelector('#legacy-inventory-list .inventory-item[data-source-line="+JSON.stringify(String(award.sourceLine))+"]'))"));
    // Real server process restart plus browser navigation, not just state JSON reload.
    await web.stop();web=await startWeb(dataDir);
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,"document.querySelector('#game')?.hidden===false||Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)","重啟保留角色");
    if(await evaluate(chrome,"Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)"))await click(chrome,"#solo-continue");
    await until(chrome,"document.querySelector('#game')?.hidden===false","重啟主畫面");
    const restored=await state();
    assert.equal(restored.character.money,beforeRestart.character.money);
    assert.equal(restored.character.kpoint,beforeRestart.character.kpoint);
    assert.deepEqual(savedReceipt("b_league_battles"),first);
    assert.deepEqual(savedReceipt("osaka_battles"),battles);
    assert.deepEqual(restored.equipmentItems,beforeRestart.equipmentItems);
    assert.deepEqual(restored.cLeague.history,crossC.history);
    assert.deepEqual(restored.healthEvents.filter(x=>x.originalId===38),eventHistory);
    assert.deepEqual(restored.legacyItemActions,beforeRestart.legacyItemActions);
    assert.equal(restored.legacyItemActions.find(x=>x.sourceLine===award.sourceLine).remaining,beforeRestart.legacyItemActions.find(x=>x.sourceLine===award.sourceLine).remaining);
    for(const width of [1440,768,375]){
      await viewport(chrome,width,width===375?812:width===768?1024:900);
      await enter("A1","b-league-panel","shops");
      assert.match(await evaluate(chrome,"document.querySelector('#b-league-result h4').textContent"),/勝利/);
      await click(chrome,"#b-league-result details:has(ol) > summary");
      await until(chrome,"!document.querySelector('#b-league-result details:has(ol)').open","B戰報收合 "+width);
      await click(chrome,"#b-league-result details:has(ol) > summary");
      await until(chrome,"document.querySelector('#b-league-result details:has(ol)').open","B戰報展開 "+width);
      assert.equal(await evaluate(chrome,"document.querySelectorAll('#b-league-result ol li').length"),1);
      await enter("A3","osaka-panel","games");
      assert.match(await evaluate(chrome,"document.querySelector('#osaka-result h4').textContent"),/強｜.*勝利/);
      await click(chrome,"#osaka-result details > summary");
      await until(chrome,"!document.querySelector('#osaka-result details').open","大阪戰報收合 "+width);
      await click(chrome,"#osaka-result details > summary");
      await until(chrome,"document.querySelector('#osaka-result details').open","大阪戰報展開 "+width);
      assert.equal(await evaluate(chrome,"document.querySelectorAll('#osaka-result ol li').length"),battles[1].result.rounds.length);
    }
    console.log("H_BROWSER "+JSON.stringify({widths:[1440,768,375],arenaReceipts:first.length,osakaReceipts:battles.length,retry:true,restart:true,npc:battles[1].result.npcSource,cLeagueReceipts:crossC.history.length,event38:eventHistory.length,osakaRetry:true}));
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("Chrome 街區編輯：1440/768/375 工具列緊鄰地圖、連續儲存不跳頁、戰鬥獨立入口與重啟", {timeout:90000},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-map-edit-"));
  const dataDir=join(workspace,"sqlite");let web=null,chrome=null;
  try{
    web=await startWeb(dataDir);chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,CREATE_FORM_READY_EXPRESSION+"&&document.querySelector('#create-submit')?.getBoundingClientRect().height>0","建角入口");
    await evaluate(chrome,"window.confirm=()=>true");await fill(chrome,'#create-form [name="name"]',"街區動線驗收");await click(chrome,"#create-submit");
    await until(chrome,"document.querySelector('#game')?.hidden===false","主畫面");
    assert.equal(await evaluate(chrome,"document.querySelector('#facility-pane-battle').hidden"),true);
    assert.equal(await evaluate(chrome,"document.querySelector('#map-editor').nextElementSibling.classList.contains('map-scroll')"),true);
    assert.equal(await evaluate(chrome,"document.querySelector('#map-palette').disabled"),true);
    await click(chrome,"#map-edit-toggle");
    await until(chrome,"document.querySelector('#map-editor').classList.contains('is-editing')&&!document.querySelector('#map-palette').disabled&&document.querySelector('#town-edit-options').open","編輯模式已啟用且展開工具");
    await evaluate(chrome,`(()=>{const real=window.fetch.bind(window),scroll=Element.prototype.scrollIntoView;
      window.mapEditTrace={requests:[],feedbackScrolls:0};
      Element.prototype.scrollIntoView=function(...args){if(this.matches(".operation-feedback,#map-edit-feedback"))window.mapEditTrace.feedbackScrolls++;return scroll.apply(this,args);};
      window.fetch=async(input,init)=>{
        if(String(input)==="/api/map/tile"){
          const payload=JSON.parse(init.body),cell=document.querySelectorAll("#town-map .map-cell")[payload.row*16+payload.column];
          window.mapEditTrace.requests.push({payload,top:cell.getBoundingClientRect().top,left:document.querySelector("#map-workspace .map-scroll").scrollLeft});
        }
        return real(input,init);
      };return true;})()`);
    const edits=[{width:1440,height:900,cell:"A1",row:0,column:0,symbol:"道横"},
      {width:768,height:1024,cell:"F8",row:5,column:7,symbol:"道縦"},
      {width:375,height:812,cell:"L16",row:11,column:15,symbol:"道１"},
      {width:375,height:812,cell:"L15",row:11,column:14,symbol:"道１"}];
    for(const edit of edits){
      await viewport(chrome,edit.width,edit.height);
      // 真實 select 的值及 change 事件；格子本身以 CDP 實體滑鼠點擊。
      const selected=await evaluate(chrome,`(()=>{const p=document.querySelector("#map-palette");p.value=${JSON.stringify(edit.symbol)};p.dispatchEvent(new Event("change",{bubbles:true}));return p.value;})()`);
      assert.equal(selected,edit.symbol);
      const selector='#town-map button[aria-label^='+JSON.stringify(edit.cell+"：")+']';
      await evaluate(chrome,`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({behavior:"instant",block:"center",inline:"nearest"});true`);
      await pause(250);
      const visible=await evaluate(chrome,`(()=>{const e=document.querySelector("#map-editor"),r=e.getBoundingClientRect(),p=document.querySelector("#map-palette").getBoundingClientRect(),c=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(),head=document.querySelector("#compact-status");return {top:r.top,bottom:r.bottom,paletteTop:p.top,paletteBottom:p.bottom,viewport:innerHeight,cellTop:c.top,headBottom:head.hidden?0:head.getBoundingClientRect().bottom,sticky:getComputedStyle(e).position};})()`);
      assert.equal(visible.sticky,"sticky");
      assert.ok(visible.paletteTop>=visible.headBottom-2&&visible.paletteBottom<=visible.viewport&&visible.bottom<=visible.cellTop+3,"工具列與所編輯格子應同時可見："+JSON.stringify(visible));
      await click(chrome,selector);
      await until(chrome,`document.querySelector("#map-edit-feedback").textContent.includes(${JSON.stringify(edit.cell+"：")})&&document.querySelector("#map-edit-feedback").textContent.includes("已儲存")&&document.querySelector("#town-map").getAttribute("aria-busy")==="false"`,"實際格子儲存 "+edit.cell);
      const observed=await evaluate(chrome,`(async()=>{const s=await(await fetch("/api/state")).json(),cell=document.querySelectorAll("#town-map .map-cell")[${edit.row*16+edit.column}],trace=window.mapEditTrace.requests.at(-1);return {raw:s.map.cells[${edit.row*16+edit.column}].raw,top:cell.getBoundingClientRect().top,left:document.querySelector("#map-workspace .map-scroll").scrollLeft,trace,selected:document.querySelector("#map-palette").value,feedbackScrolls:window.mapEditTrace.feedbackScrolls};})()`);
      assert.equal(observed.raw,edit.symbol);
      assert.equal(observed.selected,edit.symbol);
      assert.deepEqual(observed.trace.payload,{row:edit.row,column:edit.column,symbol:edit.symbol});
      assert.ok(Math.abs(observed.top-observed.trace.top)<=8,"儲存後格子不得跳離原視窗："+JSON.stringify(observed));
      assert.ok(Math.abs(observed.left-observed.trace.left)<=2,"水平地圖位置應保留");
      assert.equal(observed.feedbackScrolls,0);
    }
    const trace=await evaluate(chrome,"window.mapEditTrace");assert.equal(trace.requests.length,edits.length);
    await click(chrome,"#town-edit-options>summary");
    assert.equal(await evaluate(chrome,"document.querySelector('#town-edit-options').open"),false);
    assert.ok(await evaluate(chrome,"document.querySelector('#map-edit-feedback').checkVisibility()&&document.querySelector('#map-edit-feedback').textContent.includes('已儲存')"));
    await click(chrome,"#map-edit-toggle");
    assert.equal(await evaluate(chrome,"document.querySelector('#map-palette').disabled"),true);
    assert.equal(await evaluate(chrome,"document.querySelector('#map-editor').classList.contains('is-editing')"),false);
    await click(chrome,"#home-street-fight");
    assert.equal(await evaluate(chrome,"document.querySelector('#facility-pane-battle').hidden"),false);
    assert.match(await evaluate(chrome,"document.querySelector('#street-fight-status').textContent"),/單機沒有/);
    await click(chrome,"#home-c-league");
    assert.equal(await evaluate(chrome,"document.activeElement.id"),"c-league-panel");
    await click(chrome,"#facility-tab-jobs");
    assert.equal(await evaluate(chrome,"document.querySelector('#facility-pane-battle').hidden"),true);
    await web.stop();web=await startWeb(dataDir);
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,"document.querySelector('#game')?.hidden===false||Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)","重啟街區");
    if(await evaluate(chrome,"Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)"))await click(chrome,"#solo-continue");
    await until(chrome,"document.querySelector('#game')?.hidden===false","重啟主畫面");
    const saved=await evaluate(chrome,`(async()=>{const s=await(await fetch("/api/state")).json();return ${JSON.stringify(edits.map(e=>e.row*16+e.column))}.map(i=>s.map.cells[i].raw);})()`);
    assert.deepEqual(saved,edits.map(e=>e.symbol));
    assert.equal(await evaluate(chrome,"document.querySelector('#facility-pane-battle').hidden"),true);
    console.log("UI_MAP_EDIT "+JSON.stringify({widths:[1440,768,375],saved:edits.length,feedbackScrolls:trace.feedbackScrolls,restart:true,battleTab:true}));
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("Chrome：三棟訓練共用付款列、各自保存選擇、信用扣款及失效不轉現金",{timeout:90000},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-training-pay-"));
  const dataDir=join(workspace,"sqlite");let web=null,chrome=null;
  try{
    web=await startWeb(dataDir);chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});await until(chrome,CREATE_FORM_READY_EXPRESSION+"&&document.querySelector('#create-submit')?.getBoundingClientRect().height>0","建角");
    await evaluate(chrome,"window.confirm=()=>true");await fill(chrome,'#create-form [name="name"]',"訓練付款驗收");await click(chrome,"#create-submit");
    await until(chrome,"document.querySelector('#game')?.hidden===false","主畫面");
    const state=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    const initial=await state();
    const purchased=Math.floor(initial.gameTimeMs/1000)-60;
    const raw=Array(33).fill("");raw[0]="日用品";raw[1]="クレジットカード";raw[9]="クレジット";raw[21]="3";raw[22]="日";raw[30]=String(purchased);
    const db=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{
      const owner=db.prepare("SELECT user_id FROM characters").get().user_id;
      db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .run(owner,"000001",1,"日用品","クレジットカード","クレジット",3,"日",purchased,0,JSON.stringify(raw));
      db.prepare("UPDATE characters SET money=1000,bank=99000 WHERE user_id=?").run(owner);
    }finally{db.close();}
    await click(chrome,"#refresh");await click(chrome,"#facility-tab-training");
    const select=async(type,value)=>{
      const actual=await evaluate(chrome,`(()=>{const e=document.querySelector("#"+${JSON.stringify(type)}+"-payment");e.value=${JSON.stringify(value)};e.dispatchEvent(new Event("change",{bubbles:true}));return e.value;})()`);
      assert.equal(actual,value);
    };
    const values=()=>evaluate(chrome,"['school','gym','classroom'].map(t=>document.querySelector('#'+t+'-payment').value)");
    assert.deepEqual(await values(),["cash","cash","cash"]);
    for(const type of ["school","gym","classroom"]){
      assert.equal(await evaluate(chrome,`document.querySelectorAll("#"+${JSON.stringify(type)}+"-panel .training-payment select").length`),1);
      assert.equal(await evaluate(chrome,`document.querySelectorAll("#"+${JSON.stringify(type)}+"-lessons select").length`),0);
      assert.match(await evaluate(chrome,`document.querySelector("#"+${JSON.stringify(type)}+"-payment-balance").textContent`),/現金.*普通存款/);
      assert.equal(await evaluate(chrome,`[...document.querySelector("#"+${JSON.stringify(type)}+"-payment").options].find(o=>o.value==="credit:1").textContent`),"信用卡（普通存款扣款）");
    }
    assert.equal(await evaluate(chrome,"document.querySelector('#school-lessons button').disabled"),true);
    await select("school","credit:1");
    assert.deepEqual(await values(),["credit:1","cash","cash"]);
    assert.equal(await evaluate(chrome,"document.querySelector('#school-lessons button').disabled"),false);
    assert.equal(await evaluate(chrome,"document.querySelector('#classroom-lessons button').disabled"),true);
    await select("gym","credit:1");await select("classroom","credit:1");
    await chrome.send("Page.reload");await until(chrome,"document.querySelector('#game')?.hidden===false||Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)","重新整理");
    if(await evaluate(chrome,"Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)"))await click(chrome,"#solo-continue");
    await until(chrome,"document.querySelector('#game')?.hidden===false","重新整理主畫面");
    assert.deepEqual(await values(),["credit:1","credit:1","credit:1"]);
    await click(chrome,"#facility-tab-training");
    for(const [type,index,key,width] of [["school",1,"school-2",1440],["gym",2,"gym-3",768],["classroom",1,"classroom-2",375]]){
      await viewport(chrome,width,width===375?812:900);
      if(type==="classroom"){
        // 原版一般頭腦上限 23，學校耗 16 後需先自然恢復再上教室。
        const advanced=await evaluate(chrome,"(async()=>{const r=await fetch('/api/solo/time/advance',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({preset:'5m'})});return r.status})()");
        assert.equal(advanced,200);
        await click(chrome,"#profile-tab-status");await click(chrome,"#refresh");await click(chrome,"#facility-tab-training");
        await until(chrome,"!document.querySelector('#classroom-lessons .training-tile:nth-child(1) button').disabled","教室能量恢復");
      }
      const before=await state(),lesson=before.trainingLessons.find(x=>x.key===key);
      await click(chrome,`#${type}-lessons .training-tile:nth-child(${index}) button`);
      await until(chrome,"document.querySelector('#result-dialog')?.open&&document.querySelector('#result-dialog-message').textContent.includes('普通銀行存款扣除')",type+"信用付款");
      const after=await state();
      assert.equal(after.character.money,before.character.money);
      assert.equal(after.character.bank,before.character.bank-lesson.price);
      assert.deepEqual(await values(),["credit:1","credit:1","credit:1"]);
    }
    const expired=new DatabaseSync(join(dataDir,"solo.sqlite"));
    try{
      const old=purchased-4*86400;raw[30]=String(old);
      expired.prepare("UPDATE legacy_inventory_items SET purchased_at=?,raw_fields_json=? WHERE source_line=1").run(old,JSON.stringify(raw));
    }finally{expired.close();}
    await click(chrome,"#profile-tab-status");await click(chrome,"#refresh");
    await until(chrome,"document.querySelector('#gym-payment').value==='unavailable'","失效付款方式更新");
    assert.deepEqual(await values(),["unavailable","unavailable","unavailable"]);
    await click(chrome,"#facility-tab-training");
    assert.match(await evaluate(chrome,"document.querySelector('#gym-payment-note').textContent"),/失效/);
    await select("gym","cash");
    assert.deepEqual(await values(),["unavailable","cash","unavailable"]);
    console.log("UI_TRAINING_PAYMENT "+JSON.stringify({widths:[1440,768,375],buildings:3,shared:true,reload:true,expiredBlocked:true}));
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("Chrome AP-05：地圖溫泉、八種浴池、入浴重載及跨視埠出浴",{timeout:90000},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-onsen-"));
  let web=null,chrome=null;
  try{
    web=await startWeb(join(workspace,"sqlite"));chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});await until(chrome,CREATE_FORM_READY_EXPRESSION+"&&document.querySelector('#create-submit')?.getBoundingClientRect().height>0","建角");
    await evaluate(chrome,"window.confirm=()=>true");await fill(chrome,'#create-form [name="name"]',"溫泉畫面驗收");await click(chrome,"#create-submit");
    await until(chrome,"document.querySelector('#game')?.hidden===false","主畫面");
    await click(chrome,"#solo-starter-create");
    await until(chrome,"document.querySelector('#solo-starter-town')?.hidden===true","試玩街區完成");
    await click(chrome,'#town-map button[aria-label^="B5："]');
    await until(chrome,"!document.querySelector('#facility-pane-onsen').hidden","溫泉設施");
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#onsen-options button').length"),8);
    const before=await evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    await click(chrome,'#onsen-options button[data-bath-key="futuu"]');
    await until(chrome,"!document.querySelector('#onsen-active-screen').hidden&&document.querySelector('#game').hidden","獨立入浴");
    assert.match(await evaluate(chrome,"document.querySelector('#onsen-active-title').textContent"),/普通浴池/);
    assert.match(await evaluate(chrome,"document.querySelector('#onsen-active-receipt').textContent"),/500 元/);
    await until(chrome,"document.querySelector('#onsen-background').complete&&document.querySelector('#onsen-background').naturalWidth>0","原版場景載入");
    const bath=await evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    assert.equal(bath.character.money,before.character.money-500);
    await viewport(chrome,768,900);await viewport(chrome,375,812);
    await chrome.send("Page.reload");
    await until(chrome,"document.querySelector('#onsen-active-screen')?.hidden===false||Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)","重載");
    if(await evaluate(chrome,"Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)"))await click(chrome,"#solo-continue");
    await until(chrome,"document.querySelector('#onsen-active-screen')?.hidden===false","重載續浴");
    const reload=await evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    assert.equal(reload.onsen.active.id,bath.onsen.active.id);
    assert.equal(reload.character.money,bath.character.money);
    await click(chrome,'#onsen-time-advance button[data-onsen-advance="5m"]');
    await until(chrome,"document.querySelector('#onsen-body-countdown').textContent==='0 分 0 秒'&&document.querySelector('#onsen-brain-countdown').textContent==='0 分 0 秒'&&!document.querySelector('#onsen-leave').disabled","單機快轉完成且可出浴");
    await click(chrome,"#onsen-leave");
    await until(chrome,"!document.querySelector('#game').hidden&&document.querySelector('#onsen-active-screen').hidden","出浴返回");
    const after=await evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    assert.equal(after.onsen.active,null);assert.equal(after.character.money,bath.character.money);
    assert.equal(after.character.bodyEnergy,21);assert.equal(after.character.brainEnergy,23);
    console.log("UI_ONSEN "+JSON.stringify({widths:[1440,768,375],options:8,reload:true,exit:true}));
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("GM-02 Chrome actual map entry, wager, original timed rounds, mobile result and rankings",{
  timeout:180000
},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-horse-chrome-"));
  let web=null,chrome=null;
  try{
    web=await startWeb(join(workspace,"sqlite"));
    // Controlled clock only, no injected cash or race outcome.
    const clock=new DatabaseSync(join(workspace,"sqlite","solo.sqlite"));
    try{
      const parts=new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Taipei",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date());
      const get=k=>Number(parts.find(p=>p.type===k).value);
      clock.prepare("UPDATE solo_clock SET offset_ms=? WHERE id=1").run((43200000-(get("hour")*3600+get("minute")*60+get("second"))*1000+86400000)%86400000);
    }finally{clock.close();}
    chrome=await openChrome(join(workspace,"chrome-profile"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,CREATE_FORM_READY_EXPRESSION,"建角表單");
    await fill(chrome,'#create-form [name="name"]',"競馬瀏覽器居民");await click(chrome,"#create-submit");
    await until(chrome,"!document.querySelector('#game')?.hidden","建角完成");
    const before=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return s.character.money})()");
    await click(chrome,"#map-edit-toggle");
    await evaluate(chrome,"(()=>{const p=document.querySelector('#map-palette');p.value='競馬';p.dispatchEvent(new Event('change',{bubbles:true}));return p.value})()");
    await click(chrome,'#town-map button[aria-label^="A1："]');
    await until(chrome,"document.querySelector('#town-map button[aria-label^=\"A1：賽馬場\"]')!==null","單機實際配置競馬");
    await click(chrome,"#map-edit-toggle");
    await click(chrome,'#town-map button[aria-label^="A1：賽馬場"]');
    await until(chrome,"document.querySelectorAll('#horse-race-card input').length===6&&!document.querySelector('#horse-race-bets').hidden","地圖開啟六馬名單");
    await fill(chrome,'#horse-race-card input[name="horse-0"]',"1");
    await click(chrome,"#horse-race-start");
    await until(chrome,"!document.querySelector('#horse-race-active-screen').hidden","真實競馬進行畫面");
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#horse-race-tracks progress').length"),6);
    await viewport(chrome,375,800);
    await until(chrome,"parseInt(document.querySelector('#horse-race-active-status').textContent.match(/第 (\\d+)/)?.[1]||0)>=1","原版三秒自動推進");
    let completed=false;
    for(let i=0;i<160;i++){
      if(await evaluate(chrome,"document.querySelector('#horse-race-result').textContent.includes('第一名')&&!document.querySelector('#game').hidden")){completed=true;break;}
      await pause(500);
    }
    assert.equal(completed,true,"原版自動賽程未完成");
    const result=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return {money:s.character.money,race:s.horseRace.latest,rank:s.horseRace.rankings}})()");
    assert.equal(result.race.status,"completed");assert.equal(result.race.cost,500);
    assert.equal(result.money,before-500+result.race.payout);
    assert.equal(result.rank[0].spent,500);
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#horse-race-ranking tbody tr').length"),1);
    assert.equal(await evaluate(chrome,"document.querySelector('#facility-pane-games').hidden"),false);
    await viewport(chrome,375,800);
  }finally{if(chrome)await chrome.stop();if(web)await web.stop();rmSync(workspace,{recursive:true,force:true});}
});

test("BK-05 Chrome actual stock map, buy/sell, clear, town returns and read-only refresh",{timeout:90000},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-stock-chrome-"));
  let web=null,chrome=null;
  try{
    const dataDir=join(workspace,"sqlite");
    web=await startWeb(dataDir);chrome=await openChrome(join(workspace,"chrome"));
    const dbPath=join(dataDir,"solo.sqlite");
    const withDb=fn=>{const d=new DatabaseSync(dbPath);try{d.exec("PRAGMA busy_timeout=5000");return fn(d);}finally{d.close();}};
    const returns=()=>withDb(d=>d.prepare("SELECT COUNT(*) n FROM stock_receipts WHERE args_json=?").get('["town-return"]').n);
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
    // Capture the actual registered 30-second callback, leaving real interval intact.
    // Invoke it under controlled test timing rather than waiting through a full interval.
    await chrome.send("Page.addScriptToEvaluateOnNewDocument",{source:`(()=>{const original=window.setInterval;window.setInterval=function(fn,ms,...args){if(ms===30000)window.stockPollTest=fn;return original.call(this,fn,ms,...args);};})()`});
    await chrome.send("Page.navigate",{url:web.url});await until(chrome,CREATE_FORM_READY_EXPRESSION,"建角");
    await fill(chrome,'#create-form [name="name"]',"股票瀏覽器居民");await click(chrome,"#create-submit");
    await until(chrome,"!document.querySelector('#game')?.hidden","建角完成");
    assert.equal(returns(),1);
    withDb(d=>d.exec("UPDATE characters SET money=1000000,bank=1000000"));
    await click(chrome,"#refresh");await until(chrome,"document.querySelector('#money').textContent.includes('1,000,000')","受控資金");
    assert.equal(returns(),1);
    await click(chrome,"#map-edit-toggle");
    await evaluate(chrome,"(()=>{const p=document.querySelector('#map-palette');p.value='株';p.dispatchEvent(new Event('change',{bubbles:true}));return p.value})()");
    await click(chrome,'#town-map button[aria-label^="A1："]');
    await until(chrome,"document.querySelector('#town-map button[aria-label^=\"A1：股票交易所\"]')!==null","實際配置股票設施");
    await click(chrome,"#map-edit-toggle");await click(chrome,'#town-map button[aria-label^="A1：股票交易所"]');
    await until(chrome,"!document.querySelector('#stock-controls').hidden&&!document.querySelector('#stock-buy').disabled","地圖開啟股票交易");
    assert.equal(returns(),1);
    const state=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    const before=await state();const price=before.stock.market.prices[0];
    await fill(chrome,"#stock-quantity","2");await click(chrome,"#stock-buy");
    await until(chrome,"document.querySelector('#stock-notice').textContent.includes('交易完成')&&!document.querySelector('#stock-buy').disabled","買入完成");
    let after=await state();assert.equal(after.character.money,before.character.money-price*2);assert.equal(after.character.bank,before.character.bank);
    assert.equal(after.stock.holdings[0].shares,2);
    await viewport(chrome,375,812);
    await fill(chrome,"#stock-quantity","1");await click(chrome,"#stock-sell");
    await until(chrome,"document.querySelector('#stock-holdings tr:first-child td:nth-child(3)').textContent==='1'&&!document.querySelector('#stock-sell').disabled","賣出完成");
    after=await state();assert.equal(after.character.money,before.character.money-price);
    await evaluate(chrome,"window.confirm=()=>true");await click(chrome,"#stock-clear");
    await until(chrome,"document.querySelector('#stock-notice').textContent.includes('已清算')&&!document.querySelector('#stock-clear').disabled","清算完成");
    after=await state();assert.equal(after.character.money,before.character.money);assert.equal(after.stock.history.length,1);assert.equal(returns(),1);
    await click(chrome,"#town-return");await until(chrome,"!document.querySelector('#town-return').disabled&&document.querySelector('#stock-controls').hidden","主動返回");
    assert.equal(returns(),2);
    await click(chrome,"#logout");await until(chrome,"!document.querySelector('#solo-lobby').hidden","單機首頁");
    await click(chrome,"#solo-continue");await until(chrome,"!document.querySelector('#game').hidden","繼續遊戲");
    assert.equal(returns(),3);
    await click(chrome,"#refresh");await pause(250);assert.equal(returns(),3);
    assert.equal(await evaluate(chrome,"typeof window.stockPollTest"),"function");
    await evaluate(chrome,"(async()=>{await window.stockPollTest();await window.stockPollTest();return true})()");
    assert.equal(returns(),3);
    // A normal bank action uses the real UI/HTTP and original default return semantics.
    await click(chrome,"#facility-tab-bank");
    const beforeDeposit=await state();
    await fill(chrome,'#bank-form [name="amount"]',"100");await click(chrome,'#bank-form button[value="deposit"]');
    await until(chrome,"document.querySelector('#result-dialog-message')?.textContent?.includes('存款完成')","銀行完成並返回");
    const deposited=await state();assert.equal(deposited.character.money,beforeDeposit.character.money-100);
    assert.equal(deposited.character.bank,beforeDeposit.character.bank+100);
    assert.equal(returns(),4);
    console.log("UI_STOCK "+JSON.stringify({widths:[1440,375],buy:true,sell:true,clear:true,townReturns:returns(),bankReturn:true,pollReadOnly:true,controlledPollCallback:true}));
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("Chrome M1：自販機真實地圖入口、原價結帳、獨立收據及移除建築",{
  timeout:90000
},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-vending-view-"));
  let web=null,chrome=null;
  try{
    web=await startWeb(join(workspace,"sqlite"));
    chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,CREATE_FORM_READY_EXPRESSION,"自販機測試建角");
    await evaluate(chrome,"window.confirm=()=>true");
    await fill(chrome,'#create-form [name="name"]',"自販模組驗收");await click(chrome,"#create-submit");
    await until(chrome,"!document.querySelector('#game')?.hidden&&Boolean(document.querySelector('#character-name')?.textContent)","建角完成");
    const get=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    const tile=(symbol)=>evaluate(chrome,"(async()=>{const r=await fetch('/api/map/tile',{method:'POST',headers:{'Content-Type':'application/json'},body:"+JSON.stringify(JSON.stringify({row:0,column:0,symbol}))+"});return {status:r.status,body:await r.json()}})()");
    const initial=await get();
    assert.equal(initial.vendingAvailable,false);
    assert.match(await evaluate(chrome,"document.querySelector('#vending-status').textContent"),/沒有原版自動販賣機/);
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#vending-items .shop-product-row').length"),0);
    const placed=await tile("自販機");assert.equal(placed.status,200);
    const goods=placed.body.vendingGoods;
    assert.equal(goods.length,10);
    const product=goods.find(x=>x.price<=1000&&x.stock>=3);
    assert.ok(product,"原版自販機貨架須有初始可負擔的商品");
    await chrome.send("Page.reload");
    await until(chrome,"!document.querySelector('#game')?.hidden&&Boolean(document.querySelector('.map-cell[aria-label^=\"A1：\"]'))","配置自販機後實際地圖");
    await click(chrome,'.map-cell[aria-label^="A1："]');
    await until(chrome,"document.querySelector('#facility-pane-shops')?.hidden===false&&document.querySelectorAll('#vending-items .shop-product-row').length===10","真實自販機貨架");
    assert.match(await evaluate(chrome,"document.querySelector('#vending-status').textContent"),/不乘三/);
    const radio='#vending-items input[type="radio"][value='+JSON.stringify(product.sku)+']';
    const label=await evaluate(chrome,"document.querySelector("+JSON.stringify(radio)+")?.closest('label')?.textContent?.trim()");
    assert.ok(label);
    await click(chrome,radio);
    await evaluate(chrome,"(()=>{const e=document.querySelector('#vending-items .shop-checkout select');e.value='2';e.dispatchEvent(new Event('change',{bubbles:true}));})()");
    assert.match(await evaluate(chrome,"document.querySelector('#vending-items .shop-checkout').textContent"),new RegExp("合計 "+new Intl.NumberFormat("zh-TW").format(product.price*2)+" 元"));
    const before=await get();
    await evaluate(chrome,"window.confirm=()=>true");
    await click(chrome,"#vending-items .shop-checkout button");
    await until(chrome,"document.querySelector('#vending-purchases li')!==null","自販機真購買收據");
    const bought=await get(),receipt=await evaluate(chrome,"document.querySelector('#vending-purchases li').textContent");
    assert.ok(receipt.includes(label));
    assert.match(receipt,/×2/);
    assert.equal(bought.character.money,before.character.money-product.price*2);
    assert.equal(bought.vendingGoods.find(x=>x.sku===product.sku).stock,product.stock-2);
    assert.ok(bought.legacyInventory.some(x=>x.origin==="retail"&&x.name===product.name));
    assert.equal(bought.retailPurchases[0].shop,"vending");
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#retail-purchases li').length"),0);
    for(const width of [768,375]){
      await viewport(chrome,width,width===375?812:1024);
      assert.equal(await evaluate(chrome,"document.querySelector('#vending-purchases li').textContent"),receipt);
    }
    const removed=await tile("空地");assert.equal(removed.status,200);assert.equal(removed.body.vendingAvailable,false);
    await chrome.send("Page.reload");
    await until(chrome,"!document.querySelector('#game')?.hidden&&document.querySelector('#vending-status')?.textContent.includes('沒有原版自動販賣機')","移除自販機後刷新");
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#vending-items .shop-product-row').length"),0);
    assert.equal(await evaluate(chrome,"document.querySelector('#vending-purchases li').textContent"),receipt);
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("Chrome M1：回收商店合法購入後冷卻、真出售買回、本人收據及三視埠",{
  timeout:90000
},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-recycle-view-"));
  let web=null,chrome=null;
  try{
    web=await startWeb(join(workspace,"sqlite"));
    chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,CREATE_FORM_READY_EXPRESSION,"回收測試建角");
    await evaluate(chrome,"window.confirm=()=>true");
    await fill(chrome,'#create-form [name="name"]',"回收模組驗收");await click(chrome,"#create-submit");
    await until(chrome,"!document.querySelector('#game')?.hidden&&Boolean(document.querySelector('#character-name')?.textContent)","建角完成");
    const get=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    const post=(path,data)=>evaluate(chrome,"(async()=>{const r=await fetch('/api/'+"+JSON.stringify(path)+",{method:'POST',headers:{'Content-Type':'application/json'},body:"+JSON.stringify(JSON.stringify(data))+"});return {status:r.status,body:await r.json()}})()");
    const initial=await get();assert.equal(initial.recycleAvailable,false);
    assert.match(await evaluate(chrome,"document.querySelector('#recycle-status').textContent"),/沒有回收商店/);
    assert.equal((await post("map/tile",{row:0,column:0,symbol:"自販機"})).status,200);
    assert.equal((await post("map/tile",{row:0,column:1,symbol:"リサイ"})).status,200);
    const configured=await get();
    const product=configured.vendingGoods.find(x=>x.unit==="回"&&x.price<=1000&&x.stock>=1);
    assert.ok(product,"真自販機貨架須有可回收的原版回數制飲料");
    const acquired=await post("retail/buy",{shop:"vending",sku:product.sku,quantity:1,requestId:"m1_recycle_ui_acquire"});
    assert.equal(acquired.status,200);
    const inventory=acquired.body.legacyInventory.find(x=>x.origin==="retail"&&x.name===product.name);
    assert.ok(inventory);
    const pending=acquired.body.recycleSellable.find(x=>x.sourceLine===inventory.sourceLine);
    assert.ok(pending);assert.equal(pending.canSell,false);
    const visit=async()=>{
      await chrome.send("Page.reload");
      await until(chrome,"!document.querySelector('#game')?.hidden&&Boolean(document.querySelector('.map-cell[aria-label^=\"A2：\"]'))","實際回收商店地圖");
      await click(chrome,'.map-cell[aria-label^="A2："]');
      await until(chrome,"document.querySelector('#facility-pane-shops')?.hidden===false&&Boolean(document.querySelector('#recycle-sellable .training-tile'))","回收商店真實畫面");
    };
    await visit();
    assert.equal(await evaluate(chrome,"document.querySelector('#recycle-sellable .training-tile button').disabled"),true);
    assert.match(await evaluate(chrome,"document.querySelector('#recycle-sellable .training-tile button').textContent"),/等待/);
    assert.equal((await post("solo/time/advance",{preset:"1h"})).status,200);
    await visit();
    const ready=await get(),item=ready.recycleSellable.find(x=>x.sourceLine===inventory.sourceLine);
    assert.ok(item);assert.equal(item.canSell,true);
    assert.equal(await evaluate(chrome,"document.querySelector('#recycle-sellable .training-tile button').disabled"),false);
    await evaluate(chrome,"window.confirm=()=>true");
    await click(chrome,"#recycle-sellable .training-tile button");
    await until(chrome,"document.querySelector('#recycle-market .training-tile button')!==null&&document.querySelector('#recycle-history li')?.textContent.includes('出售')","實際出售及二手貨架");
    const sold=await get();
    assert.equal(sold.character.money,ready.character.money+item.payout);
    assert.equal(sold.legacyInventory.some(x=>x.sourceLine===inventory.sourceLine),false);
    assert.equal(sold.recycleListings.length,1);
    const listing=sold.recycleListings[0];assert.equal(listing.name,product.name);
    await click(chrome,"#recycle-market .training-tile button");
    await until(chrome,"document.querySelectorAll('#recycle-history li').length===2&&document.querySelector('#recycle-history li')?.textContent.includes('購買')","真實二手買回與兩筆收據");
    const bought=await get();
    assert.equal(bought.character.money,sold.character.money-listing.price);
    assert.equal(bought.recycleListings.length,0);
    assert.ok(bought.legacyInventory.some(x=>x.origin==="recycle"&&x.name===product.name));
    const receipts=await evaluate(chrome,"Array.from(document.querySelectorAll('#recycle-history li'),x=>x.textContent)");
    assert.equal(receipts.length,2);
    for(const width of [768,375]){
      await viewport(chrome,width,width===375?812:1024);
      assert.deepEqual(await evaluate(chrome,"Array.from(document.querySelectorAll('#recycle-history li'),x=>x.textContent)"),receipts);
    }
    await visit();
    assert.deepEqual(await evaluate(chrome,"Array.from(document.querySelectorAll('#recycle-history li'),x=>x.textContent)"),receipts);
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#recycle-market .training-tile').length"),0);
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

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
    await until(chrome,CREATE_FORM_READY_EXPRESSION,"裝備屋測試建角及表單實際可操作");
    await evaluate(chrome,"window.confirm=()=>true");
    await fill(chrome,'#create-form [name="name"]',"裝備模組驗收");await click(chrome,"#create-submit");
    await until(chrome,"!document.querySelector('#game')?.hidden&&Boolean(document.querySelector('#character-name')?.textContent)","建角完成");
    const get=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    const tile=symbol=>evaluate(chrome,"(async()=>{const r=await fetch('/api/map/tile',{method:'POST',headers:{'Content-Type':'application/json'},body:"+JSON.stringify(JSON.stringify({row:0,column:0,symbol}))+"});return {status:r.status,body:await r.json()}})()");
    const initial=await get();assert.equal(initial.equipmentAvailable,false);
    const placed=await tile("装備屋");assert.equal(placed.status,200);
    const index=placed.body.equipmentGoods.findIndex(x=>x.name==="HBの鉛筆");
    assert.ok(index>=0);const pencil=placed.body.equipmentGoods[index];assert.equal(pencil.price,50);
    await chrome.send("Page.reload");
    await until(chrome,"!document.querySelector('#game')?.hidden&&Boolean(document.querySelector('.map-cell[aria-label^=\"A1：\"]'))","裝備屋地圖");
    await click(chrome,'.map-cell[aria-label^="A1："]');
    await until(chrome,"document.querySelector('#facility-pane-shops')?.hidden===false&&document.querySelectorAll('#equipment-goods .training-tile').length===27","裝備屋實際貨架");
    const goodsButton="#equipment-goods .training-tile:nth-child("+(index+1)+") button";
    const start=await get();
    await evaluate(chrome,"window.confirm=()=>true");await click(chrome,goodsButton);
    await until(chrome,"document.querySelectorAll('#equipment-inventory .training-tile').length===1","原價購入裝備");
    let state=await get();assert.equal(state.character.money,start.character.money-50);
    let owned=state.equipmentItems[0];assert.equal(owned.status,"stored");
    assert.equal(await evaluate(chrome,"document.querySelector("+JSON.stringify(goodsButton)+").disabled"),true);
    const holder="#equipment-inventory .training-tile";
    await evaluate(chrome,"(()=>{const e=document.querySelector('#equipment-inventory select[aria-label$=\"鍛造使用次數\"]');e.value='1';e.dispatchEvent(new Event('change',{bubbles:true}));})()");
    assert.match(await evaluate(chrome,"document.querySelector('#equipment-inventory').textContent"),/鍛造費 1,000 元/);
    await click(chrome,holder+" .filters:last-child button");
    await until(chrome,"document.querySelector('#equipment-history li')?.textContent.includes('鍛造')","真鍛造");
    let forged=await get();assert.equal(forged.character.money,state.character.money-1000);
    assert.equal(forged.equipmentItems[0].uses,owned.uses+1);
    assert.equal(forged.equipmentItems[0].power,owned.power);
    await click(chrome,holder+" button.secondary");
    await until(chrome,"document.querySelector('#equipment-history li')?.textContent.includes('出售')","真出售");
    let sold=await get();assert.equal(sold.equipmentItems.length,0);
    assert.equal(sold.character.money,forged.character.money+Math.floor(pencil.price*owned.level/10));
    await click(chrome,goodsButton);
    await until(chrome,"document.querySelectorAll('#equipment-inventory .training-tile').length===1","合法再次購入");
    await click(chrome,holder+" button");
    await until(chrome,"document.querySelector('#equipment-history li')?.textContent.includes('換裝')","真換裝");
    const worn=await get();assert.equal(worn.equipmentItems[0].status,"equipped");
    assert.equal(await evaluate(chrome,"document.querySelector('#equipment-inventory button.secondary')===null"),true);
    const receipts=await evaluate(chrome,"Array.from(document.querySelectorAll('#equipment-history li'),x=>x.textContent)");
    assert.equal(receipts.length,5);
    for(const width of [768,375]){
      await viewport(chrome,width,width===375?812:1024);
      assert.deepEqual(await evaluate(chrome,"Array.from(document.querySelectorAll('#equipment-history li'),x=>x.textContent)"),receipts);
    }
    const removed=await tile("空地");assert.equal(removed.status,200);
    await chrome.send("Page.reload");
    await until(chrome,"!document.querySelector('#game')?.hidden&&document.querySelector('#equipment-status')?.textContent.includes('沒有裝備商店')","移除建築仍保留本人裝備");
    assert.match(await evaluate(chrome,"document.querySelector('#equipment-inventory').textContent"),/已裝備/);
    assert.equal(await evaluate(chrome,"document.querySelectorAll('#equipment-inventory button').length"),0);
    assert.deepEqual(await evaluate(chrome,"Array.from(document.querySelectorAll('#equipment-history li'),x=>x.textContent)"),receipts);
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("Chrome M1：多人禮品店真轉換寄送、雙方信件與三視埠",{
  timeout:90000
},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-gift-view-"));
  const directory=join(workspace,"sqlite");
  let web=null,chrome=null;
  try{
    web=await startWeb(directory,"multi");
    // 僅隔離測試地圖，角色、購入與贈禮皆走正式 HTTP/UI。
    const seed=new DatabaseSync(join(directory,"multi.sqlite"));
    try{
      const tiles=Array(192).fill("");tiles[0]="自販機";tiles[1]="ギフト屋";
      seed.prepare("INSERT INTO town_maps(town_id,original_name,source,tiles_json,updated_at) VALUES(3,'和歌山アイランド','legacy-import',?,?) ON CONFLICT(town_id) DO UPDATE SET original_name=excluded.original_name,source=excluded.source,tiles_json=excluded.tiles_json,updated_at=excluded.updated_at").run(JSON.stringify(tiles),Date.now());
    }finally{seed.close();}
    await web.stop();web=await startWeb(directory,"multi");
    chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,"Boolean(document.querySelector('#auth'))","禮品測試登入");
    const post=(path,data)=>evaluate(chrome,"(async()=>{const r=await fetch('/api/'+"+JSON.stringify(path)+",{method:'POST',headers:{'Content-Type':'application/json'},body:"+JSON.stringify(JSON.stringify(data))+"});return {status:r.status,body:await r.json()}})()");
    const get=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(k=>[k,20]));
    const password="m1-gift-test-password";
    for(const [username,name] of [["m1giftrecipient","模組收禮居民"],["m1giftsender","模組送禮居民"]]){
      assert.equal((await post("register",{username,password})).status,200);
      assert.equal((await post("character",{name,gender:"other",stats})).status,200);
      assert.equal((await post("move",{townId:3})).status,200);
    }
    const configured=await get();assert.equal(configured.giftShopAvailable,true);
    const product=configured.vendingGoods.find(x=>x.unit==="回"&&x.price<=1000&&x.stock>=1&&x.category!=="ギフト"&&x.name!=="クーポン");
    assert.ok(product,"真自販機貨架應有可轉換品");
    const acquired=await post("retail/buy",{shop:"vending",sku:product.sku,quantity:1,requestId:"m1_gift_ui_acquire"});
    assert.equal(acquired.status,200);
    const source=acquired.body.giftSources.find(x=>x.name===product.name&&x.canConvert);
    assert.ok(source);
    // 保證只用既有合法資產，不注入角色現金。
    assert.ok(acquired.body.character.money>=50000);
    await chrome.send("Page.reload");
    await until(chrome,"!document.querySelector('#game')?.hidden&&Boolean(document.querySelector('.map-cell[aria-label^=\"A2：\"]'))","實際禮品店地圖");
    await click(chrome,'.map-cell[aria-label^="A2："]');
    await until(chrome,"document.querySelector('#facility-pane-shops')?.hidden===false&&Boolean(document.querySelector('#gift-sources .training-tile button'))","真實轉換畫面");
    const sourceButton="#gift-sources .training-tile button";
    assert.match(await evaluate(chrome,"document.querySelector("+JSON.stringify(sourceButton)+").textContent"),/50,000/);
    assert.equal(await evaluate(chrome,"document.querySelector("+JSON.stringify(sourceButton)+").disabled"),false);
    await evaluate(chrome,"window.confirm=()=>true");await click(chrome,sourceButton);
    await until(chrome,"document.querySelector('#gift-events li')?.textContent.includes('轉換禮品')&&Boolean(document.querySelector('#gift-sources input[type=text]'))","真實轉換入庫");
    const converted=await get();
    assert.equal(converted.character.money,acquired.body.character.money-50000);
    const gift=converted.giftSources.find(x=>x.name===product.name&&x.canSend);
    assert.ok(gift);assert.equal(gift.quantity,source.quantity);
    // Full conversion (quantity 0) changes the category in place, not the source line.
    assert.equal(gift.sourceLine,source.sourceLine);
    assert.equal(gift.category,"ギフト");
    assert.equal(gift.canConvert,false);
    assert.equal(converted.giftSources.some(x=>x.sourceLine===source.sourceLine&&x.canConvert),false);
    assert.equal(converted.giftEvents[0].giftSourceLine,source.sourceLine);
    await fill(chrome,"#gift-sources input[type=text]","模組收禮居民");
    const message="原版移植真實寄禮";
    await evaluate(chrome,"(()=>{const e=document.querySelector('#gift-sources textarea');e.value="+JSON.stringify(message)+";e.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await click(chrome,"#gift-sources .training-tile button");
    await until(chrome,"document.querySelector('#gift-events li')?.textContent.includes('寄送給 模組收禮居民')","真實寄禮收據");
    const sent=await get();
    assert.equal(sent.character.money,converted.character.money);
    assert.equal(sent.giftSources.find(x=>x.sourceLine===gift.sourceLine)?.quantity??0,gift.quantity-1);
    assert.ok(sent.mailbox.some(x=>x.direction==="sent"&&x.otherName==="模組收禮居民"&&x.message===message&&x.type==="gift"));
    const receipts=await evaluate(chrome,"Array.from(document.querySelectorAll('#gift-events li'),x=>x.textContent)");
    assert.equal(receipts.length,2);
    for(const width of [768,375]){
      await viewport(chrome,width,width===375?812:1024);
      assert.deepEqual(await evaluate(chrome,"Array.from(document.querySelectorAll('#gift-events li'),x=>x.textContent)"),receipts);
    }
    assert.equal((await post("login",{username:"m1giftrecipient",password})).status,200);
    const received=await get();
    assert.ok(received.legacyInventory.some(x=>x.name===product.name&&x.origin==="gift"&&x.category==="ギフト商品"&&x.durability===1));
    assert.ok(received.mailbox.some(x=>x.direction==="inbox"&&x.otherName==="模組送禮居民"&&x.message===message&&x.type==="gift"));
    assert.equal(received.giftEvents.length,0);
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});


test("Chrome M1：食堂雙菜單、實際用餐扣款庫存及冷卻",{timeout:90000},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-dining-"));
  let web=null,chrome=null;
  try{
    web=await startWeb(join(workspace,"sqlite"));chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});await until(chrome,CREATE_FORM_READY_EXPRESSION,"建角");
    await evaluate(chrome,"window.confirm=()=>true");await fill(chrome,'#create-form [name="name"]',"食堂模組居民");await click(chrome,"#create-submit");
    await until(chrome,"!document.querySelector('#game')?.hidden","主畫面");
    await click(chrome,"#solo-starter-create");await until(chrome,"document.querySelector('#solo-starter-town')?.hidden===true","試玩街區完成");
    await click(chrome,"#facility-tab-dining");await until(chrome,"!document.querySelector('#facility-pane-dining').hidden","食堂分頁");
    const get=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    const selectMenu=async menu=>{
      await evaluate(chrome,"(()=>{const e=document.querySelector('#meal-menu');e.value="+JSON.stringify(menu)+";e.dispatchEvent(new Event('change',{bubbles:true}));})()");
    };
    const rows=()=>evaluate(chrome,"Array.from(document.querySelectorAll('#meal-list .training-tile'),e=>({name:e.querySelector('strong').textContent,text:e.textContent,disabled:e.querySelector('button').disabled}))");
    const before=await get();assert.equal(before.mealCooldownMs,0);
    for(const menu of ["main","second"]){
      await selectMenu(menu);const actual=await rows(),expected=before.meals.filter(m=>m.menu===menu);
      assert.ok(expected.length>0&&expected.length<=30);assert.deepEqual(actual.map(x=>x.name),expected.map(x=>x.name));
      assert.deepEqual(actual.map(x=>x.disabled),expected.map(x=>Boolean(x.reason)));
      for(let i=0;i<expected.length;i++)assert.ok(actual[i].text.includes("剩餘 "+expected[i].stock+" 份"));
    }
    const menu="main";await selectMenu(menu);const options=before.meals.filter(m=>m.menu===menu);
    const index=options.findIndex(m=>!m.reason&&m.stock>2);assert.ok(index>=0,"合法可用餐點");const meal=options[index];
    await click(chrome,"#meal-list .training-tile:nth-child("+(index+1)+") button");
    await until(chrome,"document.querySelector('#result-dialog-message').textContent.includes('已享用')&&document.querySelector('#meal-status').textContent.includes('距離下次用餐')","用餐收據及冷卻");
    const after=await get();assert.equal(after.character.money,before.character.money-meal.price);
    assert.equal(after.character.weight,Math.round((before.character.weight+meal.calories/1000)*100)/100);
    assert.equal(after.meals.find(x=>x.key===meal.key).stock,meal.stock-1);assert.ok(after.mealCooldownMs>0&&after.mealCooldownMs<=3600000);
    for(const m of ["main","second"]){await selectMenu(m);assert.ok((await rows()).every(x=>x.disabled));}
    const receipt=await evaluate(chrome,"document.querySelector('#result-dialog-message').textContent");assert.ok(receipt.includes(meal.name));
    await dismiss(chrome);await selectMenu("main");const stable=await rows();
    for(const width of [768,375]){await viewport(chrome,width,width===375?812:1024);assert.deepEqual(await rows(),stable);}
    await chrome.send("Page.reload");await until(chrome,"!document.querySelector('#game')?.hidden||!document.querySelector('#solo-lobby')?.hidden","重載");
    if(await evaluate(chrome,"!document.querySelector('#solo-lobby')?.hidden"))await click(chrome,"#solo-continue");
    await until(chrome,"!document.querySelector('#game')?.hidden","重載主畫面");await click(chrome,"#facility-tab-dining");await selectMenu("main");
    const restored=await get();assert.equal(restored.character.money,after.character.money);assert.equal(restored.character.weight,after.character.weight);assert.equal(restored.meals.find(x=>x.key===meal.key).stock,meal.stock-1);assert.ok(restored.mealCooldownMs>0);assert.ok((await rows()).every(x=>x.disabled));
    console.log("UI_DINING "+JSON.stringify({menus:2,widths:[1440,768,375],stock:true,cooldown:true,reload:true,human:false}));
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("Chrome：釣場模組真購餌、釣魚扣耐久、冷卻及重新載入",{
  timeout:180000
},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-fishing-view-"));
  const dataDir=join(workspace,"sqlite");
  let web=null,chrome=null;
  try{
    web=await startWeb(dataDir);
    chrome=await openChrome(join(workspace,"chrome-profile"));
    await chrome.send("Page.enable");
    await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,CREATE_FORM_READY_EXPRESSION,"新角色建立畫面");
    await evaluate(chrome,"window.confirm=()=>true");
    await fill(chrome,'#create-form [name="name"]',"Chrome釣場居民");
    await click(chrome,"#create-submit");
    await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelector('#solo-starter-create')&&!document.querySelector('#solo-starter-create').disabled","建角及街區入口就緒");
    await click(chrome,"#solo-starter-create");
    await until(chrome,"document.querySelector('#solo-play-guide')?.hidden===false","試玩街區完成");
    await click(chrome,'#solo-play-guide button[data-facility="fishing-panel"]');
    await until(chrome,"document.querySelectorAll('#fishing-bait-goods .training-tile').length===4","四種原版魚餌");
    const state=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    const before=await state(),idx=before.fishing.baitGoods.findIndex(x=>x.name==="小エビ");
    assert.ok(idx>=0);
    const shrimp=before.fishing.baitGoods[idx];
    assert.equal(shrimp.price,100);
    assert.equal(shrimp.stock,50);
    const selector="#fishing-bait-goods .training-tile:nth-child("+(idx+1)+") button";
    await click(chrome,selector);
    await until(chrome,"document.querySelector('#fishing-bait-select')?.options.length===1 && document.querySelectorAll('#fishing-history li').length===1","買餌完成");
    const bought=await state();
    assert.equal(bought.character.money,before.character.money-100);
    assert.equal(bought.fishing.baitGoods[idx].stock,49);
    const bait=bought.fishing.baitOptions[0];
    assert.equal(bait.name,"小エビ");
    assert.equal(bait.remaining,1);
    assert.equal(await evaluate(chrome,"document.querySelector('#fishing-bait-select').value"),String(bait.sourceLine));
    await click(chrome,"#fishing-cast");
    await until(chrome,"document.querySelectorAll('#fishing-history li').length===2 && document.querySelector('#fishing-cast')?.disabled","釣魚完成且冷卻");
    const cast=await state(),result=cast.fishing.history[0];
    assert.equal(result.action,"cast");
    assert.equal(typeof result.caught,"boolean");
    assert.equal(cast.fishing.baitOptions.some(x=>x.sourceLine===bait.sourceLine),false);
    if(result.caught)assert.ok(["小魚","ミニたこ","ホタルイカ"].includes(result.catchName));
    assert.equal(cast.character.money,bought.character.money);
    for(const width of [768,375]){
      await viewport(chrome,width,900);
      assert.equal(await evaluate(chrome,"document.querySelector('#fishing-cast').disabled"),true);
      assert.equal(await evaluate(chrome,"document.querySelectorAll('#fishing-history li').length"),2);
    }
    await chrome.send("Page.reload");
    await until(chrome,"document.querySelectorAll('#fishing-history li').length===2","重載後紀錄");
    const restored=await state();
    assert.equal(restored.character.money,cast.character.money);
    assert.deepEqual(restored.fishing.history,cast.fishing.history);
    assert.equal(restored.fishing.readyAt,cast.fishing.readyAt);
    console.log("UI_FISHING "+JSON.stringify({widths:[1440,768,375],buy:true,cast:true,cooldown:true,reload:true,human:false}));
  }finally{
    await chrome?.stop();
    await web?.stop();
    rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});
  }
});

test("HS-03 Chrome enterprise: real additional remodel, committed response lost, reload and explicit same receipt replay",{timeout:90000},async()=>{
 const workspace=mkdtempSync(join(tmpdir(),"town-chrome-enterprise-"));
 const dataDir=join(workspace,"sqlite");let web=null,chrome=null;
 try{
  web=await startWeb(dataDir);chrome=await openChrome(join(workspace,"chrome"));
  await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
  await chrome.send("Page.navigate",{url:web.url});await until(chrome,"document.querySelector('#create')?.hidden===false&&document.querySelector('#create-submit')?.getBoundingClientRect().height>0","建角");
  await evaluate(chrome,"window.confirm=()=>true");await fill(chrome,'#create-form [name="name"]',"企業回執驗收");await click(chrome,"#create-submit");
  await until(chrome,"document.querySelector('#game')?.hidden===false","主畫面");
  // Controlled preconditions only: fund character and supply original buildable map.
  const db=new DatabaseSync(join(dataDir,"solo.sqlite"));
  try{
   storeTownMap(db,3,{tiles:Array(192).fill("空地")},"web-edited");
   db.prepare("UPDATE characters SET town_id=3,money=200000000,bank=0").run();
  }finally{db.close();}
  const built=await evaluate(chrome,`(async()=>{
   const post=async(path,data)=>{const r=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const j=await r.json();if(!r.ok)throw Error(JSON.stringify(j));return j;};
   await post('house/build',{row:0,column:0,image:'house/kamakura.gif',interiorRank:3,payment:'cash'});
   return (await post('enterprise/build',{kind:'operation',image:'house/kamakura.gif',row:0,column:1,payment:'cash',requestId:'browser_enterprise_seed'})).enterpriseResult;
  })()`);
  const id=built.houseId;
  await chrome.send("Page.reload");
  await until(chrome,"document.querySelector('#game')?.hidden===false||Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)","重新載入");
  if(await evaluate(chrome,"Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)"))await click(chrome,"#solo-continue");
  await until(chrome,"document.querySelector('#game')?.hidden===false","住宅畫面已載入");
  await evaluate(chrome,"window.confirm=()=>true");await click(chrome,"#facility-tab-house");
  const visit='#owned-houses button[data-house-id="'+id+'"]';
  const form='#owned-houses .owned-house:has(button[data-house-id="'+id+'"]) .house-remodel-form';
  await until(chrome,"Boolean(document.querySelector("+JSON.stringify(form)+"))","追加建物改裝");
  const before=await evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
  await evaluate(chrome,`(()=>{const s=document.querySelector(${JSON.stringify(form+" select")});s.value='house/kamakura.gif';s.dispatchEvent(new Event('change',{bubbles:true}));return s.value;})()`);
  await loseBattleResponse(chrome,"enterprise/remodel");
  await click(chrome,form+' button[type="submit"]');
  await until(chrome,"window.hRetry?.lost&&Boolean(document.querySelector('#enterprise-retry-pending'))","真交易提交但遺失回應");
  const first=await evaluate(chrome,"window.hRetry.requests[0]");
  assert.ok(first.requestId);
  const committed=await evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
  assert.equal(committed.character.money,before.character.money-1000000);
  await chrome.send("Page.reload");
  await until(chrome,"document.querySelector('#game')?.hidden===false||Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)","交易後重新載入");
  if(await evaluate(chrome,"Boolean(document.querySelector('#solo-continue')?.getBoundingClientRect().height)"))await click(chrome,"#solo-continue");
  await until(chrome,"document.querySelector('#game')?.hidden===false","重載住宅");
  await click(chrome,"#facility-tab-house");
  await until(chrome,"!document.querySelector('#enterprise-retry-pending')?.disabled&&Boolean(document.querySelector('#enterprise-retry-pending'))","跨頁未確認回執");
  await evaluate(chrome,`(()=>{const real=window.fetch.bind(window);window.enterpriseReplay=null;window.fetch=async(input,init)=>{const r=await real(input,init);if(String(input)==='/api/enterprise/remodel')window.enterpriseReplay={request:JSON.parse(init.body),response:await r.clone().json()};return r;};return true;})()`);
  await viewport(chrome,375,812);await click(chrome,"#enterprise-retry-pending");
  await until(chrome,"window.enterpriseReplay?.response?.enterpriseResult?.replayed===true&&!document.querySelector('#enterprise-retry-pending')","正式 UI 重送同一回執");
  assert.deepEqual(await evaluate(chrome,"window.enterpriseReplay.request"),first);
  const after=await evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
  assert.equal(after.character.money,committed.character.money);
  await click(chrome,visit);await until(chrome,"!document.querySelector('#enterprise-visit-panel').hidden","進入運營企業");
  assert.match(await evaluate(chrome,"document.querySelector('#enterprise-visit-title').textContent"),/運營公司/);
  await viewport(chrome,768,1024);
  assert.equal(await evaluate(chrome,"document.querySelector('#enterprise-visit-panel').hidden"),false);
  console.log("UI_ENTERPRISE "+JSON.stringify({widths:[1440,375,768],reloaded:true,replayed:true,charged:1000000}));
 }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("SC-02 Chrome 家庭媒合、實際通知接受、回應遺失重送與跨帳號隔離",{timeout:120000},async()=>{
 const workspace=mkdtempSync(join(tmpdir(),"town-chrome-family-"));let web=null,chrome=null;
 try{
  web=await startWeb(join(workspace,"sqlite"),"multi");chrome=await openChrome(join(workspace,"chrome"));
  await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
  await chrome.send("Page.navigate",{url:web.url});await until(chrome,"document.querySelector('#auth')?.hidden===false","多人登入");
  const seeded=await evaluate(chrome,`(async()=>{
   const post=(path,data)=>fetch("/api/"+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
   const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(k=>[k,20]));
   const results=[];for(const [username,name,gender] of [["chrome_family_a","家庭甲","male"],["chrome_family_c","家庭丙","male"],["chrome_family_b","家庭乙","female"]]){
    results.push((await post("register",{username,password:"chrome-family-pass"})).status);
    results.push((await post("character",{name,gender,stats})).status);
   }return results;
  })()`);
  assert.deepEqual(seeded,[200,200,200,200,200,200]);
  const db=new DatabaseSync(join(workspace,"sqlite","multi.sqlite"));
  try{
   // Controlled preconditions only: not evidence of natural acquisition.
   const tiles=Array(192).fill("空地");tiles[0]="役場";tiles[1]="ギフト屋";tiles[2]="クーポン";
   storeTownMap(db,3,{tiles},"web-edited");
   for(const row of db.prepare("SELECT user_id,stats_json FROM characters").all())db.prepare("UPDATE characters SET stats_json=?,money=1000000,town_id=3 WHERE user_id=?").run(JSON.stringify({...JSON.parse(row.stats_json),love:200}),row.user_id);
   db.exec("DELETE FROM character_coupons");
   db.prepare("INSERT INTO character_coupons SELECT user_id,1 FROM characters WHERE name=?").run("家庭甲");
  }finally{db.close();}
  await chrome.send("Page.reload");await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==='家庭乙'","乙登入");
  const has=selector=>"Boolean(document.querySelector("+JSON.stringify(selector)+"))";
  const btn=title=>'[data-family-button='+JSON.stringify(title)+']';
  const sec=title=>'[data-family-section='+JSON.stringify(title)+']';
  const inp=title=>'[data-family-input='+JSON.stringify(title)+']';
  const family=async()=>{await click(chrome,"#home-family");await until(chrome,"document.querySelector('#family-status')?.textContent==='已讀取媒合所。'&&"+has(btn("登錄／更新")),"家庭已讀取");};
  const register=async(comment)=>{await family();await fill(chrome,'#family-content '+inp("留言"),comment);await click(chrome,'#family-content '+btn("登錄／更新"));await until(chrome,"document.querySelector('#family-retry')?.hidden===true&&"+has(btn("刪除登錄")),"媒合登錄完成");};
  const switchTo=async(account,name)=>{await click(chrome,"#logout");await until(chrome,"document.querySelector('#auth')?.hidden===false","登出");assert.equal(await evaluate(chrome,"document.querySelector('#family-content').childElementCount"),0);await fill(chrome,'#login-form [name="username"]',account);await fill(chrome,'#login-form [name="password"]',"chrome-family-pass");await click(chrome,"#login-form button[type=submit]");await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==="+JSON.stringify(name),"帳號切換");};
  await register("乙的資料");await switchTo("chrome_family_a","家庭甲");await register("甲的資料");
  await until(chrome,has(sec("家庭乙")+" "+btn("寄出告白")),"乙的名冊");
  await fill(chrome,sec("家庭乙")+" "+inp("告白內容"),"一起打網球");
  const gift=sec("家庭乙")+' [data-family-field="附禮"]';
  assert.equal(await evaluate(chrome,"document.querySelector("+JSON.stringify(gift)+")?.querySelector('option[value=coupon]')?.textContent"),"優惠券（1 張）");
  assert.equal(await evaluate(chrome,"(()=>{const s=document.querySelector("+JSON.stringify(gift)+");s.value='coupon';s.dispatchEvent(new Event('change',{bubbles:true}));return s.value;})()"),"coupon");
  await evaluate(chrome,"window.sc02RealFetch=window.fetch.bind(window)");
  await loseBattleResponse(chrome,"family/action");await click(chrome,sec("家庭乙")+" "+btn("寄出告白"));
  await until(chrome,"window.hRetry?.lost&&document.querySelector('#family-retry')?.disabled===false","告白已提交但回應遺失");
  await click(chrome,"#family-retry");await until(chrome,"document.querySelector('#family-retry')?.hidden===true","告白重送完成");await verifyBattleRetry(chrome);
  assert.equal(await evaluate(chrome,"window.hRetry.requests[0].giftCoupon"),true);
  const readState=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
  assert.equal((await readState()).couponBalance,0);
  await evaluate(chrome,"window.fetch=window.sc02RealFetch");
  await switchTo("chrome_family_b","家庭乙");await viewport(chrome,768,1024);
  await click(chrome,'[data-facility="mail-panel"]');
  await until(chrome,has('#mail-messages '+btn("接受")),"收到真正家庭通知");
  await fill(chrome,'#mail-messages '+inp("回覆"),"同意");await click(chrome,'#mail-messages '+btn("接受"));
  await until(chrome,"document.querySelector('#family-retry')?.hidden===true&&"+has(sec("家庭甲（戀人）")),"接受通知建立關係");
  const first=await readState();
  assert.equal(first.couponBalance,0);assert.equal(first.couponRewards[0].canRedeem,false);
  const received=first.giftSources.filter(x=>x.name==="クーポン");
  assert.equal(received.length,1);assert.equal(received[0].canConvert,true);assert.equal(received[0].canSend,false);
  assert.equal(first.mailbox.filter(x=>x.giftName==="クーポン").length,1);
  await click(chrome,"#facility-tab-shops");
  const giftIndex=first.giftSources.findIndex(x=>x.name==="クーポン")+1;
  const convert="#gift-sources .training-tile:nth-child("+giftIndex+") button";
  assert.equal(await evaluate(chrome,"document.querySelector("+JSON.stringify(convert)+")?.textContent"),"支付 50,000 元轉換為禮品");
  await evaluate(chrome,"window.confirm=()=>true");
  await loseBattleResponse(chrome,"gift/convert");await click(chrome,convert);
  await until(chrome,"window.hRetry?.lost===true&&Boolean(document.querySelector('.operation-feedback.error'))","已轉換但回應遺失");
  const committed=await readState();
  assert.equal(committed.couponBalance,1);assert.equal(committed.character.money,first.character.money-50000);
  await click(chrome,convert);
  await until(chrome,"document.querySelector('#result-dialog-message')?.textContent.includes('未重複')","轉換同請求重送");
  await verifyBattleRetry(chrome);
  const converted=await readState();
  assert.equal(converted.couponBalance,1);assert.equal(converted.character.money,first.character.money-50000);
  assert.equal(converted.giftSources.some(x=>x.name==="クーポン"),false);
  await evaluate(chrome,"window.fetch=window.sc02RealFetch");
  await click(chrome,"#facility-tab-events");
  const redeem="#coupon-rewards .training-tile:first-child button";
  assert.match(await evaluate(chrome,"document.querySelector('#coupon-rewards .training-tile:first-child')?.textContent"),/抽獎券/);
  await loseBattleResponse(chrome,"coupon/redeem");await click(chrome,redeem);
  await until(chrome,"window.hRetry?.lost===true&&document.querySelector("+JSON.stringify(redeem)+")?.textContent==='重試上次兌換'","兌換已完成但回應遺失");
  await click(chrome,redeem);
  await until(chrome,"document.querySelector('#result-dialog-message')?.textContent.includes('沒有再次扣券')","兌換同請求重送");
  await verifyBattleRetry(chrome);await evaluate(chrome,"window.fetch=window.sc02RealFetch");
  const redeemed=await readState();
  assert.equal(redeemed.couponBalance,0);assert.equal(redeemed.couponRedemptions.filter(x=>x.originalName==="福引券").length,1);
  const emptyLedger=()=>{const db=new DatabaseSync(join(workspace,"sqlite","multi.sqlite"));try{
   return db.prepare("SELECT q.quantity FROM character_coupons q JOIN characters c ON c.user_id=q.user_id WHERE c.name=?").get("家庭乙")?.quantity;
  }finally{db.close();}};
  assert.equal(emptyLedger(),0);
  await click(chrome,"#profile-tab-inventory");
  for(let n=0;n<40&&emptyLedger()!==undefined;n++)await pause(50);
  assert.equal(emptyLedger(),undefined);
  console.log("SC02_COUPON_EMPTY_ROW_CHROME "+JSON.stringify({retainedAfterRedemption:true,removedOnInventoryOpen:true}));
  await viewport(chrome,375,812);await family();
  await until(chrome,has(sec("家庭甲（戀人）")+" "+btn("邀約")+":not(:disabled)"),"戀人約會入口");
  await click(chrome,sec("家庭甲（戀人）")+" "+btn("邀約"));
  await until(chrome,"document.querySelector('#family-retry')?.hidden===true&&document.querySelector("+JSON.stringify(sec("家庭甲（戀人）"))+")?.textContent.includes('合計 5')","原版約會回憶");
  const result=await evaluate(chrome,"(async()=>await(await fetch('/api/family/overview')).json())()");assert.equal(result.relations[0].total,5);
  console.log("SC02_CHROME "+JSON.stringify({registration:true,typedConsent:true,retry:true,accountIsolation:true,memories:5,widths:[1440,768,375]}));
  await switchTo("chrome_family_c","家庭丙");
  await click(chrome,"#facility-tab-mail");await click(chrome,"#town-news-refresh");
  await until(chrome,"document.querySelector('#town-news-list')?.textContent.includes('家庭乙 與 家庭甲 成為戀人了。')","第三者讀到實際接受新聞");
  assert.equal(await evaluate(chrome,"document.querySelectorAll('#town-news-list p').length"),1);
  const third=await readState();assert.equal(third.couponBalance,0);assert.equal(third.couponRedemptions.length,0);
  assert.equal(third.giftSources.some(x=>x.name==="クーポン"),false);
  await evaluate(chrome,`(()=>{const real=window.fetch.bind(window);window.sc02NewsHeld=false;
   window.fetch=async(input,init)=>{const response=await real(input,init);
    if(String(input)==="/api/town/news"){window.sc02NewsHeld=true;await new Promise(ok=>{window.sc02ReleaseNews=ok;});}
    return response;};return true;})()`);
  await click(chrome,"#town-news-refresh");await until(chrome,"window.sc02NewsHeld===true","舊帳號新聞回應已暫停");
  await switchTo("chrome_family_a","家庭甲");
  assert.equal(await evaluate(chrome,"document.querySelector('#town-news-list').childElementCount"),0);
  await evaluate(chrome,"window.sc02ReleaseNews();true");await pause(250);
  assert.equal(await evaluate(chrome,"document.querySelector('#town-news-list').childElementCount"),0);
  await evaluate(chrome,"window.fetch=window.sc02RealFetch");
  await click(chrome,"#facility-tab-mail");await click(chrome,"#town-news-refresh");
  await until(chrome,"document.querySelectorAll('#town-news-list p').length===1","新帳號主動更新新聞");
  console.log("SC02_NEWS_COUPON_CHROME "+JSON.stringify({thirdParty:true,newsScope:true,couponGift:true,physical:true,conversionRetry:true,redemptionRetry:true,accountIsolation:true}));
 }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("SC-02 Chrome 一般寄券指定份數、零餘額仍可重送與跨帳號隔離",{timeout:120000},async()=>{
 const workspace=mkdtempSync(join(tmpdir(),"town-chrome-coupon-mail-"));let web=null,chrome=null;
 try{
  web=await startWeb(join(workspace,"sqlite"),"multi");chrome=await openChrome(join(workspace,"chrome"));
  await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
  await chrome.send("Page.navigate",{url:web.url});await until(chrome,"document.querySelector('#auth')?.hidden===false","多人登入");
  const seeded=await evaluate(chrome,`(async()=>{
   const post=(path,data)=>fetch("/api/"+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
   const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(k=>[k,20]));
   const results=[];for(const [username,name] of [["coupon_mail_b","寄券乙"],["coupon_mail_a","寄券甲"]]){
    results.push((await post("register",{username,password:"coupon-mail-pass"})).status);
    results.push((await post("character",{name,gender:"male",stats})).status);
   }return results;
  })()`);
  assert.deepEqual(seeded,[200,200,200,200]);
  const db=new DatabaseSync(join(workspace,"sqlite","multi.sqlite"));
  try{
   db.exec("DELETE FROM character_coupons");
   db.prepare("INSERT INTO character_coupons SELECT user_id,3 FROM characters WHERE name=?").run("寄券甲");
  }finally{db.close();}
  await chrome.send("Page.reload");await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==='寄券甲'","寄券甲登入");
  await click(chrome,"#facility-tab-shops");await viewport(chrome,375,812);
  const readState=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
  assert.equal((await readState()).inventoryCapacity.purchasedGift.used,1);
  await fill(chrome,'#gift-coupon-send [name="recipientName"]',"寄券乙");
  await fill(chrome,'#gift-coupon-send [name="quantity"]',3);
  await evaluate(chrome,"window.confirm=()=>true");await loseBattleResponse(chrome,"gift/send");
  await click(chrome,"#gift-coupon-submit");
  await until(chrome,"window.hRetry?.lost===true&&document.querySelector('#gift-coupon-submit')?.textContent==='重送未確認寄券'&&document.querySelector('#gift-coupon-submit')?.disabled===false","已寄完但回應遺失");
  assert.equal((await readState()).couponBalance,0);
  await click(chrome,"#gift-coupon-submit");
  await until(chrome,"document.querySelector('#gift-coupon-send')?.hidden===true&&document.querySelector('#result-dialog-message')?.textContent.includes('未重複')","重送原請求");
  await verifyBattleRetry(chrome);
  const payload=await evaluate(chrome,"window.hRetry.requests[0]");
  assert.equal(payload.giftCoupon,true);assert.equal(payload.quantity,3);assert.equal(payload.sourceLine,undefined);
  const sent=await readState();assert.equal(sent.inventoryCapacity.purchasedGift.used,0);
  assert.equal(sent.mailbox.filter(x=>x.giftName==="クーポン").length,1);
  await viewport(chrome,768,1024);await click(chrome,"#logout");
  await until(chrome,"document.querySelector('#auth')?.hidden===false","登出");
  await fill(chrome,'#login-form [name="username"]',"coupon_mail_b");
  await fill(chrome,'#login-form [name="password"]',"coupon-mail-pass");
  await click(chrome,"#login-form button[type=submit]");
  await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==='寄券乙'","收件帳號登入");
  const received=await readState();assert.equal(received.couponBalance,0);
  assert.equal(received.inventoryCapacity.receivedGift.used,1);
  assert.equal(received.giftSources.find(x=>x.name==="クーポン").quantity,3);
  assert.equal(received.mailbox.filter(x=>x.giftName==="クーポン")[0].quantity,3);
  assert.equal(await evaluate(chrome,"document.querySelector('#gift-coupon-send').hidden"),true);
  console.log("SC02_GENERAL_COUPON_CHROME "+JSON.stringify({quantity:3,replayed:true,physical:true,accountIsolation:true,widths:[1440,375,768]}));
  // Same real received coupon, controlled aging; use the actual inventory sale button.
  await click(chrome,"#profile-tab-inventory");
  await until(chrome,"document.querySelector('#physical-coupon-sale')?.hidden===false","背包實體券出售入口");
  assert.equal(await evaluate(chrome,"document.querySelector('#physical-coupon-sale-list button[data-item-id]').disabled"),true);
  const quote=received.physicalCouponSaleOptions[0],ageDb=new DatabaseSync(join(workspace,"sqlite","multi.sqlite"));
  try{
   const raw=JSON.parse(ageDb.prepare("SELECT raw_fields_json FROM legacy_inventory_items WHERE id=?").get(quote.itemId).raw_fields_json);
   const age=Math.floor(Date.now()/1000)-61;raw[30]=String(age);
   ageDb.prepare("UPDATE legacy_inventory_items SET purchased_at=?,raw_fields_json=? WHERE id=?").run(age,JSON.stringify(raw),quote.itemId);
  }finally{ageDb.close();}
  await chrome.send("Page.reload");await until(chrome,"document.querySelector('#game')?.hidden===false","重讀收件人背包");
  await click(chrome,"#profile-tab-inventory");
  await until(chrome,"document.querySelector('#physical-coupon-sale-list button[data-item-id]')?.disabled===false","已達原版出售時間");
  await evaluate(chrome,"window.confirm=()=>true");await loseBattleResponse(chrome,"inventory/coupon/sell");
  await click(chrome,"#physical-coupon-sale-list button[data-item-id]");
  await until(chrome,"window.hRetry?.lost===true&&document.querySelector('#physical-coupon-sale-retry')?.disabled===false","出售成功但回應遺失");
  assert.equal((await readState()).physicalCouponSaleOptions.length,0);
  await click(chrome,"#physical-coupon-sale-retry");
  await until(chrome,"document.querySelector('#physical-coupon-sale')?.hidden===true&&document.querySelector('#result-dialog-message')?.textContent.includes('未重複')","出售回執重送");
  await verifyBattleRetry(chrome);
  const afterSale=await readState();assert.equal(afterSale.couponBalance,0);assert.equal(afterSale.character.money,received.character.money);
  assert.equal(afterSale.inventoryCapacity.receivedGift.used,0);
  assert.equal(afterSale.mailbox.filter(x=>x.giftName==="クーポン").length,1);
  console.log("SC02_PHYSICAL_COUPON_SALE_CHROME "+JSON.stringify({ordinaryInventory:true,controlledAge:true,zeroPrice:true,replyRetry:true,physicalRemoved:true}));
 }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("SC-02 Chrome 私人信箱同封普通禮品／優惠券與 K 點，耗盡後重送及帳號隔離",{timeout:120000},async()=>{
 const workspace=mkdtempSync(join(tmpdir(),"town-chrome-composite-mail-"));let web=null,chrome=null;
 try{
  web=await startWeb(join(workspace,"sqlite"),"multi");chrome=await openChrome(join(workspace,"chrome"));
  await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
  await chrome.send("Page.navigate",{url:web.url});await until(chrome,"document.querySelector('#auth')?.hidden===false","多人登入");
  const seeded=await evaluate(chrome,`(async()=>{
   const post=(path,data)=>fetch("/api/"+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
   const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti","tairyoku"].map(k=>[k,20]));
   const results=[];for(const [username,name] of [["combo_mail_b","複合信乙"],["combo_mail_a","複合信甲"]]){
    results.push((await post("register",{username,password:"combo-mail-pass"})).status);
    results.push((await post("character",{name,gender:"male",stats})).status);
   }return results;
  })()`);
  assert.deepEqual(seeded,[200,200,200,200]);
  const db=new DatabaseSync(join(workspace,"sqlite","multi.sqlite"));
  try{
   db.exec("DELETE FROM character_coupons");
   const id=db.prepare("SELECT user_id FROM characters WHERE name='複合信甲'").get().user_id;
   db.prepare("INSERT INTO character_coupons VALUES(?,3)").run(id);
   db.prepare("UPDATE characters SET kpoint=8 WHERE user_id=?").run(id);
   const raw=Array(33).fill("0");raw[0]="ギフト";raw[1]="油取り紙";raw[9]="無";raw[21]="2";raw[22]="回";raw[30]=String(Math.floor(Date.now()/1000));
   db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,'__web_gift__',1000036,'ギフト','油取り紙','無',2,'回',?,0,?)").run(id,Number(raw[30]),JSON.stringify(raw));
  }finally{db.close();}
  await chrome.send("Page.reload");await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==='複合信甲'","寄件登入");
  await click(chrome,"#facility-tab-mail");
  const readState=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
  const select=key=>evaluate(chrome,`(()=>{const select=document.querySelector('#mail-gift');select.value=${JSON.stringify(key)};select.dispatchEvent(new Event('change',{bubbles:true}));return select.value;})()`);
  await evaluate(chrome,"window.confirm=()=>true");
  await evaluate(chrome,"window.__comboRealFetch=window.fetch");
  for(const [key,qty,points,message] of [["1000036",2,3,"普通複合信"],["coupon",3,5,"優惠複合信"]]){
   assert.equal(await select(key),key);
   await fill(chrome,"#mail-recipient","複合信乙");
   await evaluate(chrome,`(()=>{const e=document.querySelector("#mail-message");e.value=${JSON.stringify(message)};e.dispatchEvent(new Event("input",{bubbles:true}));return e.value;})()`);
   await fill(chrome,"#mail-gift-quantity",qty);await fill(chrome,"#mail-kpoint",points);
   await loseBattleResponse(chrome,"gift/send");
   await click(chrome,"#mail-submit");
   await until(chrome,"window.hRetry?.lost===true&&document.querySelector('#mail-submit')?.textContent==='重送未確認郵件'&&document.querySelector('#mail-submit')?.disabled===false","複合郵件回應遺失");
   assert.equal(await evaluate(chrome,"document.querySelector('#mail-gift').disabled"),true);
   await click(chrome,"#mail-submit");
   await until(chrome,"document.querySelector('#mail-submit')?.textContent==='寄出私人站內信'&&document.querySelector('#result-dialog-message')?.textContent.includes('重複')","複合郵件重送確認");
   await verifyBattleRetry(chrome);
   const payload=await evaluate(chrome,"window.hRetry.requests[0]");
   assert.equal(payload.quantity,qty);assert.equal(payload.kpointAmount,points);
   if(key==="coupon"){assert.equal(payload.giftCoupon,true);assert.equal(payload.sourceLine,undefined);}
   else assert.equal(payload.sourceLine,1000036);
   await evaluate(chrome,"window.fetch=window.__comboRealFetch");
  }
  const sent=await readState();assert.equal(sent.character.kpoint,0);assert.equal(sent.couponBalance,0);
  assert.equal(sent.mailbox.filter(x=>x.kpointAmount).length,2);
  await viewport(chrome,375,812);await click(chrome,"#logout");
  await until(chrome,"document.querySelector('#auth')?.hidden===false","登出");
  await fill(chrome,'#login-form [name="username"]',"combo_mail_b");
  await fill(chrome,'#login-form [name="password"]',"combo-mail-pass");await click(chrome,"#login-form button[type=submit]");
  await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==='複合信乙'","收件登入");
  await click(chrome,"#facility-tab-mail");await viewport(chrome,768,1024);
  const received=await readState();assert.equal(received.character.kpoint,8);
  assert.equal(received.mailbox.find(x=>x.message==="普通複合信").kpointAmount,3);
  assert.equal(received.mailbox.find(x=>x.message==="優惠複合信").kpointAmount,5);
  assert.equal(await evaluate(chrome,"document.querySelector('#mail-gift').value"),"");
  assert.equal(await evaluate(chrome,"document.querySelector('#mail-kpoint').value"),"0");
  const displayed=await evaluate(chrome,"document.querySelector('#mail-messages').textContent");
  assert.match(displayed,/K 點附件：3/);assert.match(displayed,/K 點附件：5/);
  console.log("SC02_COMPOSITE_MAIL_CHROME "+JSON.stringify({ordinaryGift:true,coupon:true,kpoints:8,replayed:true,accountIsolation:true,widths:[1440,375,768]}));
 }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});


test("A13.90 Chrome 普通禮品與 K 點同封郵件、耗盡後重送及帳號隔離",{timeout:120000},async()=>{
 const workspace=mkdtempSync(join(tmpdir(),"town-chrome-composite-mail-"));let web=null,chrome=null;
 try{
  web=await startWeb(join(workspace,"sqlite"),"multi");chrome=await openChrome(join(workspace,"chrome"));
  await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
  await chrome.send("Page.navigate",{url:web.url});await until(chrome,"document.querySelector('#auth')?.hidden===false","多人登入");
  const seeded=await evaluate(chrome,`(async()=>{
   const post=(path,data)=>fetch("/api/"+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
   const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti","tairyoku"].map(k=>[k,20]));
   const results=[];for(const [username,name] of [["combo_mail_b","複合信乙"],["combo_mail_a","複合信甲"]]){
    results.push((await post("register",{username,password:"combo-mail-pass"})).status);
    results.push((await post("character",{name,gender:"male",stats})).status);
   }return results;
  })()`);
  assert.deepEqual(seeded,[200,200,200,200]);
  const db=new DatabaseSync(join(workspace,"sqlite","multi.sqlite"));
  try{
   const id=db.prepare("SELECT user_id FROM characters WHERE name='複合信甲'").get().user_id;
   db.prepare("UPDATE characters SET kpoint=3 WHERE user_id=?").run(id);
   const raw=Array(33).fill("0");raw[0]="ギフト";raw[1]="油取り紙";raw[9]="無";raw[21]="2";raw[22]="回";raw[30]=String(Math.floor(Date.now()/1000));
   db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,'__web_gift__',1000036,'ギフト','油取り紙','無',2,'回',?,0,?)").run(id,Number(raw[30]),JSON.stringify(raw));
  }finally{db.close();}
  await chrome.send("Page.reload");await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==='複合信甲'","寄件登入");
  await click(chrome,"#facility-tab-mail");
  const readState=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
  const select=key=>evaluate(chrome,`(()=>{const select=document.querySelector('#mail-gift');select.value=${JSON.stringify(key)};select.dispatchEvent(new Event('change',{bubbles:true}));return select.value;})()`);
  await evaluate(chrome,"window.confirm=()=>true");
  await evaluate(chrome,"window.__comboRealFetch=window.fetch");
  for(const [key,qty,points,message] of [["1000036",2,3,"普通複合信"]]){
   assert.equal(await select(key),key);
   await fill(chrome,"#mail-recipient","複合信乙");
   await evaluate(chrome,`(()=>{const e=document.querySelector("#mail-message");e.value=${JSON.stringify(message)};e.dispatchEvent(new Event("input",{bubbles:true}));return e.value;})()`);
   await fill(chrome,"#mail-gift-quantity",qty);await fill(chrome,"#mail-kpoint",points);
   await loseBattleResponse(chrome,"gift/send");
   await click(chrome,"#mail-submit");
   await until(chrome,"window.hRetry?.lost===true&&document.querySelector('#mail-submit')?.textContent==='重送未確認郵件'&&document.querySelector('#mail-submit')?.disabled===false","複合郵件回應遺失");
   assert.equal(await evaluate(chrome,"document.querySelector('#mail-gift').disabled"),true);
   await click(chrome,"#mail-submit");
   await until(chrome,"document.querySelector('#mail-submit')?.textContent==='寄出私人站內信'&&document.querySelector('#result-dialog-message')?.textContent.includes('重複')","複合郵件重送確認");
   await verifyBattleRetry(chrome);
   const payload=await evaluate(chrome,"window.hRetry.requests[0]");
   assert.equal(payload.quantity,qty);assert.equal(payload.kpointAmount,points);
   assert.equal(payload.sourceLine,1000036);
   await evaluate(chrome,"window.fetch=window.__comboRealFetch");
  }
  const sent=await readState();assert.equal(sent.character.kpoint,0);
  assert.equal(sent.mailbox.filter(x=>x.kpointAmount).length,1);
  await viewport(chrome,375,812);await click(chrome,"#logout");
  await until(chrome,"document.querySelector('#auth')?.hidden===false","登出");
  await fill(chrome,'#login-form [name="username"]',"combo_mail_b");
  await fill(chrome,'#login-form [name="password"]',"combo-mail-pass");await click(chrome,"#login-form button[type=submit]");
  await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==='複合信乙'","收件登入");
  await click(chrome,"#facility-tab-mail");await viewport(chrome,768,1024);
  const received=await readState();assert.equal(received.character.kpoint,3);
  assert.equal(received.mailbox.find(x=>x.message==="普通複合信").kpointAmount,3);
  assert.equal(await evaluate(chrome,"document.querySelector('#mail-gift').value"),"");
  assert.equal(await evaluate(chrome,"document.querySelector('#mail-kpoint').value"),"0");
  const displayed=await evaluate(chrome,"document.querySelector('#mail-messages').textContent");
  assert.match(displayed,/K 點附件：3/);
  console.log("A1390_ORDINARY_GIFT_MAIL_CHROME "+JSON.stringify({ordinaryGift:true,kpoints:3,replayed:true,accountIsolation:true,widths:[1440,375,768]}));
 }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("Chrome M1：多人信箱寄收、純文字安全、各自刪除及重載",{timeout:90000},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-mailbox-"));
  let web=null,chrome=null;
  try{
    web=await startWeb(join(workspace,"sqlite"),"multi");chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});await until(chrome,"Boolean(document.querySelector('#auth'))","多人登入");
    const post=(path,data)=>evaluate(chrome,"(async()=>{const r=await fetch('/api/'+"+JSON.stringify(path)+",{method:'POST',headers:{'Content-Type':'application/json'},body:"+JSON.stringify(JSON.stringify(data))+"});return {status:r.status,body:await r.json()}})()");
    const get=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(k=>[k,20]));
    const password="m1-mail-test-password";
    for(const [username,name] of [["m1mailrecipient","模組收信居民"],["m1mailsender","模組寄信居民"]]){
      assert.equal((await post("register",{username,password})).status,200);
      assert.equal((await post("character",{name,gender:"other",stats})).status,200);
    }
    const openMailbox=async()=>{
      await chrome.send("Page.reload");await until(chrome,"!document.querySelector('#game')?.hidden","實際登入畫面");
      await click(chrome,"#facility-tab-mail");await until(chrome,"!document.querySelector('#facility-pane-mail').hidden","郵件分頁");
    };
    await openMailbox();assert.match(await evaluate(chrome,"document.querySelector('#mail-messages').textContent"),/沒有收件或寄件/);
    await fill(chrome,"#mail-recipient","模組收信居民");
    const message='<img src=x onerror="window.mailInjected=true">繁體中文站內信';
    await evaluate(chrome,"(()=>{const e=document.querySelector('#mail-message');e.value="+JSON.stringify(message)+";e.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await click(chrome,"#mail-compose button[type=submit]");
    await until(chrome,"document.querySelector('#mail-messages li strong')?.textContent.includes('寄給 模組收信居民')","寄件副本");
    const sent=await get();assert.equal(sent.mailbox.length,1);assert.equal(sent.mailbox[0].message,message);assert.equal(sent.mailbox[0].type,"plain");assert.equal(sent.mailbox[0].direction,"sent");
    const verifyText=async()=>{
      assert.equal(await evaluate(chrome,"document.querySelector('#mail-messages li p').textContent"),message);
      assert.equal(await evaluate(chrome,"document.querySelectorAll('#mail-messages img').length"),0);
      assert.equal(await evaluate(chrome,"Boolean(window.mailInjected)"),false);
      assert.match(await evaluate(chrome,"document.querySelector('#mail-status').textContent"),/1／50/);
    };
    await verifyText();for(const width of [768,375]){await viewport(chrome,width,width===375?812:1024);await verifyText();}
    await openMailbox();await verifyText();
    assert.equal((await post("login",{username:"m1mailrecipient",password})).status,200);await openMailbox();await verifyText();
    const received=await get();assert.equal(received.mailbox.length,1);assert.equal(received.mailbox[0].direction,"inbox");assert.equal(received.mailbox[0].otherName,"模組寄信居民");assert.notEqual(received.mailbox[0].id,sent.mailbox[0].id);
    await evaluate(chrome,"window.confirm=()=>true");await click(chrome,"#mail-messages li button");
    await until(chrome,"document.querySelector('#mail-messages').textContent.includes('沒有收件或寄件')","收件人刪除自己的副本");
    assert.equal((await get()).mailbox.length,0);await openMailbox();assert.equal((await get()).mailbox.length,0);
    assert.equal((await post("login",{username:"m1mailsender",password})).status,200);await openMailbox();await verifyText();assert.equal((await get()).mailbox[0].id,sent.mailbox[0].id);
    console.log("UI_MAILBOX "+JSON.stringify({widths:[1440,768,375],plainText:true,ownership:true,reload:true,human:false}));
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});

test("Chrome M1：多人住宅商店屋主改價、訪客真實購入、收據與三視埠",{
  timeout:90000
},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-player-store-"));
  const directory=join(workspace,"sqlite");
  let web=null,chrome=null;
  try{
    web=await startWeb(directory,"multi");
    const seed=new DatabaseSync(join(directory,"multi.sqlite"));
    try{
      const tiles=Array(192).fill("");tiles[0]="空地";tiles[1]="問屋";
      seed.prepare("INSERT INTO town_maps(town_id,original_name,source,tiles_json,updated_at) VALUES(3,'和歌山アイランド','legacy-import',?,?) ON CONFLICT(town_id) DO UPDATE SET original_name=excluded.original_name,source=excluded.source,tiles_json=excluded.tiles_json,updated_at=excluded.updated_at").run(JSON.stringify(tiles),Date.now());
    }finally{seed.close();}
    await web.stop();web=await startWeb(directory,"multi");
    chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);await chrome.send("Page.navigate",{url:web.url});
    await until(chrome,"Boolean(document.querySelector('#auth'))","玩家商店登入頁");
    const post=async(path,data)=>evaluate(chrome,"(async()=>{const r=await fetch('/api/'+"+JSON.stringify(path)+",{method:'POST',headers:{'Content-Type':'application/json'},body:"+JSON.stringify(JSON.stringify(data))+"});return {status:r.status,body:await r.json()}})()");
    const get=async path=>evaluate(chrome,"(async()=>{const r=await fetch('/api/'+"+JSON.stringify(path)+");return {status:r.status,body:await r.json()}})()");
    const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(k=>[k,20]));
    async function create(username,name){
      assert.equal((await post("register",{username,password:"m1-store-test-password"})).status,200);
      assert.equal((await post("character",{name,gender:"other",stats})).status,200);
      assert.equal((await post("move",{townId:3})).status,200);
    }
    await create("m1storeowner","模組商店屋主");
    const db=new DatabaseSync(join(directory,"multi.sqlite"));
    // The running HTTP server may hold a short SQLite write lock during fixture setup.
    // Use the same bounded wait as the other browser fixture connections.
    try{
      db.exec("PRAGMA busy_timeout=5000");
      assert.equal(db.prepare("UPDATE characters SET bank=100000000 WHERE name=?").run("模組商店屋主").changes,1);
    }
    finally{db.close();}
    const built=await post("house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"bank"});
    assert.equal(built.status,200);const houseId=built.body.houses[0].id;
    assert.equal((await post("house/room/config",{houseId,slots:[{type:"1",title:"住宅商店"}]})).status,200);
    const state=(await get("state")).body;
    assert.equal(state.wholesaleAvailable,true);
    const pick=state.wholesaleGoods.find(x=>state.shopCategories.includes(x.category)&&x.category!=="スーパー"&&x.price>=10&&x.price<=10000&&x.stock>=3);
    assert.ok(pick,"真問屋貨架須有原版可購商品");
    assert.equal((await post("shop/config",{houseId,category:pick.category,title:"模組實體店"})).status,200);
    assert.equal((await post("wholesale/buy",{houseId,sku:pick.sku,quantity:3,requestId:"m1_store_ui_wholesale"})).status,200);
    const visit=async()=>{
      await chrome.send("Page.reload");
      await until(chrome,"!document.querySelector('#game')?.hidden&&Boolean(document.querySelector('.map-cell[aria-label^=\"A1：\"]'))","實際城鎮地圖");
      await click(chrome,'.map-cell[aria-label^="A1："]');
      await until(chrome,"!document.querySelector('#room-panel')?.hidden&&Boolean(document.querySelector('#room-body .training-tile'))","住宅商店真實畫面");
    };
    await visit();
    const tile="#room-body .training-tile";
    assert.match(await evaluate(chrome,"document.querySelector('#room-body').textContent"),/模組實體店/);
    assert.match(await evaluate(chrome,"document.querySelector('#room-body').textContent"),/前往問屋／管理商店庫存/);
    assert.equal(await evaluate(chrome,"document.querySelector('#room-body input[type=number]').value"),String(pick.price*2));
    const price=pick.price*2-1;
    await fill(chrome,tile+' input[type=number]',String(price));
    await evaluate(chrome,"window.confirm=()=>true");
    await click(chrome,tile+' button.secondary');
    await until(chrome,"document.querySelector('#room-body .training-tile p')?.textContent.includes("+JSON.stringify("單價 "+new Intl.NumberFormat("zh-TW").format(price)+" 元")+")","屋主真實改價後重新載入貨架");
    assert.equal((await get("shop/visit?houseId="+houseId)).body.items[0].price,price);
    const sellerBefore=(await get("state")).body.character.bank;
    await create("m1storeguest","模組商店訪客");await visit();
    assert.equal(await evaluate(chrome,"document.querySelector('#room-body input[type=number]')===null"),true);
    assert.doesNotMatch(await evaluate(chrome,"document.querySelector('#room-body').textContent"),/前往問屋／管理商店庫存/);
    const before=(await get("state")).body.character.money;
    const qty=tile+' select[aria-label$="玩家商店購買數量"]';
    assert.equal(await evaluate(chrome,"document.querySelector("+JSON.stringify(qty+" option[value='4']")+")?.disabled"),true);
    await evaluate(chrome,"(()=>{const e=document.querySelector("+JSON.stringify(qty)+");e.value='2';e.dispatchEvent(new Event('change',{bubbles:true}));})()");
    assert.match(await evaluate(chrome,"document.querySelector('#room-body .training-tile').textContent"),new RegExp("合計 "+new Intl.NumberFormat("zh-TW").format(price*2)+" 元"));
    await evaluate(chrome,"window.confirm=()=>true");
    await click(chrome,tile+" button");
    await until(chrome,"document.querySelector('#room-body .bank-ledger-list li')?.textContent.includes('購入')","訪客真實交易收據");
    const bought=(await get("state")).body;
    assert.equal(bought.character.money,before-price*2);
    assert.ok(bought.legacyInventory.some(x=>x.origin==="store"&&x.name===pick.name));
    assert.equal(bought.playerShopSales[0].role,"buyer");
    assert.equal(bought.playerShopSales[0].paid,price*2);
    assert.equal((await get("shop/visit?houseId="+houseId)).body.items[0].stock,1);
    const readSeller=new DatabaseSync(join(directory,"multi.sqlite"),{readOnly:true});
    try{assert.equal(readSeller.prepare("SELECT bank FROM characters WHERE name=?").get("模組商店屋主").bank,sellerBefore+price*2);}
    finally{readSeller.close();}
    const receipt=await evaluate(chrome,"document.querySelector('#room-body .bank-ledger-list li').textContent");
    for(const width of [768,375]){
      await viewport(chrome,width,width===375?812:1024);
      assert.equal(await evaluate(chrome,"document.querySelector('#room-body .bank-ledger-list li').textContent"),receipt);
      assert.equal(await evaluate(chrome,"document.querySelector("+JSON.stringify(qty+" option[value='2']")+")?.disabled"),true);
    }
    await visit();
    assert.equal(await evaluate(chrome,"document.querySelector('#room-body .bank-ledger-list li').textContent"),receipt);
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});


// Controlled saved-map coverage, not the player's private deployed map.
// Do not replace the existing B5 AP-05 bathing/reload/exit regression.
test("Chrome AP-05：四城已保存地圖的 C8 與其他溫泉格、C 聯賽入口及新版靜態資源快取",{timeout:120000},async()=>{
  const workspace=mkdtempSync(join(tmpdir(),"town-chrome-map-entries-"));
  let web=null,chrome=null;
  try{
    web=await startWeb(join(workspace,"sqlite"));
    for(const path of ["/","/static/index.html","/static/app.js","/static/town-home.js","/static/style.css","/static/modules/station-view.js"]){
      const response=await fetch(web.url+path);
      assert.equal(response.status,200,path);
      assert.equal(response.headers.get("cache-control"),"no-store",path);
      assert.ok((await response.text()).length>0,path);
    }
    chrome=await openChrome(join(workspace,"chrome"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
    await chrome.send("Page.navigate",{url:web.url});await until(chrome,CREATE_FORM_READY_EXPRESSION,"建角");
    await evaluate(chrome,"window.confirm=()=>true");
    await fill(chrome,'#create-form [name="name"]',"四城設施驗收");await click(chrome,"#create-submit");
    await until(chrome,"!document.querySelector('#game')?.hidden","角色主畫面");
    const get=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
    const post=(path,data)=>evaluate(chrome,`(async()=>{const r=await fetch(${JSON.stringify("/api/"+path)},{method:"POST",headers:{"Content-Type":"application/json"},body:${JSON.stringify(JSON.stringify(data))}});return {status:r.status,body:await r.json()}})()`);
    const observed=[];
    for(const townId of [0,1,2,3]){
      if(townId!==0){
        const moved=await post("move",{townId});
        assert.equal(moved.status,200,JSON.stringify(moved.body.error));
        assert.equal(moved.body.character.townId,townId);
      }
      for(const [row,column,symbol] of [[2,7,"温泉"],[5,townId+9,"温泉"],[4,4,"キャラ"]]){
        const placed=await post("map/tile",{row,column,symbol});
        assert.equal(placed.status,200,JSON.stringify(placed.body.error));
        assert.equal(placed.body.map.source,"web-edited");
        assert.equal(placed.body.map.cells[row*16+column].raw,symbol);
      }
      await chrome.send("Page.reload");
      await until(chrome,"!document.querySelector('#game')?.hidden||!document.querySelector('#solo-lobby')?.hidden","保存地圖重載");
      if(await evaluate(chrome,"!document.querySelector('#solo-lobby')?.hidden"))await click(chrome,"#solo-continue");
      await until(chrome,"!document.querySelector('#game')?.hidden&&Boolean(document.querySelector('#town-map button[aria-label^=\"C8：\"]'))","四城地圖已呈現");
      const state=await get();
      assert.equal(state.character.townId,townId);assert.equal(state.map.townId,townId);
      assert.equal(state.map.configured,true);assert.equal(state.map.source,"web-edited");
      assert.equal(state.onsen.available,true);
      const cells=state.map.cells.filter(c=>c.key==="温泉");
      assert.equal(cells.length,2);
      assert.ok(cells.some(c=>c.row===2&&c.column===7));
      const league=state.map.cells.find(c=>c.key==="キャラ");
      assert.ok(league);
      for(const c of cells){
        assert.deepEqual([c.raw,c.key,c.label,c.category,c.image],["温泉","温泉","溫泉","facility","onsen.gif"]);
      }
      assert.deepEqual([league.raw,league.key,league.label,league.category],["キャラ","キャラ","C 聯盟","facility"]);
      const location=c=>"ABCDEFGHIJKL"[c.row]+(c.column+1);
      // Navigate each actually configured onsen; switch to another facility
      // first so a stale selected tab cannot satisfy the onsen assertion.
      for(const c of cells){
        await click(chrome,'#town-map button[aria-label^="'+location(league)+'："]');
        await until(chrome,"!document.querySelector('#facility-pane-battle').hidden&&document.activeElement?.id==='c-league-panel'","C 聯賽地圖入口");
        const label=location(c)+"：";
        await click(chrome,'#town-map button[aria-label^="'+label+'"]');
        await until(chrome,"!document.querySelector('#facility-pane-onsen').hidden&&document.activeElement?.id==='onsen-panel'","溫泉入口 "+townId+" "+label);
        assert.equal(await evaluate(chrome,"document.querySelectorAll('#onsen-options button').length"),8);
        observed.push({townId,location:location(c),raw:c.raw,key:c.key,label:c.label,category:c.category,source:state.map.source});
      }
      const after=await get();
      assert.equal(after.onsen.active,null);
      assert.equal(after.cLeague.started,state.cLeague.started,"導航不自行啟動賽季");
    }
    console.log("AP05_CONFIGURED_MAP_ENTRY "+JSON.stringify({controlled:true,human:false,realClick:true,onsen:observed,cLeagueTowns:[0,1,2,3]}));
  }finally{await chrome?.stop();await web?.stop();rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});
