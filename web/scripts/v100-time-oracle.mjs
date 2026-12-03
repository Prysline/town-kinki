// V100 independent source-derived oracle. CDP transport/input/viewport helpers
// copied verbatim from U1b.1 test blob 023d221b2ff3ab4e8f1b6d60bb15771947ce3769; no U theme oracle or assertions copied.
// Controlled server process clock, no browser time injection, no direct DOM/DB manipulation.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { CREATE_FORM_READY_EXPRESSION } from "./helpers/browser-readiness.mjs";
const WEB_ROOT=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const pause=ms=>new Promise(ok=>setTimeout(ok,ms));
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
async function click(cdp,selector){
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


const source=readFileSync(resolve(WEB_ROOT,"../top.pl"),"utf8");
const rows=[...source.matchAll(/\$return_hour\s*>=\s*(\d+)\)\s*\{\s*\$sotonoiro="(#[\da-f]{6})";/g)].map(m=>[Number(m[1]),m[2]]);
const original=[[22,"#333366"],[18,"#666699"],[16,"#ff9966"],[10,"#ffff99"],[7,"#ffcc66"],[0,"#333366"]];
assert.deepEqual(rows,Array.from({length:5},()=>original).flat());
const names={"#333366":"night","#666699":"evening","#ff9966":"sunset","#ffff99":"day","#ffcc66":"morning"};
const at=(day,h,m)=>Date.UTC(2026,11,day,h-8,m);
const rgb=hex=>"rgb("+[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)).join(", ")+")";
function oracle(ms){
 const hour=new Date(ms+8*3600000).getUTCHours();
 const color=original.find(([boundary])=>hour>=boundary)[1];
 return {color,phase:names[color]};
}
async function server(dir,mode,initial){
 mkdirSync(dir,{recursive:true});
 const file=join(dir,"oracle-clock");
 writeFileSync(file,String(initial));
 const preload="import {readFileSync} from 'node:fs';Date.now=()=>Number(readFileSync(process.env.V100_CLOCK,'utf8'));";
 const child=spawn(process.execPath,["--import","data:text/javascript,"+encodeURIComponent(preload),"src/server.mjs"],{cwd:WEB_ROOT,env:{...process.env,GAME_MODE:mode,HOST:"127.0.0.1",PORT:"0",DATA_DIR:dir,GAME_TIMEZONE:"Asia/Taipei",V100_CLOCK:file}});
 let stdout="",logs="";
 child.stdout.on("data",x=>{stdout+=x;logs+=x});child.stderr.on("data",x=>logs+=x);
 async function stop(){
   if(child.exitCode!==null||child.signalCode!==null)return;
   const done=new Promise(ok=>child.once("exit",ok));child.kill();await Promise.race([done,pause(2000)]);
 }
 try{
  for(let i=0;i<100;i++){
    if(child.exitCode!==null)break;
    const url=stdout.match(/^TOWN Web \[(?:solo|multi)\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];
    if(url){try{if((await fetch(url+"/api/state",{signal:AbortSignal.timeout(400)})).ok)return {url,stop,set:ms=>writeFileSync(file,String(ms))};}catch{}}
    await pause(100);
  }
  throw Error("server startup: "+logs);
 }catch(e){await stop();throw e}
}
async function nav(cdp,url){
 const n=await cdp.send("Page.navigate",{url});assert.ok(!n.errorText,n.errorText);
}
async function fill(cdp,selector,value){
 await click(cdp,selector);await cdp.send("Input.insertText",{text:value});
 assert.equal(await evaluate(cdp,"document.querySelector("+JSON.stringify(selector)+").value"),value);
}
async function closeResult(cdp){
 if(await evaluate(cdp,"document.querySelector('#result-dialog').open"))await click(cdp,"#result-dialog-close");
}
async function state(cdp){
 return evaluate(cdp,"(async()=>{const r=await fetch('/api/state');if(!r.ok)throw Error('HTTP '+r.status);const s=await r.json();return {mode:s.mode,ms:s.gameTimeMs,zone:s.gameTimeZone,offset:s.gameTimeOffsetMs,name:s.character?.name??null}})()");
}
async function residentReady(cdp){
 await until(cdp,"!document.querySelector('#game').hidden&&document.querySelectorAll('#town-map button.map-cell').length===192","resident and original map");
}
async function check(cdp,mode,ms,width,height){
 const expected=oracle(ms);
 await viewport(cdp,width,height);
 const s=await state(cdp);
 assert.equal(s.mode,mode);assert.equal(s.zone,"Asia/Taipei");assert.equal(s.ms,ms);
 await until(cdp,"document.documentElement.dataset.townTime==="+JSON.stringify(expected.phase),"source-derived "+expected.phase);
 const actual=await evaluate(cdp,`(()=>{const map=document.querySelector('#town-map');return {phase:document.documentElement.dataset.townTime,color:getComputedStyle(map).backgroundColor,image:getComputedStyle(map).backgroundImage,cells:map.querySelectorAll('button.map-cell').length,width:innerWidth,zone:Intl.DateTimeFormat().resolvedOptions().timeZone,soloHidden:document.querySelector('#solo-time-panel').hidden}})()`);
 assert.equal(actual.phase,expected.phase);assert.equal(actual.color,rgb(expected.color));
 assert.ok(actual.image.includes("/legacy-assets/"),actual.image);
 assert.equal(actual.cells,192);assert.equal(actual.width,width);
 assert.equal(actual.zone,"America/Los_Angeles");assert.equal(actual.soloHidden,mode==="multi");
 console.log("V100_TIME_VIEW "+JSON.stringify({mode,ms,width,...expected,actual}));
}
for(const mode of ["solo","multi"])test("V100 independent "+mode+" source clock and all five phases at three viewports",{timeout:240000},async()=>{
 const root=mkdtempSync(join(tmpdir(),"town-v100-time-"));
 let web=null,chrome=null;
 try{
  const initial=at(4,23,58);
  web=await server(join(root,"world"),mode,initial);
  chrome=await openChrome(join(root,"chrome"));
  await chrome.send("Page.enable");await chrome.send("Runtime.enable");
  await chrome.send("Emulation.setTimezoneOverride",{timezoneId:"America/Los_Angeles"});
  await viewport(chrome,1440,900);await nav(chrome,web.url);
  if(mode==="multi"){
   await until(chrome,"!document.querySelector('#auth').hidden","auth");
   await fill(chrome,'#register-form [name="username"]',"v100oracle");
   await fill(chrome,'#register-form [name="password"]',"v100-test-password");
   await click(chrome,'#register-form button[type="submit"]');
  }
  await until(chrome,CREATE_FORM_READY_EXPRESSION,"create");
  await closeResult(chrome);
  await fill(chrome,'#create-form [name="name"]',"V100時鐘居民");
  await click(chrome,"#create-submit");await residentReady(chrome);await closeResult(chrome);
  const before=await state(chrome);assert.equal(before.ms,initial);assert.equal(before.offset,0);
  let offset=0;
  if(mode==="solo"){
   await click(chrome,'#solo-time-panel button[data-advance="5m"]');
   const next=at(5,0,3);
   await until(chrome,`(async()=>{const s=await(await fetch('/api/state')).json();return s.gameTimeMs===${next}})()`,"actual midnight advance");
   await closeResult(chrome);
   const after=await state(chrome);offset=300000;
   assert.equal(after.ms,next);assert.equal(after.offset,offset);
   await check(chrome,mode,next,1440,900);
   console.log("V100_MIDNIGHT "+JSON.stringify({before:before.ms,after:after.ms,offset,phase:oracle(after.ms).phase,actualFastForward:true}));
  }else{
   const denied=await evaluate(chrome,"(async()=>{const r=await fetch('/api/solo/time/advance',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({preset:'5m'})});return r.status})()");
   assert.equal(denied,403);assert.equal((await state(chrome)).ms,initial);
   console.log("V100_MULTI_CLOCK "+JSON.stringify({denied,offset:0,controlledServerClock:true}));
  }
  // Monotonic controlled server times; each reload obtains the authoritative HTTP state.
  for(const [h,m] of [[0,15],[7,15],[10,15],[16,15],[18,15],[22,15]]){
   const ms=at(5,h,m);web.set(ms-offset);
   await nav(chrome,web.url);await residentReady(chrome);
   assert.equal((await state(chrome)).name,"V100時鐘居民");
   for(const [w,ht] of [[1440,900],[768,1024],[375,812]])await check(chrome,mode,ms,w,ht);
   await viewport(chrome,1440,900);
  }
  console.log("V100_TIME_DONE "+JSON.stringify({mode,views:18,phases:5,controlledServerClock:true,human:false}));
 }finally{if(chrome)await chrome.stop();if(web)await web.stop();rmSync(root,{recursive:true,force:true});}
});
