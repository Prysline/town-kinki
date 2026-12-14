import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync,readFileSync,mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const delay = ms => new Promise(done => setTimeout(done, ms));
async function start(mode, seed, existingDirectory = null, extraEnv = {}) {
  const directory = existingDirectory ?? mkdtempSync(join(tmpdir(), "town-web-"));
  if (seed) seed(directory);
  if(!existingDirectory)writeFileSync(join(directory,"v47-clock"),String(Date.UTC(2026,11,1,4)));
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync} from 'node:fs'; Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v47-clock','utf8')); Math.random=()=>0.5;"),"src/server.mjs"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", GAME_MODE: mode, DATA_DIR: directory, ...extraEnv, PORT: "0" }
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
    window.hRetry={lost:false,requests:[],responses:[]};
    window.fetch=async(input,init)=>{
      const matches=String(input)===${JSON.stringify("/api/"+path)};
      if(matches)window.hRetry.requests.push(JSON.parse(init.body));
      const response=await real(input,init);
      if(matches)window.hRetry.responses.push({status:response.status,body:response.ok?null:await response.clone().text()});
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
import {decodeLegacyText} from "../src/engine.mjs";
const kind=process.env.V_KIND,t0=Date.UTC(2026,11,1,4);
const clock=(srv,t)=>writeFileSync(join(srv.directory,"v47-clock"),String(t));
async function accounts(srv){
 const out=[];for(const i of [1,2]){
  const a=await api(srv.url,"register",{username:"v47_actor_"+i,password:"v47-password-"+i});assert.equal(a.status,200);
  assert.equal((await api(srv.url,"character",{name:"三方驗證"+i,gender:"other",stats:defaultStats()},a.cookie)).status,200);out.push(a);
 }return out;
}
async function login(ch,srv,cookie,width=1440){
 await ch.send("Page.enable");await ch.send("Runtime.enable");await ch.send("Network.enable");
 const sep=cookie.indexOf("=");assert.equal((await ch.send("Network.setCookie",{name:cookie.slice(0,sep),value:cookie.slice(sep+1),url:srv.url})).success,true);
 await viewport(ch,width,900);await ch.send("Page.navigate",{url:srv.url});
 await until(ch,"document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==='三方驗證1'","authenticated game");
 await evaluate(ch,"window.confirm=()=>true");
}
const sql=(srv,fn,write=false)=>{const db=new DatabaseSync(join(srv.directory,"multi.sqlite"),{readOnly:!write});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return fn(db);}finally{db.close();}};
const records=(srv,tables)=>sql(srv,d=>({schema:d.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").all(),wallet:d.prepare("SELECT user_id,money,bank,town_id,stats_json FROM characters ORDER BY user_id").all(),rows:Object.fromEntries(tables.map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all().map(({request_id,...row})=>row)]))}));
async function snap(ch,srv,label,selectors,tables,projection){
 const dom=await evaluate(ch,`(()=>${JSON.stringify(selectors)}.map(s=>{const e=document.querySelector(s);if(!e)throw Error(s);return {selector:s,html:e.innerHTML,controls:[e,...e.querySelectorAll('input,button,select')].filter(x=>['INPUT','BUTTON','SELECT'].includes(x.tagName)).map(x=>({tag:x.tagName,value:x.value,disabled:x.disabled,text:x.textContent}))}}))()`);
 console.log("V_DIFF "+Buffer.from(JSON.stringify({label,dom,sqlite:records(srv,tables),projection}),"utf8").toString("base64"));
}
async function select(ch,selector,value){assert.equal(await evaluate(ch,`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(String(value))};e.dispatchEvent(new Event('change',{bubbles:true}));return e.value;})()`),String(value));}

if(kind==="crafting"){

test("V47 crafting three-way actual Chrome and HTTP with source materials, rollback, replay and restart",{timeout:180000},async()=>{
 let srv=await start("multi"),dir=srv.directory,ch=null;
 try{
  const [a,b]=await accounts(srv),call=(who,path,data)=>api(srv.url,path,data,who.cookie),get=async()=>(await call(a,"state")).result;
  const before=await get(),recipe=before.crafting.recipes.find(x=>x.name==="アイスコーヒー");assert.ok(recipe);assert.equal(before.crafting.recipes.length,12);
  assert.equal((await call(a,"crafting/make",{recipeKey:recipe.key,quantity:1,requestId:"v47_no_house"})).status,400);
  const goods=decodeLegacyText(readFileSync(join(root,"..","dat_dir","syouhin.cgi"))).split(/\r?\n/).filter(Boolean).map(l=>{const f=l.split("<>");if(f.length===34&&f[33]==="")f.pop();return f;}).filter(f=>f.length===33);
  sql(srv,d=>{
   const tiles=Array(192).fill("");tiles[0]="合成";storeTownMap(d,0,{tiles},"web-edited");
   for(const [name,line] of [["冷蔵庫",810001],["コーヒー",810002]]){
    const f=[...goods.find(row=>row[1]===name)];f[21]="2";f[22]="回";f[30]=String(t0/1000);
    d.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(1,'__web_retail__',?,?,?,?,?,?,?,?,?)").run(line,f[0],name,f[9],2,"回",Number(f[30]),0,JSON.stringify(f));
   }
  },true);
  const ready=await get();assert.equal(ready.crafting.recipes.find(x=>x.key===recipe.key).maxBatches,2);
  const request={recipeKey:recipe.key,quantity:2,requestId:"v47_http_fault"};
  const tables=["legacy_inventory_items","legacy_item_usage","crafting_transactions"],pre=records(srv,tables);
  assert.equal((await call(b,"crafting/make",{...request,requestId:"v47_other"})).status,400);
  assert.equal((await call(a,"crafting/make",{...request,quantity:0})).status,400);
  sql(srv,d=>d.exec("CREATE TRIGGER v47_fault BEFORE INSERT ON crafting_transactions BEGIN SELECT RAISE(ABORT,'v47 receipt fault');END;"),true);
  try{const fail=await call(a,"crafting/make",request);assert.equal(fail.status,400);assert.match(fail.result.error,/v47 receipt fault/);assert.deepEqual(records(srv,tables).rows,pre.rows);}finally{sql(srv,d=>d.exec("DROP TRIGGER v47_fault"),true);}
  ch=await openChrome(join(dir,"chrome"));await login(ch,srv,a.cookie);await click(ch,"#facility-tab-shops");
  const selectors=["#crafting-status","#crafting-recipes","#crafting-select","#crafting-quantity","#crafting-submit","#crafting-history"];
  await select(ch,"#crafting-select",recipe.key);await fill(ch,"#crafting-quantity",2);
  await snap(ch,srv,"initial",selectors,tables,ready.crafting);
  await loseBattleResponse(ch,"crafting/make");await click(ch,"#crafting-submit");await until(ch,"window.hRetry?.lost===true","committed craft lost reply");
  const made=await get();assert.equal(made.crafting.history.length,1);assert.equal(made.character.money,before.character.money);
  const product=made.legacyInventory.find(x=>x.origin==="crafting");assert.ok(product);assert.equal(product.name,"アイスコーヒー");assert.equal(product.remaining,2);
  await click(ch,"#crafting-submit");await until(ch,"document.querySelectorAll('#crafting-history li').length===1&&document.querySelector('#crafting-submit').disabled","craft replay complete");await verifyBattleRetry(ch);
  const req=await evaluate(ch,"window.hRetry.requests[0]");assert.equal(req.quantity,2);
  const replay=await call(a,"crafting/make",req);assert.equal(replay.result.craftingResult.replayed,true);
  assert.equal((await call(a,"crafting/make",{...req,quantity:1})).status,400);
  const state=await get();assert.equal(state.crafting.history.length,1);
  const rows=records(srv,tables).rows;assert.equal(rows.crafting_transactions.length,1);assert.deepEqual(rows.legacy_item_usage.map(x=>x.remaining),[0,0]);assert.equal(JSON.parse(rows.legacy_inventory_items.find(x=>x.source_line===product.sourceLine).raw_fields_json).length,33);
  await snap(ch,srv,"replay",selectors,tables,state.crafting);
  for(const w of [768,375]){await viewport(ch,w,900);await snap(ch,srv,"width-"+w,selectors,tables,state.crafting);}
  await srv.stop({preserveData:true});srv=await start("multi",null,dir);await login(ch,srv,a.cookie);await click(ch,"#facility-tab-shops");
  assert.deepEqual((await get()).crafting,state.crafting);await snap(ch,srv,"restart",selectors,tables,state.crafting);
 }finally{await ch?.stop();await srv.stop();}
});

}
if(kind==="road"){

test("V48 road three-way actual Chrome bus start, replay, pending guard, restart and arrival",{timeout:180000},async()=>{
 let srv=await start("multi"),dir=srv.directory,ch=null;
 try{
  const [a,b]=await accounts(srv),call=(who,path,data)=>api(srv.url,path,data,who.cookie),get=async()=>(await call(a,"state")).result;
  const before=await get();assert.equal(before.roadTravel.busFare,500);assert.equal(before.roadTravel.busSeconds,5);
  ch=await openChrome(join(dir,"chrome"));await login(ch,srv,a.cookie);
  const tables=["arcade_road_trips","legacy_item_usage"],selectors=["#road-travel-to","#road-travel-vehicle","#road-travel-start","#road-travel-arrive","#road-travel-quote","#road-travel-result","#road-travel-history","#towns"];
  await select(ch,"#road-travel-to",2);await select(ch,"#road-travel-vehicle","bus");
  await snap(ch,srv,"initial",selectors,tables,before.roadTravel);
  await loseBattleResponse(ch,"road/start");await click(ch,"#road-travel-start");await until(ch,"window.hRetry?.lost===true&&!document.querySelector('#road-travel-start').disabled","committed bus lost reply");
  const pending=(await get()).roadTravel.pending;assert.ok(pending);assert.equal(pending.farePaid,500);assert.equal(pending.seconds,5);assert.equal((await get()).character.money,before.character.money-500);
  await click(ch,"#road-travel-start");await until(ch,"document.querySelector('#road-travel-start').disabled&&document.querySelector('#road-travel-to').disabled","start replay complete");await verifyBattleRetry(ch);
  const req=await evaluate(ch,"window.hRetry.requests[0]");assert.equal(req.byBus,true);
  assert.equal((await call(a,"road/start",{...req,byBus:false})).status,400);assert.equal((await call(a,"move",{townId:1})).status,400);
  assert.equal((await call(a,"road/arrive",{tripId:pending.id})).status,400);assert.equal((await call(b,"road/arrive",{tripId:pending.id})).status,400);
  assert.equal(await evaluate(ch,"[...document.querySelectorAll('#towns button')].every(x=>x.disabled)"),true);
  // Freeze browser countdown presentation for differential; fixed server clock still governs arrival.
  await snap(ch,srv,"pending",selectors.filter(s=>s!=="#road-travel-arrive"),tables,pending);
  await srv.stop({preserveData:true});srv=await start("multi",null,dir);assert.deepEqual((await get()).roadTravel.pending,pending);
  clock(srv,t0+6000);await login(ch,srv,a.cookie);
  await until(ch,"!document.querySelector('#road-travel-arrive').disabled","arrival available after server clock");
  // Record the real arrival response and controls without retrying, refreshing, or relaxing the original assertion.
  await evaluate(ch,`(()=>{const real=window.fetch.bind(window);window.v48Arrival=null;window.fetch=async(input,init)=>{const res=await real(input,init);if(String(input)==="/api/road/arrive"){const r=await res.clone().json();window.v48Arrival={status:res.status,request:JSON.parse(init.body),trip:r.roadArrivalResult,pending:r.roadTravel?.pending,townId:r.character?.townId,error:r.error};}return res;};return true;})()`);
  await click(ch,"#road-travel-arrive");
  try{
   await until(ch,"document.querySelectorAll('#road-travel-history li').length===1&&!document.querySelector('#road-travel-to').disabled","arrival complete");
  }finally{
   const diag=await evaluate(ch,`({http:window.v48Arrival,history:document.querySelectorAll('#road-travel-history li').length,destinationDisabled:document.querySelector('#road-travel-to')?.disabled,vehicleDisabled:document.querySelector('#road-travel-vehicle')?.disabled,startDisabled:document.querySelector('#road-travel-start')?.disabled,arriveDisabled:document.querySelector('#road-travel-arrive')?.disabled,status:document.querySelector('#road-travel-status')?.textContent})`);
   const actual=await get();console.log("V48_ARRIVAL_DIAGNOSTIC "+JSON.stringify({ui:diag,server:{townId:actual.character.townId,pending:actual.roadTravel.pending,history:actual.roadTravel.history},db:records(srv,tables).rows.arcade_road_trips}));
  }
  assert.equal((await evaluate(ch,"window.v48Arrival")).status,200);
  const arrived=await get();assert.equal(arrived.character.townId,2);assert.equal(arrived.character.money,before.character.money-500);assert.equal(arrived.roadTravel.pending,null);
  const trip=arrived.roadTravel.history[0];assert.equal(trip.byBus,true);assert.equal(trip.lost,false);assert.equal(trip.accident,false);assert.deepEqual(trip.exercise,{});
  assert.equal((await call(a,"road/arrive",{tripId:pending.id})).result.roadArrivalResult.replayed,true);
  assert.equal(records(srv,tables).rows.arcade_road_trips.length,1);
  await snap(ch,srv,"arrived",selectors,tables,arrived.roadTravel);
  for(const w of [768,375]){await viewport(ch,w,900);await snap(ch,srv,"width-"+w,selectors,tables,arrived.roadTravel);}
  await click(ch,"#towns button:nth-child(2)");await until(ch,"document.querySelector('#towns button:nth-child(2)').classList.contains('active')","train after bus");
  const next=await get();assert.equal(next.character.townId,1);assert.equal(next.character.money,before.character.money-500-950);await snap(ch,srv,"train",selectors,tables,next.roadTravel);
 }finally{await ch?.stop();await srv.stop();}
});

}
if(kind==="station"){

test("V49 station three-way all original 12 directed fares, actual Chrome, rejection, restart",{timeout:180000},async()=>{
 let srv=await start("multi"),dir=srv.directory,ch=null;
 try{
  const [a,b]=await accounts(srv),call=(who,path,data)=>api(srv.url,path,data,who.cookie),get=async()=>(await call(a,"state")).result;
  const routes=[[0,1,950],[0,2,780],[0,3,1210],[1,2,950],[1,3,2210],[2,3,1530]],out=[];
  for(const [x,y,fare] of routes)for(const [from,to] of [[x,y],[y,x]]){
   sql(srv,d=>d.prepare("UPDATE characters SET town_id=?,money=100000 WHERE user_id=1").run(from),true);
   const before=await get();assert.equal(before.trainDestinations.find(x=>x.townId===to).fare,fare);
   const result=await call(a,"move",{townId:to,fromTownId:3,fare:0});assert.equal(result.status,200);
   assert.deepEqual(result.result.travelResult,{fromTownId:from,toTownId:to,fare});assert.equal(result.result.character.money,100000-fare);
   assert.equal((await call(a,"move",{townId:to})).status,400);out.push(result.result.travelResult);
  }
  assert.equal((await call(b,"state")).result.character.money,100000);assert.equal((await call(b,"state")).result.character.townId,0);
  assert.equal((await api(srv.url,"move",{townId:1})).status,401);
  sql(srv,d=>d.prepare("UPDATE characters SET town_id=1,money=2209 WHERE user_id=1").run(),true);
  assert.equal((await call(a,"move",{townId:3})).status,400);
  for(const to of [-1,4,1.5,"3",null])assert.equal((await call(a,"move",{townId:to})).status,400);
  ch=await openChrome(join(dir,"chrome"));await login(ch,srv,a.cookie);
  const selectors=["#station-status","#towns"],tables=["arcade_road_trips"];
  assert.equal(await evaluate(ch,"document.querySelector('#towns button:nth-child(4)').disabled"),true);
  assert.equal(await evaluate(ch,"document.querySelector('#towns button:nth-child(2)').disabled"),true);
  await snap(ch,srv,"poor",selectors,tables,out);
  sql(srv,d=>d.prepare("UPDATE characters SET money=100000 WHERE user_id=1").run(),true);await login(ch,srv,a.cookie);
  await click(ch,"#towns button:nth-child(4)");await until(ch,"document.querySelector('#towns button:nth-child(4)').classList.contains('active')","actual train arrived");
  const arrived=await get();assert.equal(arrived.character.money,97790);assert.equal(arrived.character.townId,3);
  await snap(ch,srv,"arrived",selectors,tables,arrived.trainDestinations);
  for(const w of [768,375]){await viewport(ch,w,900);await snap(ch,srv,"width-"+w,selectors,tables,arrived.trainDestinations);}
  await srv.stop({preserveData:true});srv=await start("multi",null,dir);await login(ch,srv,a.cookie);
  assert.equal((await get()).character.money,97790);assert.equal((await get()).character.townId,3);await snap(ch,srv,"restart",selectors,tables,arrived.trainDestinations);
 }finally{await ch?.stop();await srv.stop();}
});

}
