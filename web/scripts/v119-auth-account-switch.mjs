// V119 independent actual account switch and session revocation on U290, using U2a Chrome helpers.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { CREATE_FORM_READY_EXPRESSION } from "./helpers/browser-readiness.mjs";

const WEB_ROOT=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const CAPTURE=process.env.U2_CAPTURE_DIR?resolve(process.env.U2_CAPTURE_DIR):null;
const pause=ms=>new Promise(ok=>setTimeout(ok,ms));
async function startWeb(dir,mode="multi"){
 const child=spawn(process.execPath,["src/server.mjs"],{cwd:WEB_ROOT,env:{...process.env,GAME_MODE:mode,HOST:"127.0.0.1",PORT:"0",DATA_DIR:dir,GAME_TIMEZONE:"Asia/Taipei"}});
 let output="",stdout="";child.stdout.on("data",x=>{stdout+=x;output+=x;});child.stderr.on("data",x=>output+=x);
 for(let i=0;i<100;i++){
  if(child.exitCode!==null)break;
  const url=stdout.match(/^TOWN Web \[multi\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];
  if(url){try{if((await fetch(url+"/api/state",{signal:AbortSignal.timeout(350)})).ok)return {url,async stop(){if(child.exitCode!==null)return;const done=new Promise(ok=>child.once("exit",ok));child.kill();await Promise.race([done,pause(1500)]);}};}catch{}}
  await pause(100);
 }
 child.kill();throw Error("server startup failed: "+output);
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
      const pending=new Map(),eventListeners=new Map(),eventWaiters=new Map();
      const onEvent=(method,listener)=>{
        if(!eventListeners.has(method))eventListeners.set(method,new Set());
        const listeners=eventListeners.get(method);listeners.add(listener);
        return ()=>listeners.delete(listener);
      };
      const waitForEvent=method=>new Promise((ok,fail)=>{
        if(ws.readyState!==WebSocket.OPEN){fail(Error("Chrome CDP 未連線："+method));return;}
        if(eventWaiters.has(method)){fail(Error("Chrome CDP 重複等待事件："+method));return;}
        const timer=setTimeout(()=>{eventWaiters.delete(method);fail(Error("Chrome CDP 事件逾時："+method));},15000);
        eventWaiters.set(method,{ok,fail,timer});
      });
      const rejectPending=message=>{
        for(const slot of [...pending.values(),...eventWaiters.values()]){clearTimeout(slot.timer);slot.fail(Error(message));}
        pending.clear();eventWaiters.clear();eventListeners.clear();
      };
      ws.addEventListener("close",()=>rejectPending("Chrome CDP 連線中斷"));
      ws.addEventListener("message",event=>{
        const message=JSON.parse(event.data);
        if(!message.id){
          const method=message.method,params=message.params??{};
          const waiter=eventWaiters.get(method);
          if(waiter){eventWaiters.delete(method);clearTimeout(waiter.timer);waiter.ok(params);}
          for(const listener of eventListeners.get(method)??[])listener(params);
          return;
        }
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
      return {send,onEvent,waitForEvent,async stop(){rejectPending("Chrome 已關閉");ws.close();await stopChromeProcess(child);await pause(500);}};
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
  if(selector==='#login-form button[type="submit"]'){
    const hit=await evaluate(cdp,"(()=>{const e=document.querySelector("+JSON.stringify(selector)+"),p=document.elementFromPoint("+info.x+","+info.y+"),r=e.getBoundingClientRect();return {tag:p?.tagName,id:p?.id,form:p?.closest('form')?.id,hit:e===p||e.contains(p),rect:{x:r.x,y:r.y,width:r.width,height:r.height},scrollX,scrollY,visualViewport:{x:visualViewport.offsetLeft,y:visualViewport.offsetTop,scale:visualViewport.scale}}})()");
    console.log("V119_LOGIN_HIT "+JSON.stringify({before:info,afterMouseMoved:hit}));
  }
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


async function type(cdp,selector,value){
  await click(cdp,selector);await cdp.send("Input.insertText",{text:value});
  assert.equal(await evaluate(cdp,"document.querySelector("+JSON.stringify(selector)+").value"),value);
}
// Use real wheel input, not scrollIntoView, to prove a mobile form can be traversed.
async function wheelToControl(cdp,selector,{requireMovement=false}={}){
  const measure=()=>evaluate(cdp,`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,p=document.elementFromPoint(x,y);return {top:r.top,bottom:r.bottom,height:innerHeight,width:innerWidth,y:scrollY,hit:e===p||e.contains(p)}})()`);
  const initial=await measure();
  if(requireMovement)assert.ok(initial.bottom>initial.height,"應從尚未顯示的表單末端開始："+JSON.stringify(initial));
  let current=initial;
  for(let i=0;i<14;i++){
    if(current.top>=0&&current.bottom<=current.height&&current.hit)break;
    await cdp.send("Input.dispatchMouseEvent",{type:"mouseWheel",x:current.width-12,y:Math.floor(current.height*.75),deltaX:0,deltaY:320});
    await pause(200);current=await measure();
  }
  assert.ok(current.top>=0&&current.bottom<=current.height&&current.hit,"手機捲動後控制項仍不可達："+JSON.stringify(current));
  if(requireMovement)assert.ok(current.y>initial.y,"必須有真實頁面向下捲動");
}
// Prove native wheel delivery to the actual visible preview, not just a DOM scroll.
// Keep both axes independent and collect hit/dispatch/scroll diagnostics on failure.
async function previewMapWheel(cdp,axis){
  const snapshot=()=>evaluate(cdp,`(()=>{
    const e=document.querySelector('#landing .map-scroll'),r=e.getBoundingClientRect();
    const left=Math.max(0,r.left),right=Math.min(innerWidth,r.right);
    const top=Math.max(0,r.top),bottom=Math.min(innerHeight,r.bottom);
    const x=Math.floor((left+right)/2),y=Math.floor((top+bottom)/2);
    const hit=document.elementFromPoint(x,y);
    return {x,y,visible:right>left&&bottom>top,hit:!!hit&&(e===hit||e.contains(hit)),
      hitTag:hit?.tagName,hitId:hit?.id,hitClass:hit?.className,
      left:e.scrollLeft,top:e.scrollTop,w:e.clientWidth,sw:e.scrollWidth,
      h:e.clientHeight,sh:e.scrollHeight,pageX:scrollX,pageY:scrollY};
  })()`);
  // A resized mobile viewport can still have pending compositor/layout updates.
  await evaluate(cdp,"new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
  await pause(200);
  const point=await snapshot();
  assert.ok(point.visible&&point.hit&&point.sw>point.w&&point.sh>point.h,
    "preview map wheel target "+JSON.stringify(point));
  await cdp.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:point.x,y:point.y});
  await pause(200);
  const before=await snapshot();
  assert.ok(before.visible&&before.hit&&before.x===point.x&&before.y===point.y,
    "preview map wheel target changed "+JSON.stringify({point,before}));
  await evaluate(cdp,`(()=>{
    window.__u2PreviewWheel=null;
    document.addEventListener('wheel',e=>{
      const map=document.querySelector('#landing .map-scroll');
      window.__u2PreviewWheel={trusted:e.isTrusted,inside:map===e.target||map.contains(e.target),
        dx:e.deltaX,dy:e.deltaY,target:e.target?.tagName,id:e.target?.id};
    },{capture:true,passive:true,once:true});
    return true;
  })()`);
  await cdp.send("Input.dispatchMouseEvent",{type:"mouseWheel",x:before.x,y:before.y,
    deltaX:axis==="horizontal"?220:0,deltaY:axis==="vertical"?220:0});
  const property=axis==="horizontal"?"scrollLeft":"scrollTop";
  const initial=axis==="horizontal"?before.left:before.top;
  try{
    await until(cdp,`document.querySelector('#landing .map-scroll').${property}>${initial}&&document.querySelector('#landing .map-scroll').${property}>0`,
      "actual map "+axis+" wheel");
  }catch(error){
    const after=await snapshot(),wheel=await evaluate(cdp,"window.__u2PreviewWheel");
    throw new Error(error.message+" "+JSON.stringify({before,after,wheel}),{cause:error});
  }
  const wheel=await evaluate(cdp,"window.__u2PreviewWheel");
  assert.ok(wheel?.trusted&&wheel.inside&&(axis==="horizontal"?wheel.dx>0&&wheel.dy===0:wheel.dy>0&&wheel.dx===0),
    "trusted wheel must reach preview map "+JSON.stringify(wheel));
}
async function closeResult(cdp){if(await evaluate(cdp,"document.querySelector('#result-dialog').open"))await click(cdp,"#result-dialog-close");}
async function top(cdp){await evaluate(cdp,"window.scrollTo(0,0);true");await pause(200);}
async function capture(cdp,name,manifest){
  if(!CAPTURE)return;
  const {data}=await cdp.send("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
  const bytes=Buffer.from(data,"base64"),file=name+".png";
  writeFileSync(join(CAPTURE,file),bytes);manifest.push({file,bytes:bytes.length});
}
async function key(cdp,key,code,n){for(const type of ["keyDown","keyUp"])await cdp.send("Input.dispatchKeyEvent",{type,key,code,windowsVirtualKeyCode:n});}
async function preview(cdp,url,id){
  const response=await fetch(url+"/api/town/preview?townId="+id);
  assert.equal(response.status,200);const p=await response.json();
  assert.deepEqual(Object.keys(p).sort(),["map","towns"]);
  assert.deepEqual(Object.keys(p.map).sort(),["background","cells","configured","townId"]);
  assert.equal(p.towns.length,4);assert.equal(p.map.cells.length,192);
  for(const c of p.map.cells)assert.deepEqual(Object.keys(c).sort(),["category","column","image","index","label","row"]);
  await until(cdp,"document.querySelector('#preview-town').value==="+JSON.stringify(String(id))+"&&document.querySelector('#preview-map').style.backgroundImage.includes("+JSON.stringify(p.map.background)+")","public preview "+id);
  const d=await evaluate(cdp,`(()=>{const b=document.querySelector('#preview-map');return {towns:[...document.querySelector('#preview-town').options].map(o=>({id:Number(o.value),name:o.textContent})),cells:[...b.querySelectorAll('.preview-cell')].map(c=>({tag:c.tagName,title:c.title,image:c.querySelector('img')?.getAttribute('src')??null})),axes:[...b.querySelectorAll('.map-axis')].map(e=>e.textContent),text:document.querySelector('#preview-map-status').textContent,buttons:b.querySelectorAll('button,a,input').length}})()`);
  assert.deepEqual(d.towns,p.towns);assert.deepEqual(d.axes,["",...Array.from({length:16},(_,i)=>String(i+1)),..."ABCDEFGHIJKL"]);
  assert.equal(d.cells.length,192);assert.equal(d.buttons,0);
  for(let i=0;i<192;i++){const c=p.map.cells[i];assert.equal(d.cells[i].tag,"SPAN");assert.equal(d.cells[i].title,"ABCDEFGHIJKL"[Math.floor(i/16)]+(i%16+1)+"："+c.label);assert.equal(d.cells[i].image,c.image?"/legacy-assets/"+c.image:null);}
  if(!p.map.configured)assert.match(d.text,/空白街區/);
}
async function entry(cdp){
  await top(cdp);await click(cdp,"#landing-entry-link");
  await until(cdp,"document.activeElement?.id==='landing-actions'&&location.hash==='#landing-actions'","native entry focus");
  const r=await evaluate(cdp,`(()=>{const r=document.querySelector('#landing-actions').getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:innerHeight,y:scrollY}})()`);
  assert.ok(r.top<r.height&&r.bottom>0&&r.y>0);
}

const actors=[{username:"v119_alpha",password:"v119-alpha-test",name:"V119甲居民",deposit:11},{username:"v119_beta",password:"v119-beta-test",name:"V119乙居民",deposit:22}];
const state=cdp=>evaluate(cdp,"(async()=>{const s=await(await fetch('/api/state')).json();return {user:s.user?.username??null,name:s.character?.name??null,money:s.character?.money??null,bank:s.character?.bank??null,ledger:s.bankLedger??[]}})()");
async function api(web,route,body,cookie){const response=await fetch(web.url+"/api/"+route,{method:body===undefined?"GET":"POST",headers:{...(body===undefined?{}:{"Content-Type":"application/json"}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {status:response.status,result:await response.json()};}
async function replaceInput(cdp,selector,value){
 await click(cdp,selector);for(const type of ["keyDown","keyUp"])await cdp.send("Input.dispatchKeyEvent",{type,key:"a",code:"KeyA",windowsVirtualKeyCode:65,modifiers:2});
 await cdp.send("Input.insertText",{text:value});assert.equal(await evaluate(cdp,"document.querySelector("+JSON.stringify(selector)+").value"),value);
}
const tab=cdp=>evaluate(cdp,"[...document.querySelectorAll('#auth [role=tab]')].map(t=>{const p=document.getElementById(t.getAttribute('aria-controls'));return [t.getAttribute('aria-selected'),t.tabIndex,p.hidden]})");
const loginTab=[["true",0,false],["false",-1,true]],registerTab=[["false",-1,true],["true",0,false]];
const authReady="document.querySelector('#auth')?.hidden===false&&document.querySelector('#auth').dataset.authTabs==='true'";
const gameReady="document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192";
const sessionCookie=async(cdp,url)=>{const x=(await cdp.send("Network.getCookies",{urls:[url]})).cookies.find(c=>c.name==="town_web_session");assert.ok(x);assert.equal(x.httpOnly,true);return x.name+"="+x.value;};
async function assertActor(cdp,a,expected){
 const s=await state(cdp);assert.equal(s.user,a.username);assert.equal(s.name,a.name);if(expected){assert.equal(s.money,expected.money);assert.equal(s.bank,expected.bank);assert.deepEqual(s.ledger,expected.ledger);}return s;
}
async function resultDialog(cdp,message){
 await until(cdp,"document.querySelector('#result-dialog')?.open===true&&document.querySelector('#result-dialog-message')?.textContent.includes("+JSON.stringify(message)+")","actual response dialog "+message);
 await click(cdp,"#result-dialog-close");await until(cdp,"document.querySelector('#result-dialog')?.open===false","result dialog closed");
}
async function logout(cdp,web,cookie){
 await top(cdp);await click(cdp,"#logout");await until(cdp,authReady+"&&document.querySelector('#landing-login-link').getAttribute('aria-selected')==='true'","logout reset login");await resultDialog(cdp,"已登出多人模式帳號");
 assert.deepEqual(await tab(cdp),loginTab);assert.deepEqual(await state(cdp),{user:null,name:null,money:null,bank:null,ledger:[]});
 const revoked=await api(web,"state",undefined,cookie);assert.equal(revoked.status,200);assert.equal(revoked.result.user,null);assert.equal(revoked.result.character,null);
 assert.equal((await api(web,"bank",{action:"deposit",amount:1},cookie)).status,401);
}
function inspect(dir){
 const d=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:true});try{assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(),[]);return {players:d.prepare("SELECT u.username,c.name,c.money,c.bank FROM users u JOIN characters c ON c.user_id=u.id ORDER BY u.username").all().map(r=>({...r})),ledger:d.prepare("SELECT u.username,l.action,l.debit,l.credit,l.balance FROM bank_ledger l JOIN users u ON u.id=l.user_id ORDER BY u.username,l.id").all().map(r=>({...r})),sessions:d.prepare("SELECT COUNT(*) AS n FROM sessions").get().n};}finally{d.close();}
}
test("V119 U290 actual deep-link registration, two account switches and revoked session isolation",{timeout:180000},async()=>{
 const root=mkdtempSync(join(tmpdir(),"town-v119-auth-")),dir=join(root,"multi");let web=null,chrome=null;
 try{
  web=await startWeb(dir);chrome=await openChrome(join(root,"profile"));await chrome.send("Page.enable");await chrome.send("Runtime.enable");await chrome.send("Network.enable");
  const requests=new Map(),trace=[],runtime=[];
  chrome.onEvent("Network.requestWillBeSent",({request,requestId})=>{const route=new URL(request.url).pathname;if(route.startsWith("/api/")){requests.set(requestId,{route,method:request.method});}});
  chrome.onEvent("Network.responseReceived",({requestId,response})=>{const q=requests.get(requestId);if(q)trace.push({...q,status:response.status});});
  chrome.onEvent("Runtime.exceptionThrown",({exceptionDetails})=>runtime.push({text:exceptionDetails?.text,url:exceptionDetails?.url,line:exceptionDetails?.lineNumber,column:exceptionDetails?.columnNumber}));
  await chrome.send("Emulation.setDeviceMetricsOverride",{width:375,height:812,deviceScaleFactor:1,mobile:true,screenWidth:375,screenHeight:812});
  await chrome.send("Page.navigate",{url:web.url+"/#register-form"});await until(chrome,authReady,"direct register fragment");await viewport(chrome,375,812);
  assert.deepEqual(await tab(chrome),registerTab);assert.equal(await evaluate(chrome,"location.hash"),"#register-form");assert.equal((await state(chrome)).user,null);
  const expected=[];
  for(const [i,a] of actors.entries()){
   if(i===1){await click(chrome,"#landing-register-link");await until(chrome,"document.activeElement.id==='register-form'","register focus");assert.deepEqual(await tab(chrome),registerTab);}
   for(const k of ["username","password"])await replaceInput(chrome,'#register-form [name="'+k+'"]',a[k]);
   await click(chrome,'#register-form button[type="submit"]');await until(chrome,CREATE_FORM_READY_EXPRESSION,"actual new account");await resultDialog(chrome,"帳號已建立，請建立角色");
   assert.equal((await state(chrome)).user,a.username);assert.equal((await state(chrome)).name,null);
   await replaceInput(chrome,'#create-form [name="name"]',a.name);await wheelToControl(chrome,"#create-submit",{requireMovement:true});await click(chrome,"#create-submit");await until(chrome,gameReady,"actual new character");await resultDialog(chrome,"角色建立完成");
   const before=await assertActor(chrome,a);assert.ok(before.money>=a.deposit);assert.equal(before.bank,0);assert.deepEqual(before.ledger,[]);
   await click(chrome,"#facility-tab-bank");await until(chrome,"document.querySelector('#facility-pane-bank')?.hidden===false","actual bank pane");
   await replaceInput(chrome,'#bank-form [name="amount"]',String(a.deposit));await click(chrome,'#bank-form button[value="deposit"]');
   await until(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return s.character?.bank==="+a.deposit+"})()","actual deposited");
   await resultDialog(chrome,"存款完成");const after=await assertActor(chrome,a);assert.equal(after.money,before.money-a.deposit);assert.equal(after.bank,a.deposit);assert.equal(after.ledger.length,1);assert.equal(after.ledger[0].credit,a.deposit);assert.equal(after.ledger[0].balance,a.deposit);expected.push(after);
   const cookie=await sessionCookie(chrome,web.url);await logout(chrome,web,cookie);assert.equal(inspect(dir).sessions,0);
  }
  const persisted=inspect(dir);assert.equal(persisted.players.length,2);assert.equal(persisted.ledger.length,2);
  await replaceInput(chrome,'#login-form [name="username"]',actors[0].username);await replaceInput(chrome,'#login-form [name="password"]',"wrong-test-password");
  await click(chrome,'#login-form button[type="submit"]');await until(chrome,"(()=>{const n=document.querySelector('#landing-login-panel .operation-feedback[role=alert]'),d=document.querySelector('#result-dialog');return Boolean(n?.textContent.includes('帳號或密碼錯誤')||(d.open&&document.querySelector('#result-dialog-message').textContent.includes('帳號或密碼錯誤')))})()","wrong password rejected");
  assert.deepEqual(await tab(chrome),loginTab);assert.equal((await state(chrome)).user,null);assert.deepEqual(inspect(dir),persisted);await closeResult(chrome);
  for(const [i,a] of actors.entries()){
   for(const k of ["username","password"])await replaceInput(chrome,'#login-form [name="'+k+'"]',a[k]);
   const startTrace=trace.length;const startRuntime=runtime.length;
   await evaluate(chrome,"(()=>{window.__v119LoginEvents=[];if(!window.__v119LoginListener){window.__v119LoginListener=true;for(const type of ['pointerdown','pointerup','mousedown','mouseup','click','submit','invalid','change','blur','focus','focusin','focusout','scroll'])document.addEventListener(type,e=>{if(window.__v119LoginEvents.length>=60)return;const t=e.target;window.__v119LoginEvents.push({type:e.type,trusted:e.isTrusted,tag:t.tagName,id:t.id,form:t.closest?.('form')?.id,submitter:e.submitter?.tagName,submitterForm:e.submitter?.form?.id,x:Number.isFinite(e.clientX)?e.clientX:null,y:Number.isFinite(e.clientY)?e.clientY:null,defaultPrevented:e.defaultPrevented,scrollY,activeTag:document.activeElement?.tagName,activeName:document.activeElement?.getAttribute('name'),buttonRect:(()=>{const r=document.querySelector('#login-form button[type=submit]').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})(),feedbackCount:document.querySelectorAll('.operation-feedback').length,pointTag:Number.isFinite(e.clientX)?document.elementFromPoint(e.clientX,e.clientY)?.tagName:null,viewport:{x:visualViewport.offsetLeft,y:visualViewport.offsetTop,scale:visualViewport.scale}});},{capture:true,passive:true});}return true;})()");
   await click(chrome,'#login-form button[type="submit"]');
   try{await until(chrome,gameReady,"actual switched account");}catch(error){
    const actual=await state(chrome);const ui=await evaluate(chrome,"(()=>({hash:location.hash,authHidden:document.querySelector('#auth')?.hidden,gameHidden:document.querySelector('#game')?.hidden,landingHidden:document.querySelector('#landing')?.hidden,createHidden:document.querySelector('#create')?.hidden,onsenHidden:document.querySelector('#onsen-active-screen')?.hidden,mapCells:document.querySelectorAll('#town-map button.map-cell').length,dialogOpen:document.querySelector('#result-dialog')?.open,dialogText:document.querySelector('#result-dialog-message')?.textContent,feedback:[...document.querySelectorAll('.operation-feedback[role=alert]')].filter(e=>e.getClientRects().length).map(e=>e.textContent),valid:document.querySelector('#login-form').checkValidity(),loginUserMatches:document.querySelector('#login-form [name=username]').value==="+JSON.stringify(a.username)+",loginPasswordMatches:document.querySelector('#login-form [name=password]').value==="+JSON.stringify(a.password)+"}))()");
    console.log("V119_AUTH_SWITCH_DIAG "+JSON.stringify({actor:a.username,actual,ui,trace:trace.slice(startTrace),runtime:runtime.slice(startRuntime),events:await evaluate(chrome,"window.__v119LoginEvents")}));
    throw error;
   }
   console.log("V119_AUTH_SWITCH_STEP "+JSON.stringify({actor:a.username,trace:trace.slice(startTrace),runtime:runtime.slice(startRuntime),events:await evaluate(chrome,"window.__v119LoginEvents")}));
   await resultDialog(chrome,"登入成功");await assertActor(chrome,a,expected[i]);
   const cookie=await sessionCookie(chrome,web.url);await logout(chrome,web,cookie);assert.deepEqual(inspect(dir),persisted);
  }
  console.log("V119_AUTH_SWITCH "+JSON.stringify({players:persisted.players,ledger:persisted.ledger,directRegisterHash:true,actualMobileChrome:true,actualRegister:2,actualLogin:2,wrongPasswordRejected:true,revokedSessions:4,bankMutationsByRevokedSessionDenied:4,actualDeposits:[11,22],identityAndLedgerIsolation:true,noCredentialOrTokenPrinted:true,noDatabaseWrites:true,human:false}));
 }finally{if(chrome)await chrome.stop();if(web)await web.stop();rmSync(root,{recursive:true,force:true});}
});
